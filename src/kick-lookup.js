// Descobre o número da sala de chat da Kick a partir do nome do canal.
// A Kick protege a API com Cloudflare, então tenta primeiro um pedido normal
// e, se não der, abre a página escondida num navegador interno e lê o JSON.
const { BrowserWindow, net } = require('electron');

function parse(text) {
  try {
    const d = JSON.parse(text);
    if (d?.chatroom?.id) return { chatroomId: d.chatroom.id, channelId: d.id || d.chatroom.channel_id || null };
  } catch {}
  return null;
}

async function viaFetch(slug) {
  try {
    const res = await net.fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, {
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;
    return parse(await res.text());
  } catch {
    return null;
  }
}

function viaHiddenWindow(slug) {
  return new Promise((resolve) => {
    const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true } });
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      if (!win.isDestroyed()) win.destroy();
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), 25000);
    const poll = setInterval(async () => {
      if (win.isDestroyed()) return finish(null);
      try {
        const txt = await win.webContents.executeJavaScript('document.body ? document.body.innerText : ""');
        const r = parse(txt);
        if (r) finish(r);
      } catch {}
    }, 1000);
    win.loadURL(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`).catch(() => {});
  });
}

async function lookupKick(slug) {
  return (await viaFetch(slug)) || (await viaHiddenWindow(slug));
}

module.exports = { lookupKick };
