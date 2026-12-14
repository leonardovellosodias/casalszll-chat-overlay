'use strict';
const $ = (s) => document.getElementById(s);

const labels = {
  fontSize: (v) => `${v} px`,
  bgOpacity: (v) => `${v}%`,
  width: (v) => `${v} px`,
  messageSeconds: (v) => (v >= 60 ? `${Math.floor(v / 60)} min${v % 60 ? ` ${v % 60} s` : ''}` : `${v} s`)
};
const labelEl = { fontSize: 'vFont', bgOpacity: 'vBg', width: 'vWidth', messageSeconds: 'vSec' };

function fill(s) {
  for (const k of Object.keys(labels)) {
    if (document.activeElement !== $(k)) $(k).value = s[k];
    $(labelEl[k]).textContent = labels[k](s[k]);
  }
  for (const k of ['messagesFixed', 'showEvents', 'kickEnabled', 'autoUpdate']) $(k).checked = !!s[k];
  for (const k of ['twitchChannel', 'kickChannel']) if (document.activeElement !== $(k)) $(k).value = s[k] || '';
  $('messageSeconds').disabled = !!s.messagesFixed;
  $('kickChannel').disabled = !s.kickEnabled;
}

async function account() {
  const st = await window.casal.authStatus();
  $('acct').textContent = st.loggedIn ? `✔ Conectado: ${st.login}` : 'Não conectado (entre pela janela do chat)';
  $('acct').classList.toggle('on', st.loggedIn);
  $('logout').hidden = !st.loggedIn;
}

for (const k of Object.keys(labels)) {
  $(k).addEventListener('input', () => {
    const v = Number($(k).value);
    $(labelEl[k]).textContent = labels[k](v);
    window.casal.setSettings({ [k]: v });
  });
}
for (const k of ['messagesFixed', 'showEvents', 'kickEnabled', 'autoUpdate']) {
  $(k).addEventListener('change', () => window.casal.setSettings({ [k]: $(k).checked }));
}
for (const k of ['twitchChannel', 'kickChannel']) {
  const commit = () => { const v = $(k).value.trim(); if (v) window.casal.setSettings({ [k]: v }); };
  $(k).addEventListener('change', commit);
  $(k).addEventListener('keydown', (e) => { if (e.key === 'Enter') { commit(); $(k).blur(); } });
}

async function kickAccount() {
  const st = await window.casal.kickAuthStatus();
  $('kacct').textContent = !st.configured ? 'Login da Kick indisponível nesta versão'
    : st.loggedIn ? `✔ Kick: ${st.name || 'conectada'}` : 'Kick: não conectada';
  $('kacct').classList.toggle('kon', st.loggedIn);
  $('klogin').hidden = !st.configured || st.loggedIn;
  $('klogout').hidden = !st.loggedIn;
  // Sem app da Kick configurado: a Kick fica só lendo, então esconde a parte do login.
  $('kacct').parentElement.hidden = !st.configured;
  $('khint').hidden = !st.configured;
}
$('klogin').addEventListener('click', async () => {
  $('klogin').disabled = true;
  $('kacct').textContent = 'Abrindo a Kick no navegador... autorize lá';
  const r = await window.casal.kickLogin();
  $('klogin').disabled = false;
  if (!r.ok) $('khint').textContent = r.error;
  kickAccount();
});
$('klogout').addEventListener('click', async () => { await window.casal.kickLogout(); kickAccount(); });
window.casal.onKickAuth(kickAccount);

$('logout').addEventListener('click', async () => { await window.casal.authLogout(); account(); });
$('close').addEventListener('click', () => window.casal.closeSettings());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.casal.closeSettings(); });

window.casal.onSettings(fill);
window.casal.onAuth(account);

(async () => {
  fill(await window.casal.getSettings());
  account();
  kickAccount();
  $('ver').textContent = `CasalszLL Chat · versão ${await window.casal.version()}`;
})();
