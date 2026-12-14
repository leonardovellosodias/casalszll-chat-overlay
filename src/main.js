// CasalszLL Chat - janela de chat transparente, sem bordas e sempre por cima do jogo.
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, Tray, screen, shell, nativeImage } = require('electron');
const path = require('path');
const store = require('./store');
const twitch = require('./twitch-auth');
const kickAuth = require('./kick-auth');
const { lookupKick, kickPusher } = require('./kick-lookup');

const HOTKEY = 'Control+Alt+F9';
const MIN_W = 260, MAX_W = 1000, MIN_H = 160, MAX_H = 1400;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let settingsWin = null;
let tray = null;
let locked = false;
let topTimer = null;

// ---------- janela principal ----------
function visibleOnSomeDisplay(b) {
  return screen.getAllDisplays().some(({ workArea: a }) =>
    b.x + 60 < a.x + a.width && b.x + b.width - 60 > a.x && b.y >= a.y - 10 && b.y + 40 < a.y + a.height);
}

function initialBounds() {
  const s = store.get();
  const width = clamp(s.width, MIN_W, MAX_W);
  const height = clamp(s.height, MIN_H, MAX_H);
  if (s.x != null && s.y != null) {
    const b = { x: s.x, y: s.y, width, height };
    if (visibleOnSomeDisplay(b)) return b;
  }
  const a = screen.getPrimaryDisplay().workArea;
  return { x: a.x + 30, y: a.y + Math.round((a.height - height) / 2), width, height };
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, Math.round(Number(v) || lo))); }

function createWindow() {
  const b = initialBounds();
  win = new BrowserWindow({
    ...b,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,       // redimensionamos pelo cantinho (janelas transparentes no Windows não têm borda)
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'CasalszLL Chat',
    icon: path.join(__dirname, 'icon256.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.on('moved', saveBounds);
  win.on('resized', saveBounds);
  win.on('close', () => { saveBounds(); store.saveNow(); });
  win.on('closed', () => { win = null; app.quit(); });

  // Links clicados no chat abrem no navegador normal.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.webContents.once('did-finish-load', () => setLocked(!!store.get().locked && twitch.status().loggedIn, false));

  // Alguns jogos tentam ficar por cima: reforça o "sempre por cima" de tempos em tempos.
  topTimer = setInterval(() => {
    if (win && !win.isDestroyed() && win.isVisible()) {
      win.setAlwaysOnTop(true, 'screen-saver');
      if (locked) win.moveTop();
    }
  }, 3000);
}

function saveBounds() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  store.set({ x: b.x, y: b.y, width: b.width, height: b.height });
}

function setLocked(value, notify = true) {
  locked = !!value;
  if (!win || win.isDestroyed()) return;
  if (locked) {
    win.setIgnoreMouseEvents(true);   // clique passa direto pro jogo
    win.setFocusable(false);
    win.blur();
  } else {
    win.setIgnoreMouseEvents(false);
    win.setFocusable(true);
    win.show();
    win.focus();
  }
  win.setAlwaysOnTop(true, 'screen-saver');
  store.set({ locked });
  win.webContents.send('lock:changed', { locked, notify });
  updateTrayMenu();
}

// ---------- configurações ----------
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  const wb = win ? win.getBounds() : { x: 100, y: 100, width: 440 };
  const area = screen.getDisplayMatching(wb).workArea;
  const W = 470, H = 700;
  let x = wb.x + wb.width + 12;
  if (x + W > area.x + area.width) x = Math.max(area.x, wb.x - W - 12);
  const y = clamp(wb.y, area.y, area.y + area.height - H);
  settingsWin = new BrowserWindow({
    x, y, width: W, height: Math.min(H, area.height),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    title: 'Configurações - CasalszLL Chat',
    icon: path.join(__dirname, 'icon256.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  settingsWin.setAlwaysOnTop(true, 'screen-saver');
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.on('closed', () => { settingsWin = null; });
}

function broadcast(channel, data) {
  for (const w of [win, settingsWin]) {
    if (w && !w.isDestroyed()) w.webContents.send(channel, data);
  }
}

// ---------- bandeja (perto do relógio) ----------
function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'tray.png')));
  tray.setToolTip('CasalszLL Chat (Ctrl+Alt+F9 trava/destrava)');
  tray.on('click', () => setLocked(!locked));
  updateTrayMenu();
}

function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: locked ? 'Destravar chat  (Ctrl+Alt+F9)' : 'Travar chat  (Ctrl+Alt+F9)', click: () => setLocked(!locked) },
    { label: 'Configurações', click: openSettings },
    { label: 'Trazer o chat para o meio da tela', click: recenter },
    { type: 'separator' },
    { label: `Versão ${app.getVersion()}`, enabled: false },
    { label: 'Fechar o CasalszLL Chat', click: () => app.quit() }
  ]));
}

function recenter() {
  if (!win) return;
  const a = screen.getPrimaryDisplay().workArea;
  const b = win.getBounds();
  win.setBounds({ x: a.x + Math.round((a.width - b.width) / 2), y: a.y + Math.round((a.height - b.height) / 2), width: b.width, height: b.height });
  saveBounds();
  setLocked(false);
}

// ---------- atualização automática ----------
function setupUpdater() {
  if (!app.isPackaged || !store.get().autoUpdate) return;
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (i) => broadcast('app:notice', { text: `Baixando a versão nova ${i.version}...` }));
  autoUpdater.on('update-downloaded', (i) => broadcast('app:notice', { text: `Versão ${i.version} pronta! Ela instala sozinha quando você fechar o app.` }));
  autoUpdater.on('error', (e) => console.error('update', e));
  autoUpdater.checkForUpdates().catch(() => {});
  setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 2 * 60 * 60 * 1000);
}

// ---------- comunicação com as telas ----------
ipcMain.handle('settings:get', () => store.get());
ipcMain.handle('settings:set', (_e, patch) => {
  const allowed = ['fontSize', 'bgOpacity', 'width', 'messageSeconds', 'messagesFixed', 'showEvents',
    'twitchChannel', 'kickEnabled', 'kickChannel', 'autoUpdate', 'sendTo'];
  const clean = {};
  for (const k of allowed) if (k in patch) clean[k] = patch[k];
  if ('twitchChannel' in clean) clean.twitchChannel = String(clean.twitchChannel).trim().toLowerCase().replace(/^.*twitch\.tv\//, '');
  if ('kickChannel' in clean) {
    clean.kickChannel = String(clean.kickChannel).trim().toLowerCase().replace(/^.*kick\.com\//, '');
    if (clean.kickChannel !== store.get().kickChannel) { clean.kickChatroomId = null; clean.kickChannelId = null; }
  }
  if ('width' in clean && win) {
    clean.width = clamp(clean.width, MIN_W, MAX_W);
    const b = win.getBounds();
    win.setBounds({ ...b, width: clean.width });
  }
  const s = store.set(clean);
  broadcast('settings:changed', s);
  return s;
});

ipcMain.handle('auth:status', () => twitch.status());
ipcMain.handle('auth:session', () => twitch.getSession());
ipcMain.handle('auth:refresh', () => twitch.forceRefresh());
ipcMain.handle('auth:start', async () => {
  try { return { ok: true, ...(await twitch.startLogin()) }; } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('auth:wait', async () => {
  try {
    const r = await twitch.waitLogin();
    broadcast('auth:changed', twitch.status());
    return { ok: true, ...r };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('auth:cancel', () => twitch.cancelLogin());
ipcMain.handle('auth:logout', async () => {
  await twitch.logout();
  broadcast('auth:changed', twitch.status());
  return true;
});

ipcMain.handle('kick:lookup', async (_e, force) => {
  const s = store.get();
  if (!force && s.kickChatroomId) return { chatroomId: s.kickChatroomId, channelId: s.kickChannelId };
  const r = await lookupKick(s.kickChannel);
  if (r) store.set({ kickChatroomId: r.chatroomId, kickChannelId: r.channelId });
  return r;
});

ipcMain.handle('kick:pusher', () => kickPusher());

// ---- Kick: login e API oficial (enviar mensagem, ban, timeout, apagar) ----
ipcMain.handle('kickauth:status', () => kickAuth.status());
ipcMain.handle('kickauth:login', async () => {
  try {
    const r = await kickAuth.login();
    broadcast('kickauth:changed', kickAuth.status());
    return { ok: true, ...r };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('kickauth:cancel', () => kickAuth.cancel());
ipcMain.handle('kickauth:logout', async () => {
  await kickAuth.logout();
  broadcast('kickauth:changed', kickAuth.status());
  return true;
});
ipcMain.handle('kick:api', async (_e, method, p, body) => {
  if (!/^(GET|POST|DELETE|PATCH)$/.test(method) || !/^\/(chat|moderation|users|channels)\b/.test(p)) return { ok: false, error: 'Chamada não permitida' };
  try { return await kickAuth.api(method, p, body); } catch (e) { return { ok: false, error: e.message }; }
});
// Descobre o número de usuário de alguém na Kick pelo nome.
ipcMain.handle('kick:userId', async (_e, username) => {
  const r = await lookupKick(String(username || '').replace(/^@/, '').toLowerCase());
  return r?.userId || null;
});

ipcMain.handle('win:toggleLock', () => { setLocked(!locked); return locked; });
ipcMain.handle('win:isLocked', () => locked);
ipcMain.handle('win:openSettings', () => openSettings());
ipcMain.handle('win:closeSettings', () => { if (settingsWin) settingsWin.close(); });
ipcMain.handle('win:quit', () => app.quit());
ipcMain.handle('win:getBounds', () => (win ? win.getBounds() : null));
ipcMain.on('win:resize', (_e, { width, height }) => {
  if (!win || locked) return;
  const b = win.getBounds();
  win.setBounds({ x: b.x, y: b.y, width: clamp(width, MIN_W, MAX_W), height: clamp(height, MIN_H, MAX_H) });
});
ipcMain.on('win:resizeEnd', () => {
  saveBounds();
  const b = win.getBounds();
  broadcast('settings:changed', store.set({ width: b.width }));
});
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('app:openExternal', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });

// ---------- início ----------
app.on('second-instance', () => { if (win) { setLocked(false); } });

app.whenReady().then(() => {
  createWindow();
  createTray();
  const ok = globalShortcut.register(HOTKEY, () => setLocked(!locked));
  if (!ok) setTimeout(() => broadcast('app:notice', { text: 'Não consegui registrar o atalho Ctrl+Alt+F9 (outro programa já usa). Use o ícone perto do relógio.' }), 3000);
  setupUpdater();
  // Só para testes automáticos: CASAL_SHOT=arquivo.png tira um print da janela e fecha.
  if (process.env.CASAL_SHOT) {
    if (process.env.CASAL_DEMO) {
      win.webContents.once('did-finish-load', () => setTimeout(() => {
        win.webContents.executeJavaScript(require('fs').readFileSync(process.env.CASAL_DEMO, 'utf8')).catch((e) => console.error(e));
        if (process.env.CASAL_DEMO_LOCK) setLocked(true);
      }, 1500));
    }
    setTimeout(async () => {
      require('fs').writeFileSync(process.env.CASAL_SHOT, (await win.webContents.capturePage()).toPNG());
      app.quit();
    }, Number(process.env.CASAL_SHOT_DELAY || 8000));
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  clearInterval(topTimer);
  store.saveNow();
});
app.on('window-all-closed', () => app.quit());
