// Faux module « electron » pour les tests unitaires : les modules du processus
// principal se chargent dans Node, sans lancer l'app. Les données sont écrites
// dans un dossier temporaire, jamais dans le vrai profil d'Explora.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'explora-unit-'));
process.on('exit', () => fs.rmSync(userData, { recursive: true, force: true }));

// Page fictive : juste ce que TabManager utilise d'un webContents
class FakeWebContents extends EventEmitter {
  constructor() {
    super();
    this.url = '';
    this.destroyed = false;
    this.navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  }
  loadURL(url) { this.url = url; return Promise.resolve(); }
  getURL() { return this.url; }
  setWindowOpenHandler(fn) { this.windowOpenHandler = fn; }
  focus() { this.emit('focus'); }
  close() { this.destroyed = true; }
  isDestroyed() { return this.destroyed; }
  send() {}
}

class FakeView {
  constructor() { this.webContents = new FakeWebContents(); this.bounds = { x: 0, y: 0, width: 0, height: 0 }; }
  setBounds(b) { this.bounds = b; }
  getBounds() { return this.bounds; }
}

class FakeWindow extends EventEmitter {
  constructor([width, height] = [1280, 820]) {
    super();
    this.size = [width, height];
    this.webContents = new FakeWebContents();
    this.contentView = {
      children: [],
      addChildView(v) { this.children.push(v); },
      removeChildView(v) { this.children = this.children.filter((x) => x !== v); },
    };
  }
  getContentSize() { return this.size; }
  isDestroyed() { return false; }
}

const electron = {
  app: { getPath: () => userData, on() {}, userAgentFallback: 'Chrome' },
  ipcMain: { handle() {}, on() {} },
  net: { fetch: async () => ({ ok: false }) },
  protocol: {},
  session: { fromPartition: () => ({ fetch: (...args) => electron.session.fetch(...args) }), fetch: async () => { throw new Error('hors ligne'); } },
  webContents: {},
  WebContentsView: FakeView,
};

const load = Module._load;
Module._load = function (request, ...rest) {
  return request === 'electron' ? electron : load.call(this, request, ...rest);
};

const MAIN = path.join(__dirname, '..', '..', 'src', 'main');

// Charge un module de src/main avec un état neuf (comme après un redémarrage)
function fresh(name) {
  for (const key of Object.keys(require.cache)) if (key.startsWith(MAIN)) delete require.cache[key];
  return require(path.join(MAIN, name));
}

const writeJson = (name, data) => fs.writeFileSync(path.join(userData, name), JSON.stringify(data));
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(userData, name), 'utf8'));
const reset = () => {
  for (const f of fs.readdirSync(userData)) fs.rmSync(path.join(userData, f), { recursive: true, force: true });
};

module.exports = { electron, fresh, reset, userData, writeJson, readJson, FakeWindow };
