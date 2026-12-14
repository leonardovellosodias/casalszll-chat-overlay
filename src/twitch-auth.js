// Login com a Twitch pelo "Device Code Flow" (cliente público, sem senha nem chave secreta).
// O app mostra um código, abre o navegador e a pessoa só clica em "Autorizar".
const { app, safeStorage, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const CLIENT_ID = 'sjnkhuj5qx2nazo0lew8c6tf0z0grz';
const SCOPES = [
  'user:read:chat',                  // ler o chat (EventSub)
  'user:write:chat',                 // enviar mensagens
  'moderator:read:followers',        // aviso de novo seguidor
  'moderator:manage:banned_users',   // timeout / ban
  'moderator:manage:chat_messages',  // apagar mensagem / limpar chat
  'moderator:manage:shoutouts',      // /shoutout
  'moderator:manage:announcements',  // /announce
  'moderator:manage:chat_settings',  // /slow, /emoteonly, /followers, /subscribers
  'channel:manage:raids',            // /raid
  'channel:manage:vips',             // /vip
  'channel:manage:moderators'        // /mod
].join(' ');

const ID = 'https://id.twitch.tv/oauth2';

function tokenFile() {
  return path.join(app.getPath('userData'), 'twitch-login.bin');
}

let auth = null; // { access_token, refresh_token, login, user_id }

function persist() {
  try {
    const json = JSON.stringify(auth);
    const data = safeStorage.isEncryptionAvailable()
      ? Buffer.concat([Buffer.from('ENC1'), safeStorage.encryptString(json)])
      : Buffer.from('RAW1' + json);
    fs.mkdirSync(path.dirname(tokenFile()), { recursive: true });
    fs.writeFileSync(tokenFile(), data);
  } catch (e) {
    console.error('Falha ao salvar login', e);
  }
}

function restore() {
  try {
    const buf = fs.readFileSync(tokenFile());
    const tag = buf.subarray(0, 4).toString();
    const body = buf.subarray(4);
    const json = tag === 'ENC1' ? safeStorage.decryptString(body) : body.toString();
    auth = JSON.parse(json);
  } catch {
    auth = null;
  }
}

async function postForm(url, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString()
  });
  let data = {};
  try { data = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, data };
}

async function validate() {
  if (!auth?.access_token) return false;
  try {
    const res = await fetch(`${ID}/validate`, {
      headers: { Authorization: `OAuth ${auth.access_token}` }
    });
    if (!res.ok) return false;
    const d = await res.json();
    auth.login = d.login;
    auth.user_id = d.user_id;
    auth.scopes = d.scopes || [];
    auth.expires_at = Date.now() + (d.expires_in || 0) * 1000;
    return true;
  } catch {
    // Sem internet: mantém o token e tenta depois.
    return !!auth.user_id;
  }
}

let refreshing = null;
async function refresh() {
  if (!auth?.refresh_token) return false;
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const r = await postForm(`${ID}/token`, {
      client_id: CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: auth.refresh_token
    });
    if (!r.ok || !r.data.access_token) {
      if (r.status === 400 || r.status === 401) { auth = null; persist(); }
      return false;
    }
    auth.access_token = r.data.access_token;
    if (r.data.refresh_token) auth.refresh_token = r.data.refresh_token;
    await validate();
    persist();
    return true;
  })();
  try { return await refreshing; } finally { refreshing = null; }
}

// Devolve um token válido (renova sozinho quando precisa) ou null se não está logado.
async function getSession() {
  if (!auth) restore();
  if (!auth) return null;
  const soon = auth.expires_at && auth.expires_at - Date.now() < 5 * 60 * 1000;
  if (soon || !(await validate())) {
    if (!(await refresh())) return null;
  }
  persist();
  return sessionObj();
}

function sessionObj() {
  const have = new Set(auth.scopes || []);
  const missing = SCOPES.split(' ').filter((x) => !have.has(x));
  return { token: auth.access_token, login: auth.login, userId: auth.user_id, clientId: CLIENT_ID, missingScopes: auth.scopes ? missing : [] };
}

async function forceRefresh() {
  if (!auth) restore();
  if (!(await refresh())) return null;
  return sessionObj();
}

let pendingLogin = null;

// Passo 1: pede um código à Twitch e abre o navegador.
async function startLogin() {
  const r = await postForm(`${ID}/device`, { client_id: CLIENT_ID, scopes: SCOPES });
  if (!r.ok) throw new Error(r.data.message || `Twitch respondeu ${r.status}`);
  const d = r.data;
  pendingLogin = { ...d, cancelled: false, started: Date.now() };
  shell.openExternal(d.verification_uri);
  return { userCode: d.user_code, url: d.verification_uri, expiresIn: d.expires_in };
}

// Passo 2: espera a pessoa autorizar no navegador.
async function waitLogin() {
  const p = pendingLogin;
  if (!p) throw new Error('Nenhum login em andamento');
  let interval = (p.interval || 5) * 1000;
  while (!p.cancelled && Date.now() - p.started < p.expires_in * 1000) {
    await new Promise((ok) => setTimeout(ok, interval));
    if (p.cancelled) break;
    const r = await postForm(`${ID}/token`, {
      client_id: CLIENT_ID,
      scopes: SCOPES,
      device_code: p.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    });
    if (r.ok && r.data.access_token) {
      auth = { access_token: r.data.access_token, refresh_token: r.data.refresh_token };
      await validate();
      persist();
      pendingLogin = null;
      return { login: auth.login };
    }
    const msg = r.data.message || '';
    if (msg === 'authorization_pending') continue;
    if (msg === 'slow_down') { interval += 2000; continue; }
    pendingLogin = null;
    throw new Error(msg === 'access_denied' ? 'Autorização recusada.' : `Login falhou: ${msg || r.status}`);
  }
  pendingLogin = null;
  throw new Error(p.cancelled ? 'Login cancelado.' : 'O código expirou. Tente de novo.');
}

function cancelLogin() {
  if (pendingLogin) pendingLogin.cancelled = true;
}

async function logout() {
  if (!auth) restore();
  if (auth?.access_token) {
    postForm(`${ID}/revoke`, { client_id: CLIENT_ID, token: auth.access_token }).catch(() => {});
  }
  auth = null;
  try { fs.unlinkSync(tokenFile()); } catch {}
}

function status() {
  if (!auth) restore();
  return auth ? { loggedIn: true, login: auth.login } : { loggedIn: false };
}

module.exports = { getSession, forceRefresh, startLogin, waitLogin, cancelLogin, logout, status, CLIENT_ID };
