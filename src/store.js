// Guarda configurações e posição da janela num arquivo JSON na pasta do usuário.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  fontSize: 17,          // px
  bgOpacity: 40,         // % do fundo escuro quando travado
  width: 440,            // px
  height: 520,           // px
  messageSeconds: 30,    // tempo da mensagem na tela (travado)
  messagesFixed: false,  // true = mensagens não somem
  showEvents: true,      // follow, sub, sub de presente, raid
  twitchChannel: 'casalszll',
  kickEnabled: true,
  kickChannel: 'casalszll',
  kickChatroomId: null,  // descoberto automaticamente
  kickChannelId: null,
  autoUpdate: true,
  sendTo: 'both',        // onde a mensagem digitada vai: twitch | kick | both
  x: null,
  y: null,
  locked: false
};

function file() {
  return path.join(app.getPath('userData'), 'config.json');
}

let cache = null;

function load() {
  if (cache) return cache;
  try {
    cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}
function saveNow() {
  clearTimeout(saveTimer);
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(cache, null, 2));
  } catch (e) {
    console.error('Falha ao salvar config', e);
  }
}

function get() { return { ...load() }; }
function set(patch) {
  load();
  Object.assign(cache, patch);
  save();
  return get();
}

module.exports = { get, set, saveNow, DEFAULTS };
