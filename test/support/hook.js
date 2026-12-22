// Chargé dans le processus principal d'Electron AVANT l'app (option -r), par
// test/support/explora.js. Isole les tests du vrai profil et d'internet, et rend
// pilotables les éléments natifs (menus, boîtes de dialogue, notifications).
const { EventEmitter } = require('events');
const fs = require('fs');
const { app, BrowserWindow, Menu, Notification, dialog, safeStorage, shell, utilityProcess } = require('electron');

const cfg = JSON.parse(process.env.EXPLORA_TEST);

// Profil jetable : main.js place son dossier dans « appData »
app.setPath('appData', cfg.appData);

// Tous les sites sont servis par le faux internet de test/support/web.js
app.commandLine.appendSwitch('host-resolver-rules', `MAP *:80 127.0.0.1:${cfg.httpPort}, MAP *:443 127.0.0.1:${cfg.httpsPort}`);
app.commandLine.appendSwitch('ignore-certificate-errors');
app.commandLine.appendSwitch('no-proxy-server');

const t = { menu: null, dialogs: [], answers: [], notifications: [], opened: [], filters: cfg.filters, engine: { error: null, wait: null } };
global.__test = t;

// Une erreur non rattrapée ouvre normalement une boîte de dialogue qui bloque
// l'app, même à la fermeture : ici, elle fait échouer le test (voir explora.js).
process.on('uncaughtException', (e) => {
  console.error('ERREUR NON RATTRAPÉE', e);
  app.exit(70);
});

// Listes du bloqueur de pub (fetch de Node, hors du réseau de Chromium)
global.fetch = async (url) => {
  if (t.filters === null) throw new Error('hors ligne');
  if (String(url).endsWith('.json')) return new Response('{"scriptlets":[],"redirects":[]}');
  return new Response(t.filters);
};

// Menus natifs : retenus au lieu d'être affichés (un vrai menu bloque la fenêtre)
Menu.prototype.popup = function popup() { t.menu = this; };

for (const name of ['showMessageBox', 'showOpenDialog', 'showSaveDialog']) {
  dialog[name] = async (...args) => {
    t.dialogs.push({ name, options: args.at(-1) });
    if (!t.answers.length) throw new Error(`Boîte de dialogue inattendue : ${name}`);
    return t.answers.shift();
  };
}

shell.openPath = async (p) => { t.opened.push(p); return ''; };
Notification.isSupported = () => true;
Notification.prototype.show = function show() { t.notifications.push(this); };

// Faux moteur de traduction, avec le protocole de src/main/translation/worker.js :
// « enfr(texte) ». `t.engine.error` le fait échouer, `t.engine.wait` (promesse)
// retient ses réponses.
utilityProcess.fork = () => {
  const proc = new EventEmitter();
  const loaded = new Set();
  const api = {
    load({ key, files }) {
      for (const f of [files.model, files.lex, ...files.vocabs]) fs.accessSync(f);
      loaded.add(key);
      return true;
    },
    free: (key) => loaded.delete(key),
    async translate({ keys, texts }) {
      await t.engine.wait;
      if (t.engine.error) throw new Error(t.engine.error);
      for (const k of keys) if (!loaded.has(k)) throw new Error(`Modèle non chargé : ${k}`);
      return texts.map((text) => keys.reduce((out, k) => `${k}(${out})`, text));
    },
  };
  proc.postMessage = async ({ id, name, args }) => {
    try {
      proc.emit('message', { id, result: await api[name](...args) });
    } catch (e) {
      proc.emit('message', { id, error: e.message });
    }
  };
  proc.kill = () => setImmediate(() => proc.emit('exit', 0));
  return proc;
};

// Pas de trousseau système sur une machine Linux de test ; sous Windows, le
// vrai chiffrement (DPAPI) est utilisé.
if (process.platform === 'linux') {
  safeStorage.isAsyncEncryptionAvailable = async () => true;
  safeStorage.encryptStringAsync = async (s) => Buffer.from(`test:${Buffer.from(s).toString('hex')}`);
  safeStorage.decryptStringAsync = async (b) => ({ result: Buffer.from(b.toString().slice(5), 'hex').toString(), shouldReEncrypt: false });
}

// Raccourci clavier envoyé à une page, comme une vraie frappe
t.press = (urlPart, keyCode, modifiers) => {
  const { webContents } = require('electron');
  const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().includes(urlPart));
  if (!wc) throw new Error(`Page introuvable : ${urlPart}`);
  wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
};

// Clic dans le dernier menu affiché : chemin de libellés (sous-menus)
t.clickMenu = (labels) => {
  let items = t.menu?.items || [];
  let item;
  for (const label of labels) {
    item = items.find((i) => i.label.startsWith(label));
    if (!item) throw new Error(`« ${label} » absent du menu : ${items.map((i) => i.label).join(' | ')}`);
    items = item.submenu?.items || [];
  }
  if (!item.enabled) throw new Error(`« ${item.label} » est grisé`);
  item.click({}, BrowserWindow.getAllWindows()[0]);
};
