// Tela do chat: Twitch (EventSub) + Kick (Pusher), eventos, moderação e modo travado.
'use strict';

const $ = (s) => document.querySelector(s);
const feed = $('#feed');
const feedWrap = $('#feedWrap');
const MAX_LINES = 300;

let settings = null;
let locked = false;
let session = null;          // { token, login, userId, clientId }
let broadcaster = null;      // { id, login, name }
const badgeMap = new Map();  // "set/version" -> url
const seen = new Set();      // ids já mostrados (evita duplicar ao reconectar)

// ================= utilidades =================
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function linkify(escaped) {
  return escaped.replace(/\b((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)\]'"])/gi, (u) => {
    const href = u.startsWith('http') ? u : `https://${u}`;
    return `<a href="${href}" target="_blank" rel="noreferrer">${u}</a>`;
  });
}
function hashColor(name) {
  const palette = ['#ff7ad9', '#7aa8ff', '#38d9ff', '#ffb428', '#53fc18', '#ff6b6b', '#c78bff', '#4dd4a8', '#ffd166', '#ff9f43'];
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}
// Deixa cores muito escuras legíveis em cima do jogo.
function readable(hex, name) {
  if (!/^#?[0-9a-f]{6}$/i.test(hex || '')) return hashColor(name);
  const n = parseInt(hex.replace('#', ''), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum < 0.45) {
    const k = (0.45 - lum) / (1 - lum) + 0.15;
    r = Math.round(r + (255 - r) * k); g = Math.round(g + (255 - g) * k); b = Math.round(b + (255 - b) * k);
  }
  return `rgb(${r},${g},${b})`;
}
function nearBottom() {
  return feedWrap.scrollHeight - feedWrap.scrollTop - feedWrap.clientHeight < 60;
}
function scrollBottom() { feedWrap.scrollTop = feedWrap.scrollHeight; }

// ================= linhas do chat =================
function addLine(el) {
  const stick = locked || nearBottom();
  el.dataset.ts = Date.now();
  feed.appendChild(el);
  while (feed.children.length > MAX_LINES) feed.firstElementChild.remove();
  if (stick) scrollBottom(); else $('#jumpDown').hidden = false;
  updateEmpty();
  // Quando imagens (emotes) carregam, a altura muda.
  el.querySelectorAll('img').forEach((img) => {
    img.addEventListener('load', () => { if (locked || stick) scrollBottom(); }, { once: true });
    img.addEventListener('error', () => { // sem imagem: mostra o nome do emote como texto
      if (img.classList.contains('e')) img.replaceWith(document.createTextNode(img.alt || '')); else img.remove();
    }, { once: true });
  });
}

function notice(text, cls = '') {
  const el = document.createElement('div');
  el.className = `notice ${cls}`;
  el.textContent = text;
  addLine(el);
}

function updateEmpty() {
  const any = [...feed.children].some((c) => !c.classList.contains('gone'));
  feed.classList.toggle('empty', !any);
}

// Some com as mensagens antigas quando travado (a menos que estejam fixas).
setInterval(() => {
  if (!settings) return;
  const limit = settings.messagesFixed ? Infinity : settings.messageSeconds * 1000;
  const now = Date.now();
  let changed = false;
  for (const el of feed.children) {
    const old = now - Number(el.dataset.ts) > limit;
    if (old && !el.classList.contains('gone')) {
      if (locked && !el.classList.contains('fade')) {
        el.classList.add('fade');
        setTimeout(() => { el.classList.add('gone'); el.classList.remove('fade'); updateEmpty(); }, 600);
      } else if (!locked) { el.classList.add('gone'); changed = true; }
    } else if (!old && el.classList.contains('gone')) { el.classList.remove('gone'); changed = true; }
  }
  if (changed) updateEmpty();
}, 1000);

feedWrap.addEventListener('scroll', () => { if (nearBottom()) $('#jumpDown').hidden = true; });
$('#jumpDown').addEventListener('click', () => { scrollBottom(); $('#jumpDown').hidden = true; });

function platformTag(p) {
  return p === 'kick' ? '<span class="pf kk" title="Kick">K</span>' : '<span class="pf tw" title="Twitch">T</span>';
}

function eventLine(kind, icon, html, platform) {
  const el = document.createElement('div');
  el.className = `ev ${kind}`;
  el.dataset.platform = platform;
  el.innerHTML = `<span class="ei">${icon}</span><span>${platformTag(platform)} ${html}</span>`;
  if (settings && !settings.showEvents) return;
  addLine(el);
}

function isMention(text) {
  const me = session?.login || settings?.twitchChannel;
  return me && new RegExp(`@${me}\\b`, 'i').test(text || '');
}

// ================= Twitch =================
const HELIX = 'https://api.twitch.tv/helix';

async function helix(method, path, body, retry = true) {
  if (!session) throw new Error('Não está logado');
  const res = await fetch(HELIX + path, {
    method,
    headers: {
      Authorization: `Bearer ${session.token}`,
      'Client-Id': session.clientId,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 401 && retry) {
    const s = await window.casal.authRefresh();
    if (s) { session = s; return helix(method, path, body, false); }
    showLogin();
    throw new Error('Login expirou');
  }
  let data = null;
  if (res.status !== 204) { try { data = await res.json(); } catch {} }
  if (!res.ok) {
    const err = new Error(data?.message || `Erro ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function loadBadges() {
  badgeMap.clear();
  const put = (list) => (list?.data || []).forEach((set) => set.versions.forEach((v) => badgeMap.set(`${set.set_id}/${v.id}`, v.image_url_2x || v.image_url_1x)));
  try { put(await helix('GET', '/chat/badges/global')); } catch {}
  try { put(await helix('GET', `/chat/badges?broadcaster_id=${broadcaster.id}`)); } catch {}
}

function twitchBadges(badges) {
  return (badges || []).map((b) => {
    const url = badgeMap.get(`${b.set_id}/${b.id}`);
    return url ? `<img class="bd" src="${esc(url)}" alt="${esc(b.set_id)}" title="${esc(b.set_id)}">` : '';
  }).join('');
}

function twitchFragments(fragments) {
  return (fragments || []).map((f) => {
    if (f.type === 'emote' && f.emote) {
      const fmt = (f.emote.format || []).includes('animated') ? 'animated' : 'static';
      return `<img class="e" src="https://static-cdn.jtvnw.net/emoticons/v2/${esc(f.emote.id)}/${fmt}/dark/2.0" alt="${esc(f.text)}" title="${esc(f.text)}">`;
    }
    if (f.type === 'mention') return `<span class="mn">${esc(f.text)}</span>`;
    return linkify(esc(f.text));
  }).join('');
}

function renderTwitchMessage(ev) {
  if (seen.has(ev.message_id)) return;
  seen.add(ev.message_id);
  const el = document.createElement('div');
  el.className = 'm';
  el.dataset.platform = 'twitch';
  el.dataset.mid = ev.message_id;
  el.dataset.uid = ev.chatter_user_id;
  el.dataset.login = ev.chatter_user_login;
  el.dataset.name = ev.chatter_user_name;
  if (isMention(ev.message?.text)) el.classList.add('mention');
  const reply = ev.reply ? `<span class="reply">↪ respondendo @${esc(ev.reply.parent_user_name)}: ${esc((ev.reply.parent_message_body || '').slice(0, 60))}</span>` : '';
  const color = readable(ev.color, ev.chatter_user_login);
  const fragments = ev.reply && ev.message.fragments?.[0]?.type === 'mention' ? ev.message.fragments.slice(1) : ev.message.fragments;
  el.innerHTML = `${reply}${platformTag('twitch')}${twitchBadges(ev.badges)}<span class="n clickable" style="color:${color}">${esc(ev.chatter_user_name)}</span><span class="txt">${twitchFragments(fragments)}</span>`;
  addLine(el);
}

function months(n) { return n > 1 ? `${n} meses` : '1 mês'; }
function tier(t) { return t === '2000' ? ' (Tier 2)' : t === '3000' ? ' (Tier 3)' : ''; }

function renderTwitchNotification(ev) {
  if (seen.has(ev.message_id)) return;
  seen.add(ev.message_id);
  const who = ev.chatter_is_anonymous ? 'Anônimo' : esc(ev.chatter_user_name);
  const extra = ev.message?.text ? `<span class="sub-msg">${esc(ev.message.text)}</span>` : '';
  switch (ev.notice_type) {
    case 'sub':
      return eventLine('sub', '★', `<b>${who}</b> se inscreveu${ev.sub?.is_prime ? ' com Prime' : ''}${tier(ev.sub?.sub_tier)}!${extra}`, 'twitch');
    case 'resub':
      return eventLine('sub', '★', `<b>${who}</b> renovou a inscrição! (${months(ev.resub?.cumulative_months || 1)})${extra}`, 'twitch');
    case 'gift_paid_upgrade':
    case 'prime_paid_upgrade':
      return eventLine('sub', '★', `<b>${who}</b> continuou a inscrição!${extra}`, 'twitch');
    case 'sub_gift':
      if (ev.sub_gift?.community_gift_id) return; // já aparece no aviso "deu X subs"
      return eventLine('gift', '🎁', `<b>${who}</b> deu um sub de presente para <b>${esc(ev.sub_gift?.recipient_user_name)}</b>!`, 'twitch');
    case 'community_sub_gift': {
      const t = ev.community_sub_gift?.total || 1;
      return eventLine('gift', '🎁', `<b>${who}</b> deu <b>${t} ${t > 1 ? 'subs' : 'sub'}</b> de presente!`, 'twitch');
    }
    case 'raid':
      return eventLine('raid', '⚡', `<b>${esc(ev.raid?.user_name)}</b> chegou com raid de <b>${ev.raid?.viewer_count ?? 0}</b>!`, 'twitch');
    default:
      return; // outros avisos (anúncios, etc.) não aparecem
  }
}

const twitchSubs = (b, u) => [
  ['channel.chat.message', '1', { broadcaster_user_id: b, user_id: u }],
  ['channel.chat.notification', '1', { broadcaster_user_id: b, user_id: u }],
  ['channel.chat.message_delete', '1', { broadcaster_user_id: b, user_id: u }],
  ['channel.chat.clear_user_messages', '1', { broadcaster_user_id: b, user_id: u }],
  ['channel.chat.clear', '1', { broadcaster_user_id: b, user_id: u }],
  ['channel.follow', '2', { broadcaster_user_id: b, moderator_user_id: u }]
];

let tws = null;            // websocket atual
let twsKeepalive = null;
let twsRetry = 0;
let twsGen = 0;            // muda quando trocamos de canal/conta

function setStatus() {
  const dot = $('#statusDot');
  const tOn = tws && tws.readyState === 1;
  dot.className = 'dot ' + (tOn ? 'on' : session ? 'warn' : '');
  $('#barTitle').textContent = broadcaster ? `Chat ao vivo · ${broadcaster.login}` : 'Chat ao vivo';
}

function connectTwitchWs(url = 'wss://eventsub.wss.twitch.tv/ws?keepalive_timeout_seconds=30', isReconnect = false) {
  const gen = twsGen;
  const ws = new WebSocket(url);
  let timeout = 40000;
  const arm = () => {
    clearTimeout(twsKeepalive);
    twsKeepalive = setTimeout(() => { if (ws === tws) ws.close(); }, timeout);
  };

  ws.onmessage = async (e) => {
    if (gen !== twsGen) return ws.close();
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    const type = msg.metadata?.message_type;
    if (type === 'session_welcome') {
      timeout = ((msg.payload.session.keepalive_timeout_seconds || 30) + 10) * 1000;
      const old = tws;
      tws = ws;
      if (old && old !== ws) { old.onclose = null; old.close(); }
      twsRetry = 0;
      arm();
      setStatus();
      if (!isReconnect) await subscribeAll(msg.payload.session.id);
      return;
    }
    if (ws === tws) arm();
    if (type === 'session_reconnect') {
      connectTwitchWs(msg.payload.session.reconnect_url, true);
    } else if (type === 'notification') {
      handleTwitchEvent(msg.metadata.subscription_type, msg.payload.event);
    } else if (type === 'revocation') {
      notice('A Twitch cancelou uma das conexões do chat. Tente sair e entrar de novo.', 'err');
    }
  };
  ws.onclose = () => {
    if (gen !== twsGen) return;
    if (ws !== tws && tws) return; // uma conexão antiga fechando
    tws = null;
    setStatus();
    const wait = Math.min(30000, 1000 * 2 ** twsRetry++);
    setTimeout(() => { if (gen === twsGen && session) connectTwitchWs(); }, wait);
  };
  if (!tws) tws = ws;
}

let warnedFollow = false;
let twitchAnnounced = false;
async function subscribeAll(sessionId) {
  let chatOk = false;
  for (const [type, version, condition] of twitchSubs(broadcaster.id, session.userId)) {
    try {
      await helix('POST', '/eventsub/subscriptions', { type, version, condition, transport: { method: 'websocket', session_id: sessionId } });
      if (type === 'channel.chat.message') chatOk = true;
    } catch (e) {
      if (type === 'channel.follow') {
        if (!warnedFollow) notice(`Avisos de novo seguidor só funcionam se você for dono ou moderador de ${broadcaster.login}.`, 'err');
        warnedFollow = true;
      } else if (type === 'channel.chat.message') {
        notice(`Não consegui ler o chat da Twitch (${e.message}).`, 'err');
      }
    }
  }
  if (chatOk && !twitchAnnounced) notice(`Chat da Twitch conectado (${broadcaster.login}) ✅`);
  if (chatOk) twitchAnnounced = true;
}

function handleTwitchEvent(type, ev) {
  switch (type) {
    case 'channel.chat.message': return renderTwitchMessage(ev);
    case 'channel.chat.notification': return renderTwitchNotification(ev);
    case 'channel.follow':
      return eventLine('follow', '♥', `<b>${esc(ev.user_name)}</b> começou a seguir!`, 'twitch');
    case 'channel.chat.message_delete':
      feed.querySelectorAll(`.m[data-mid="${CSS.escape(ev.message_id)}"]`).forEach((m) => m.remove());
      return updateEmpty();
    case 'channel.chat.clear_user_messages':
      feed.querySelectorAll(`.m[data-platform="twitch"][data-uid="${CSS.escape(ev.target_user_id)}"]`).forEach((m) => m.remove());
      return updateEmpty();
    case 'channel.chat.clear':
      feed.querySelectorAll('.m[data-platform="twitch"]').forEach((m) => m.remove());
      notice('O chat da Twitch foi limpo.');
      return updateEmpty();
  }
}

async function startTwitch() {
  twsGen++;
  twitchAnnounced = false;
  if (tws) { tws.onclose = null; tws.close(); tws = null; }
  session = await window.casal.authSession();
  if (!session) { showLogin(); setStatus(); return; }
  hideLogin();
  try {
    const channel = settings.twitchChannel || session.login;
    const u = await helix('GET', `/users?login=${encodeURIComponent(channel)}`);
    const d = u?.data?.[0];
    if (!d) { notice(`Canal da Twitch "${channel}" não encontrado.`, 'err'); return; }
    broadcaster = { id: d.id, login: d.login, name: d.display_name };
    updateTargetButton();
    if (session.missingScopes?.length) askRelogin();
    await loadBadges();
    connectTwitchWs();
    setStatus();
  } catch (e) {
    notice(`Falha ao conectar na Twitch: ${e.message}. Tentando de novo em 15 s...`, 'err');
    setTimeout(startTwitch, 15000);
  }
}

// ================= enviar mensagem e comandos =================
// Para onde vai o que você digita: Twitch, Kick ou as duas.
let kickAuth = { configured: false, loggedIn: false };
let kickBroadcasterId = null;   // id do dono do canal da Kick (para mandar mensagem/moderar)
const kickUserIds = new Map();  // nome (minúsculo) -> id na Kick, aprendido pelas mensagens

function targets() {
  const want = settings?.sendTo || 'both';
  const t = [];
  if (want !== 'kick' && session && broadcaster) t.push('twitch');
  if (want !== 'twitch' && kickAuth.loggedIn && settings?.kickEnabled) t.push('kick');
  return t;
}

function updateTargetButton() {
  const b = $('#btnTarget');
  const want = settings?.sendTo || 'both';
  const kickOk = kickAuth.loggedIn && settings?.kickEnabled;
  b.hidden = !kickOk; // sem login da Kick, tudo vai só para a Twitch
  b.className = `target ${want}`;
  b.textContent = want === 'twitch' ? 'T' : want === 'kick' ? 'K' : 'T+K';
  b.title = want === 'twitch' ? 'Enviando só na Twitch (clique para trocar)'
    : want === 'kick' ? 'Enviando só na Kick (clique para trocar)' : 'Enviando na Twitch e na Kick (clique para trocar)';
  const names = targets().map((x) => (x === 'twitch' ? 'Twitch' : 'Kick'));
  $('#msgInput').placeholder = names.length ? `Mensagem ou /comando (${names.join(' + ')})...` : 'Entre com a Twitch ou Kick para enviar';
}
$('#btnTarget').addEventListener('click', () => {
  const order = ['both', 'twitch', 'kick'];
  const next = order[(order.indexOf(settings.sendTo || 'both') + 1) % order.length];
  window.casal.setSettings({ sendTo: next });
});

async function kickApi(method, p, body) {
  const r = await window.casal.kickApi(method, p, body);
  if (!r.ok) {
    const e = new Error(r.status === 403 ? 'sem permissão na Kick (você é moderador?)' : r.error || `Erro ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return r.data;
}

async function ensureKickBroadcaster() {
  if (kickBroadcasterId) return kickBroadcasterId;
  try {
    const d = await kickApi('GET', `/channels?slug=${encodeURIComponent(settings.kickChannel)}`);
    kickBroadcasterId = d?.data?.[0]?.broadcaster_user_id || null;
  } catch {}
  if (!kickBroadcasterId) kickBroadcasterId = await window.casal.kickUserId(settings.kickChannel);
  return kickBroadcasterId;
}

async function twitchUser(login) {
  const d = await helix('GET', `/users?login=${encodeURIComponent(login.replace(/^@/, '').toLowerCase())}`);
  const u = d?.data?.[0];
  if (!u) throw new Error(`usuário "${login}" não existe na Twitch`);
  return u;
}
async function kickUserId(name) {
  const key = name.replace(/^@/, '').toLowerCase();
  if (kickUserIds.has(key)) return kickUserIds.get(key);
  const id = await window.casal.kickUserId(key);
  if (!id) throw new Error(`usuário "${name}" não encontrado na Kick`);
  kickUserIds.set(key, id);
  return id;
}

// "10m", "1h", "30s", "600" -> segundos
function parseDuration(txt, def) {
  if (!txt) return def;
  const m = /^(\d+)\s*([smhd]?)$/i.exec(txt);
  if (!m) return null;
  const n = Number(m[1]);
  return n * ({ s: 1, m: 60, h: 3600, d: 86400 }[(m[2] || 's').toLowerCase()]);
}

const HELP = [
  '/ban nome [motivo] · /unban nome',
  '/timeout nome [10m, 1h, 600...] [motivo] · /untimeout nome',
  '/clear (limpa o chat) · /shoutout nome · /raid canal · /unraid',
  '/vip nome · /unvip nome · /mod nome · /unmod nome · /announce texto',
  '/slow [segundos] · /slowoff · /emoteonly · /emoteonlyoff · /followers [minutos] · /followersoff · /subscribers · /subscribersoff',
  'Comandos de moderação vão para a(s) plataforma(s) do botão T / K / T+K. Shoutout, raid, VIP, mod, anúncio e modos de chat são só da Twitch.'
];

const TWITCH_ONLY = new Set(['shoutout', 'so', 'raid', 'unraid', 'vip', 'unvip', 'mod', 'unmod', 'announce', 'slow', 'slowoff',
  'emoteonly', 'emoteonlyoff', 'followers', 'followersoff', 'subscribers', 'subscribersoff', 'clear']);

async function runTwitchCommand(cmd, args, rest) {
  const B = broadcaster.id, M = session.userId;
  const q = `broadcaster_id=${B}&moderator_id=${M}`;
  const need = () => { if (!args[0]) throw new Error(`falta o nome: /${cmd} nome`); };
  switch (cmd) {
    case 'ban': need(); {
      const u = await twitchUser(args[0]);
      await helix('POST', `/moderation/bans?${q}`, { data: { user_id: u.id, reason: args.slice(1).join(' ') || undefined } });
      return `${u.display_name} foi banido.`;
    }
    case 'timeout': need(); {
      const secs = parseDuration(args[1], 600);
      if (!secs) throw new Error('tempo inválido (ex.: 60, 10m, 1h)');
      const u = await twitchUser(args[0]);
      await helix('POST', `/moderation/bans?${q}`, { data: { user_id: u.id, duration: Math.min(secs, 1209600), reason: args.slice(2).join(' ') || undefined } });
      return `${u.display_name} levou timeout de ${args[1] || '10m'}.`;
    }
    case 'unban': case 'untimeout': need(); {
      const u = await twitchUser(args[0]);
      await helix('DELETE', `/moderation/bans?${q}&user_id=${u.id}`);
      return cmd === 'unban' ? `${u.display_name} foi desbanido.` : `Timeout de ${u.display_name} removido.`;
    }
    case 'clear':
      await helix('DELETE', `/moderation/chat?${q}`);
      return 'Chat da Twitch limpo.';
    case 'shoutout': case 'so': need(); {
      const u = await twitchUser(args[0]);
      await helix('POST', `/chat/shoutouts?from_broadcaster_id=${B}&to_broadcaster_id=${u.id}&moderator_id=${M}`);
      return `Shoutout para ${u.display_name} enviado!`;
    }
    case 'raid': need(); {
      const u = await twitchUser(args[0]);
      await helix('POST', `/raids?from_broadcaster_id=${B}&to_broadcaster_id=${u.id}`);
      return `Raid para ${u.display_name} iniciada! Confirme no painel da Twitch se quiser sair antes.`;
    }
    case 'unraid':
      await helix('DELETE', `/raids?broadcaster_id=${B}`);
      return 'Raid cancelada.';
    case 'vip': case 'unvip': need(); {
      const u = await twitchUser(args[0]);
      await helix(cmd === 'vip' ? 'POST' : 'DELETE', `/channels/vips?broadcaster_id=${B}&user_id=${u.id}`);
      return cmd === 'vip' ? `${u.display_name} agora é VIP.` : `${u.display_name} não é mais VIP.`;
    }
    case 'mod': case 'unmod': need(); {
      const u = await twitchUser(args[0]);
      await helix(cmd === 'mod' ? 'POST' : 'DELETE', `/moderation/moderators?broadcaster_id=${B}&user_id=${u.id}`);
      return cmd === 'mod' ? `${u.display_name} agora é moderador.` : `${u.display_name} não é mais moderador.`;
    }
    case 'announce':
      if (!rest) throw new Error('escreva o texto: /announce texto');
      await helix('POST', `/chat/announcements?${q}`, { message: rest, color: 'purple' });
      return null;
    case 'slow': {
      const s = parseDuration(args[0], 30);
      await helix('PATCH', `/chat/settings?${q}`, { slow_mode: true, slow_mode_wait_time: Math.max(3, Math.min(120, s || 30)) });
      return 'Modo lento ligado.';
    }
    case 'slowoff': await helix('PATCH', `/chat/settings?${q}`, { slow_mode: false }); return 'Modo lento desligado.';
    case 'emoteonly': await helix('PATCH', `/chat/settings?${q}`, { emote_mode: true }); return 'Modo só emotes ligado.';
    case 'emoteonlyoff': await helix('PATCH', `/chat/settings?${q}`, { emote_mode: false }); return 'Modo só emotes desligado.';
    case 'followers': {
      const min = args[0] ? Math.round((parseDuration(args[0].replace(/^(\d+)$/, '$1m'), 0) || 0) / 60) : 0;
      await helix('PATCH', `/chat/settings?${q}`, { follower_mode: true, follower_mode_duration: Math.min(129600, min) });
      return 'Modo só seguidores ligado.';
    }
    case 'followersoff': await helix('PATCH', `/chat/settings?${q}`, { follower_mode: false }); return 'Modo só seguidores desligado.';
    case 'subscribers': await helix('PATCH', `/chat/settings?${q}`, { subscriber_mode: true }); return 'Modo só inscritos ligado.';
    case 'subscribersoff': await helix('PATCH', `/chat/settings?${q}`, { subscriber_mode: false }); return 'Modo só inscritos desligado.';
  }
  return undefined; // comando desconhecido
}

async function runKickCommand(cmd, args) {
  const B = await ensureKickBroadcaster();
  if (!B) throw new Error('não achei o canal da Kick');
  const need = () => { if (!args[0]) throw new Error(`falta o nome: /${cmd} nome`); };
  switch (cmd) {
    case 'ban': need(); {
      const id = await kickUserId(args[0]);
      await kickApi('POST', '/moderation/bans', { broadcaster_user_id: B, user_id: id, reason: args.slice(1).join(' ').slice(0, 100) || undefined });
      return `${args[0]} foi banido.`;
    }
    case 'timeout': need(); {
      const secs = parseDuration(args[1], 600);
      if (!secs) throw new Error('tempo inválido (ex.: 60, 10m, 1h)');
      const id = await kickUserId(args[0]);
      await kickApi('POST', '/moderation/bans', { broadcaster_user_id: B, user_id: id, duration: Math.max(1, Math.min(10080, Math.round(secs / 60))), reason: args.slice(2).join(' ').slice(0, 100) || undefined });
      return `${args[0]} levou timeout de ${args[1] || '10m'}.`;
    }
    case 'unban': case 'untimeout': need(); {
      const id = await kickUserId(args[0]);
      await kickApi('DELETE', '/moderation/bans', { broadcaster_user_id: B, user_id: id });
      return cmd === 'unban' ? `${args[0]} foi desbanido.` : `Timeout de ${args[0]} removido.`;
    }
  }
  return undefined;
}

async function sendText(text) {
  const list = targets();
  if (!list.length) { notice('Entre com a Twitch (ou com a Kick nas Configurações) para enviar mensagens.', 'err'); return false; }
  let ok = true;
  for (const t of list) {
    try {
      if (t === 'twitch') {
        const r = await helix('POST', '/chat/messages', { broadcaster_id: broadcaster.id, sender_id: session.userId, message: text });
        const d = r?.data?.[0];
        if (d && !d.is_sent) { ok = false; notice(`Twitch: mensagem não enviada (${d.drop_reason?.message || 'bloqueada'})`, 'err'); }
      } else {
        const B = await ensureKickBroadcaster();
        const r = await kickApi('POST', '/chat', { broadcaster_user_id: B, content: text, type: 'user' });
        if (r?.data && r.data.is_sent === false) { ok = false; notice('Kick: mensagem não enviada.', 'err'); }
      }
    } catch (e) {
      ok = false;
      notice(`${t === 'twitch' ? 'Twitch' : 'Kick'}: mensagem não enviada (${e.message})`, 'err');
    }
  }
  return ok;
}

async function runCommand(line) {
  const [head, ...args] = line.slice(1).trim().split(/\s+/);
  const cmd = (head || '').toLowerCase();
  const rest = line.slice(1).trim().slice(head.length).trim();
  if (cmd === 'ajuda' || cmd === 'help' || cmd === 'comandos') { HELP.forEach((h) => notice(h)); return true; }
  // "/me" e comandos que não conhecemos vão como texto normal? Não: avisamos para não vazar no chat.
  const list = targets();
  if (!list.length) { notice('Entre com a Twitch ou com a Kick para usar comandos.', 'err'); return false; }
  let known = false;
  for (const t of list) {
    if (t === 'kick' && TWITCH_ONLY.has(cmd)) {
      if (!list.includes('twitch')) notice(`/${cmd} não existe na Kick (só na Twitch).`, 'err');
      continue;
    }
    try {
      const msg = t === 'twitch' ? await runTwitchCommand(cmd, args, rest) : await runKickCommand(cmd, args);
      if (msg === undefined) continue;
      known = true;
      if (msg) notice(`${t === 'twitch' ? 'Twitch' : 'Kick'}: ${msg}`);
    } catch (e) {
      known = true;
      const why = e.status === 403 ? 'sem permissão (precisa ser dono/moderador; se for comando novo, entre de novo com a Twitch)' : e.message;
      notice(`${t === 'twitch' ? 'Twitch' : 'Kick'}: /${cmd} falhou: ${why}`, 'err');
    }
  }
  if (!known && !list.every((t) => t === 'kick' && TWITCH_ONLY.has(cmd))) {
    notice(`Comando /${cmd} não existe aqui. Digite /ajuda para ver a lista.`, 'err');
    return false;
  }
  return true;
}

async function sendMessage() {
  const input = $('#msgInput');
  const text = input.value.trim();
  if (!text) return;
  $('#btnSend').disabled = true;
  try {
    const ok = text.startsWith('/') ? await runCommand(text) : await sendText(text);
    if (ok) input.value = '';
  } finally {
    $('#btnSend').disabled = false;
    input.focus();
  }
}
$('#btnSend').addEventListener('click', sendMessage);
$('#msgInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendMessage(); });

// ---------- moderação (clicar no nome) ----------
let cardTarget = null;
feed.addEventListener('click', (e) => {
  if (locked) return;
  const n = e.target.closest('.n.clickable');
  if (!n) return;
  const m = n.closest('.m');
  if (!m) return;
  openCard(m, e.clientX, e.clientY);
});

function openCard(m, x, y) {
  const platform = m.dataset.platform;
  cardTarget = { platform, uid: m.dataset.uid, login: m.dataset.login, name: m.dataset.name, mid: m.dataset.mid };
  const card = $('#userCard');
  $('#ucName').textContent = cardTarget.name;
  const canKick = platform !== 'kick' || kickAuth.loggedIn;
  $('#ucInfo').textContent = platform === 'kick'
    ? (canKick ? 'Kick · moderar este usuário' : kickAuth.configured ? 'Kick · entre com a Kick nas Configurações para moderar' : 'Kick · só leitura (modere pelo site da Kick)')
    : 'Twitch · moderar este usuário';
  card.querySelectorAll('button[data-act]').forEach((b) => {
    if (b.dataset.act === 'close') return;
    b.hidden = !canKick || (b.dataset.only && b.dataset.only !== platform);
  });
  $('#ucMsg').textContent = '';
  $('#ucBan').classList.remove('confirm');
  $('#ucBan').textContent = '⛔ Banir';
  card.hidden = false;
  const W = card.offsetWidth, H = card.offsetHeight;
  card.style.left = `${Math.max(6, Math.min(x + 8, innerWidth - W - 6))}px`;
  card.style.top = `${Math.max(6, Math.min(y + 8, innerHeight - H - 6))}px`;
}
function closeCard() { $('#userCard').hidden = true; cardTarget = null; }

$('#userCard').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  const act = btn?.dataset.act;
  if (!act || !cardTarget) return;
  if (act === 'close') return closeCard();
  if (act === 'ban' && !btn.classList.contains('confirm')) {
    btn.classList.add('confirm');
    btn.textContent = '⛔ Clique de novo para BANIR';
    return;
  }
  const t = cardTarget;
  const secs = { to60: 60, to600: 600, to3600: 3600 }[act];
  try {
    if (t.platform === 'twitch') {
      const q = `broadcaster_id=${broadcaster.id}&moderator_id=${session.userId}`;
      if (act === 'del') await helix('DELETE', `/moderation/chat?${q}&message_id=${encodeURIComponent(t.mid)}`);
      else if (act === 'shout') await helix('POST', `/chat/shoutouts?from_broadcaster_id=${broadcaster.id}&to_broadcaster_id=${t.uid}&moderator_id=${session.userId}`);
      else await helix('POST', `/moderation/bans?${q}`, { data: { user_id: t.uid, ...(secs ? { duration: secs } : {}) } });
    } else {
      const B = await ensureKickBroadcaster();
      if (act === 'del') await kickApi('DELETE', `/chat/${encodeURIComponent(t.mid)}`);
      else await kickApi('POST', '/moderation/bans', { broadcaster_user_id: B, user_id: Number(t.uid), ...(secs ? { duration: secs / 60 } : {}) });
    }
    const label = { del: `Mensagem de ${t.name} apagada.`, shout: `Shoutout para ${t.name} enviado!`, ban: `${t.name} foi banido.` }[act]
      || `${t.name} levou timeout de ${secs === 60 ? '1 min' : secs === 600 ? '10 min' : '1 hora'}.`;
    notice(`${t.platform === 'twitch' ? 'Twitch' : 'Kick'}: ${label}`);
    closeCard();
  } catch (err) {
    $('#ucMsg').textContent = err.status === 403 ? 'Sem permissão (você é moderador? se for shoutout, entre de novo com a Twitch).' : `Não deu: ${err.message}`;
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCard(); });
// ================= Kick =================
let kickPusherCfg = null; // { key, cluster } pedido à Kick
let kws = null;
let kickGen = 0;
let kickRetry = 0;
let kickAnnounced = false;

function kickContent(text) {
  const parts = [];
  let last = 0;
  const re = /\[emote:(\d+):([^\]]*)\]/g;
  let m;
  while ((m = re.exec(text))) {
    parts.push(linkify(esc(text.slice(last, m.index))));
    parts.push(`<img class="e" src="https://files.kick.com/emotes/${m[1]}/fullsize" alt="${esc(m[2])}" title="${esc(m[2])}">`);
    last = re.lastIndex;
  }
  parts.push(linkify(esc(text.slice(last))));
  return parts.join('');
}

const KICK_BADGE = {
  broadcaster: ['host', '🎙'], moderator: ['mod', '⚔'], vip: ['vip', '◆'], subscriber: ['sub', '★'],
  og: ['og', 'OG'], founder: ['founder', 'F'], verified: ['verified', '✔'], staff: ['host', 'K'], sub_gifter: ['founder', '🎁']
};
function kickBadges(list) {
  return (list || []).map((b) => {
    const k = KICK_BADGE[b.type];
    return k ? `<span class="kb ${k[0]}" title="${esc(b.text || b.type)}">${k[1]}</span>` : '';
  }).join('');
}

function renderKickMessage(d) {
  if (seen.has(`k${d.id}`)) return;
  seen.add(`k${d.id}`);
  const s = d.sender || {};
  const el = document.createElement('div');
  el.className = 'm';
  el.dataset.platform = 'kick';
  el.dataset.mid = d.id;
  el.dataset.login = (s.username || '').toLowerCase();
  el.dataset.uid = s.id;
  el.dataset.name = s.username;
  if (s.id && s.username) kickUserIds.set(s.username.toLowerCase(), s.id);
  if (isMention(d.content)) el.classList.add('mention');
  const reply = d.type === 'reply' && d.metadata?.original_sender
    ? `<span class="reply">↪ respondendo @${esc(d.metadata.original_sender.username)}: ${esc((d.metadata.original_message?.content || '').slice(0, 60))}</span>` : '';
  const color = readable(s.identity?.color, s.username);
  el.innerHTML = `${reply}${platformTag('kick')}${kickBadges(s.identity?.badges)}<span class="n clickable" style="color:${color}">${esc(s.username)}</span><span class="txt">${kickContent(d.content || '')}</span>`;
  addLine(el);
}

function handleKick(event, raw) {
  let d;
  try { d = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
  switch (event) {
    case 'App\\Events\\ChatMessageEvent': return renderKickMessage(d);
    case 'App\\Events\\MessageDeletedEvent':
      feed.querySelectorAll(`.m[data-platform="kick"][data-mid="${CSS.escape(String(d.message?.id))}"]`).forEach((m) => m.remove());
      return updateEmpty();
    case 'App\\Events\\UserBannedEvent': {
      const u = (d.user?.username || '').toLowerCase();
      feed.querySelectorAll(`.m[data-platform="kick"][data-login="${CSS.escape(u)}"]`).forEach((m) => m.remove());
      return updateEmpty();
    }
    case 'App\\Events\\ChatroomClearEvent':
      feed.querySelectorAll('.m[data-platform="kick"]').forEach((m) => m.remove());
      return updateEmpty();
    case 'App\\Events\\SubscriptionEvent':
      return eventLine('sub', '★', `<b>${esc(d.username)}</b> se inscreveu${d.months > 1 ? `! (${months(d.months)})` : '!'}`, 'kick');
    case 'App\\Events\\GiftedSubscriptionsEvent': {
      const n = d.gifted_usernames?.length || 1;
      return eventLine('gift', '🎁', `<b>${esc(d.gifter_username || 'Anônimo')}</b> deu <b>${n} ${n > 1 ? 'subs' : 'sub'}</b> de presente!`, 'kick');
    }
    case 'App\\Events\\StreamHostEvent':
      return eventLine('raid', '⚡', `<b>${esc(d.host_username)}</b> chegou com raid de <b>${d.number_viewers ?? 0}</b>!`, 'kick');
    case 'App\\Events\\FollowersUpdated':
      if (d.followed && d.username) return eventLine('follow', '♥', `<b>${esc(d.username)}</b> começou a seguir!`, 'kick');
  }
}

async function startKick() {
  kickGen++;
  kickAnnounced = false;
  if (kws) { kws.onclose = null; kws.close(); kws = null; }
  if (!settings.kickEnabled || !settings.kickChannel) return;
  const gen = kickGen;
  let ids = await window.casal.kickLookup(false);
  if (gen !== kickGen) return;
  if (!ids) {
    notice(`Não consegui achar o canal "${settings.kickChannel}" na Kick. Tento de novo em 1 minuto.`, 'err');
    setTimeout(() => { if (gen === kickGen) startKick(); }, 60000);
    return;
  }
  if (!kickPusherCfg) kickPusherCfg = await window.casal.kickPusher();
  if (gen !== kickGen) return;
  const ws = new WebSocket(`wss://ws-${kickPusherCfg.cluster}.pusher.com/app/${kickPusherCfg.key}?protocol=7&client=js&version=8.4.0&flash=false`);
  kws = ws;
  let ping = null;
  ws.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.event === 'pusher:connection_established') {
      kickRetry = 0;
      ws.send(JSON.stringify({ event: 'pusher:subscribe', data: { auth: '', channel: `chatrooms.${ids.chatroomId}.v2` } }));
      if (ids.channelId) ws.send(JSON.stringify({ event: 'pusher:subscribe', data: { auth: '', channel: `channel.${ids.channelId}` } }));
      ping = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ event: 'pusher:ping', data: {} })); }, 60000);
    } else if (m.event === 'pusher_internal:subscription_succeeded' && m.channel?.startsWith('chatrooms.')) {
      if (!kickAnnounced) notice(`Chat da Kick conectado (${settings.kickChannel}) ✅`);
      kickAnnounced = true;
    } else if (m.event === 'pusher:ping') {
      ws.send(JSON.stringify({ event: 'pusher:pong', data: {} }));
    } else if (m.event === 'pusher:error') {
      let code = m.data?.code;
      if (typeof m.data === 'string') { try { code = JSON.parse(m.data).code; } catch {} }
      if (code >= 4000 && code < 4100) kickPusherCfg = null; // chave mudou: pergunta de novo
      ws.close();
    } else if (!m.event.startsWith('pusher')) {
      handleKick(m.event, m.data);
    }
  };
  ws.onclose = () => {
    clearInterval(ping);
    if (gen !== kickGen) return;
    kws = null;
    const wait = Math.min(30000, 1000 * 2 ** kickRetry++);
    if (kickRetry === 4) notice('O chat da Kick caiu. Tentando reconectar...', 'err');
    setTimeout(async () => {
      if (gen !== kickGen) return;
      if (kickRetry > 4) await window.casal.kickLookup(true); // talvez o número da sala mudou
      startKick();
    }, wait);
  };
}

// ================= login =================
function showLogin() {
  $('#login').hidden = false;
  $('#loginTitle').textContent = 'Entrar com a Twitch';
  $('#btnLogin').hidden = false;
  $('#btnLoginCancel').hidden = true;
  $('#loginCode').hidden = true;
}
function hideLogin() { $('#login').hidden = true; $('#btnLoginLater').hidden = true; }

// Versão nova com comandos novos: a Twitch precisa liberar permissões a mais (entrar de novo, uma vez).
let reloginAsked = false;
function askRelogin() {
  if (reloginAsked) return;
  reloginAsked = true;
  showLogin();
  $('#loginTitle').textContent = 'Liberar os comandos novos';
  $('#loginText').innerHTML = 'Esta versão tem comandos novos (/shoutout, /raid, /vip...). Entre de novo com a Twitch uma vez para liberar. Confira o código e clique em <b>Autorizar</b>.';
  $('#btnLoginLater').hidden = false;
}
$('#btnLoginLater').addEventListener('click', hideLogin);

$('#btnLogin').addEventListener('click', async () => {
  $('#loginError').textContent = '';
  $('#btnLogin').disabled = true;
  const r = await window.casal.authStart();
  $('#btnLogin').disabled = false;
  if (!r.ok) { $('#loginError').textContent = r.error; return; }
  $('#btnLoginLater').hidden = true;
  $('#loginCode').textContent = r.userCode;
  $('#loginCode').hidden = false;
  $('#btnLogin').hidden = true;
  $('#btnLoginCancel').hidden = false;
  $('#loginText').innerHTML = 'O navegador abriu na Twitch. Confira se aparece este código e clique em <b>Autorizar</b>:';
  const w = await window.casal.authWait();
  $('#loginText').innerHTML = 'Clique no botão abaixo. O navegador vai abrir na página da Twitch: confira se o código é o mesmo e clique em <b>Autorizar</b>.';
  if (!w.ok) { $('#loginError').textContent = w.error; showLogin(); return; }
  hideLogin();
  notice(`Conectado como ${w.login}! ✅`);
  startTwitch();
});
$('#btnLoginCancel').addEventListener('click', () => window.casal.authCancel());

// ================= travar / destravar =================
let toastTimer = null;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1400);
}

function applyLock(v, notify) {
  locked = v;
  document.body.classList.toggle('locked', locked);
  document.body.classList.toggle('unlocked', !locked);
  $('#btnLock').textContent = locked ? '🔒' : '🔓';
  if (locked) closeCard();
  if (notify) toast(locked ? '🔒 Chat travado' : '🔓 Chat destravado');
  updateEmpty();
  scrollBottom();
}

window.casal.onLock(({ locked: v, notify }) => applyLock(v, notify));
$('#btnLock').addEventListener('click', () => window.casal.toggleLock());
$('#btnSettings').addEventListener('click', () => window.casal.openSettings());
$('#btnClose').addEventListener('click', () => window.casal.quit());

// ---------- redimensionar pelo cantinho ----------
(() => {
  const grip = $('#grip');
  let start = null, raf = 0, next = null;
  grip.addEventListener('pointerdown', async (e) => {
    if (locked) return;
    grip.setPointerCapture(e.pointerId);
    const b = await window.casal.getBounds();
    start = { x: e.screenX, y: e.screenY, w: b.width, h: b.height };
  });
  grip.addEventListener('pointermove', (e) => {
    if (!start) return;
    next = [start.w + e.screenX - start.x, start.h + e.screenY - start.y];
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; window.casal.resize(next[0], next[1]); });
  });
  const end = () => { if (start) { start = null; window.casal.resizeEnd(); } };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
})();

// ================= configurações =================
function applySettings(s) {
  const prev = settings;
  settings = s;
  document.documentElement.style.setProperty('--fs', `${s.fontSize}px`);
  document.documentElement.style.setProperty('--bga', String(s.bgOpacity / 100));
  if (!s.showEvents) feed.querySelectorAll('.ev').forEach((e) => e.remove());
  updateTargetButton();
  if (prev) {
    if (prev.kickChannel !== s.kickChannel) kickBroadcasterId = null;
    if (prev.twitchChannel !== s.twitchChannel) startTwitch();
    if (prev.kickEnabled !== s.kickEnabled || prev.kickChannel !== s.kickChannel) startKick();
  }
}
window.casal.onSettings(applySettings);
window.casal.onAuth((st) => {
  if (!st.loggedIn) {
    twsGen++;
    if (tws) { tws.onclose = null; tws.close(); tws = null; }
    session = null;
    broadcaster = null;
    setStatus();
    showLogin();
  } else if (!session) {
    startTwitch();
  }
});
window.casal.onNotice(({ text }) => notice(text));
window.casal.onKickAuth((st) => {
  const was = kickAuth.loggedIn;
  kickAuth = st;
  kickBroadcasterId = null;
  updateTargetButton();
  if (st.loggedIn && !was) notice(`Kick conectada como ${st.name || 'você'} ✅ Agora dá pra enviar e moderar na Kick.`);
});

// ================= início =================
(async () => {
  applySettings(await window.casal.getSettings());
  kickAuth = await window.casal.kickAuthStatus();
  applyLock(await window.casal.isLocked(), false);
  updateTargetButton();
  notice('Ctrl+Alt+F9 trava/destrava o chat. Destravado: arraste pela barra roxa e use o cantinho para mudar o tamanho.');
  startTwitch();
  startKick();
})();
