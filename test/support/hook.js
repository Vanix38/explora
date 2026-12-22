// Chargé dans le processus principal d'Electron AVANT l'app (option -r), par
// test/support/explora.js. Isole les tests du vrai profil et d'internet, et rend
// pilotables les éléments natifs (menus, boîtes de dialogue, notifications).
const { app, BrowserWindow, Menu, Notification, dialog, safeStorage, shell } = require('electron');

const cfg = JSON.parse(process.env.EXPLORA_TEST);

// Profil jetable : main.js place son dossier dans « appData »
app.setPath('appData', cfg.appData);

// Tous les sites sont servis par le faux internet de test/support/web.js
app.commandLine.appendSwitch('host-resolver-rules', `MAP *:80 127.0.0.1:${cfg.httpPort}, MAP *:443 127.0.0.1:${cfg.httpsPort}`);
app.commandLine.appendSwitch('ignore-certificate-errors');
app.commandLine.appendSwitch('no-proxy-server');

const t = { menu: null, dialogs: [], answers: [], notifications: [], opened: [], filters: cfg.filters };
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
