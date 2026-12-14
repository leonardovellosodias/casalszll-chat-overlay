// Login com a Kick (OAuth 2.1 + PKCE) e chamadas à API oficial da Kick.
// O navegador abre na Kick, a pessoa autoriza e a Kick devolve para http://localhost:38475/callback,
// onde o próprio app recebe o código.
const { app, safeStorage, shell, net } = require('electron');
const crypto = require('crypto');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 38475;
const REDIRECT = `http://localhost:${PORT}/callback`;
const SCOPES = 'user:read channel:read chat:write moderation:ban moderation:chat_message:manage';
const ID = 'https://id.kick.com';
const API = 'https://api.kick.com/public/v1';

// Client ID/secret do app da Kick: vêm do GitHub (segredos) na hora de montar o instalador.
function appCreds() {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(__dirname, 'kick-app.json'), 'utf8'));
    if (c.clientId && c.clientSecret) return c;
  } catch {}
  return null;
}

function tokenFile() { return path.join(app.getPath('userData'), 'kick-login.bin'); }
let auth = null; // { access_token, refresh_token, expires_at, user_id, name }

function persist() {
  try {
    if (!auth) { fs.rmSync(tokenFile(), { force: true }); return; }
    const json = JSON.stringify(auth);
    const data = safeStorage.isEncryptionAvailable()
      ? Buffer.concat([Buffer.from('ENC1'), safeStorage.encryptString(json)])
      : Buffer.from('RAW1' + json);
    fs.mkdirSync(path.dirname(tokenFile()), { recursive: true });
    fs.writeFileSync(tokenFile(), data);
  } catch (e) { console.error('kick persist', e); }
}
function restore() {
  if (auth) return;
  try {
    const buf = fs.readFileSync(tokenFile());
    const body = buf.subarray(4);
    auth = JSON.parse(buf.subarray(0, 4).toString() === 'ENC1' ? safeStorage.decryptString(body) : body.toString());
  } catch { auth = null; }
}

async function postForm(url, params) {
  const res = await net.fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params).toString()
  });
  let data = {};
  try { data = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, data };
}

function saveTokens(d) {
  auth = {
    ...(auth || {}),
    access_token: d.access_token,
    refresh_token: d.refresh_token || auth?.refresh_token,
    expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000
  };
}

async function refresh() {
  const c = appCreds();
  if (!c || !auth?.refresh_token) return false;
  const r = await postForm(`${ID}/oauth/token`, {
    grant_type: 'refresh_token', refresh_token: auth.refresh_token, client_id: c.clientId, client_secret: c.clientSecret
  });
  if (!r.ok || !r.data.access_token) {
    if (r.status === 400 || r.status === 401) { auth = null; persist(); }
    return false;
  }
  saveTokens(r.data);
  persist();
  return true;
}

async function token() {
  restore();
  if (!auth) return null;
  if (!auth.expires_at || auth.expires_at - Date.now() < 5 * 60 * 1000) {
    if (!(await refresh())) return auth ? auth.access_token : null;
  }
  return auth.access_token;
}

// Chamada à API da Kick (feita aqui no processo principal por causa do CORS).
async function api(method, p, body, retry = true) {
  const t = await token();
  if (!t) return { ok: false, status: 401, error: 'Não está logado na Kick' };
  const res = await net.fetch(API + p, {
    method,
    headers: { Authorization: `Bearer ${t}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 401 && retry && (await refresh())) return api(method, p, body, false);
  let data = null;
  try { data = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, data, error: res.ok ? null : (data?.message || `Erro ${res.status}`) };
}

let pending = null;

function b64url(buf) { return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

const PAGE = (title, text) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="background:#0e091a;color:#f3eefc;font-family:Segoe UI,sans-serif;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center;border:2px solid #53fc18;border-radius:16px;padding:30px 40px"><h2>${title}</h2><p>${text}</p></div>`;

// Abre a Kick no navegador e espera a autorização (até 5 minutos).
function login() {
  const c = appCreds();
  if (!c) return Promise.reject(new Error('O login da Kick ainda não foi configurado nesta versão do app.'));
  if (pending) pending.cancel();
  return new Promise((resolve, reject) => {
    const verifier = b64url(crypto.randomBytes(32));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));
    let done = false;
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, REDIRECT);
      if (u.pathname !== '/callback') { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (u.searchParams.get('state') !== state || !u.searchParams.get('code')) {
        res.end(PAGE('Não deu certo', 'A Kick não autorizou. Volte para o app e tente de novo.'));
        return finish(new Error('A Kick não autorizou.'));
      }
      const r = await postForm(`${ID}/oauth/token`, {
        grant_type: 'authorization_code', code: u.searchParams.get('code'), client_id: c.clientId, client_secret: c.clientSecret,
        redirect_uri: REDIRECT, code_verifier: verifier
      });
      if (!r.ok || !r.data.access_token) {
        res.end(PAGE('Não deu certo', 'A Kick recusou o login. Volte para o app e tente de novo.'));
        return finish(new Error(`A Kick recusou o login (${r.data?.message || r.status}).`));
      }
      auth = null;
      saveTokens(r.data);
      const me = await api('GET', '/users');
      const u0 = me.data?.data?.[0];
      if (u0) { auth.user_id = u0.user_id; auth.name = u0.name; }
      persist();
      res.end(PAGE('Pronto! ✅', 'Kick conectada no CasalszLL Chat. Pode fechar esta aba.'));
      finish(null, { name: auth.name });
    });
    const timer = setTimeout(() => finish(new Error('Demorou demais. Tente de novo.')), 5 * 60 * 1000);
    function finish(err, val) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setTimeout(() => server.close(), 500);
      pending = null;
      err ? reject(err) : resolve(val);
    }
    pending = { cancel: () => finish(new Error('Login cancelado.')) };
    server.on('error', (e) => finish(new Error(e.code === 'EADDRINUSE' ? `A porta ${PORT} está em uso. Feche outros apps e tente de novo.` : e.message)));
    server.listen(PORT, '127.0.0.1', () => {
      const q = new URLSearchParams({
        client_id: c.clientId, response_type: 'code', redirect_uri: REDIRECT, state, scope: SCOPES,
        code_challenge: challenge, code_challenge_method: 'S256'
      });
      shell.openExternal(`${ID}/oauth/authorize?${q}`);
    });
  });
}

function cancel() { if (pending) pending.cancel(); }

async function logout() {
  restore();
  if (auth?.access_token) {
    net.fetch(`${ID}/oauth/revoke?${new URLSearchParams({ token: auth.access_token, token_hint_type: 'access_token' })}`, { method: 'POST' }).catch(() => {});
  }
  auth = null;
  persist();
}

function status() {
  restore();
  return { configured: !!appCreds(), loggedIn: !!auth, name: auth?.name || null, userId: auth?.user_id || null };
}

module.exports = { login, cancel, logout, status, api, REDIRECT };
