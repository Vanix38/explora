// Lance le vrai Explora sur un profil jetable et donne de quoi le piloter.
//   test('…', async ({ explora, web }) => { const app = await explora(); … })
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test: base, expect, _electron } = require('@playwright/test');
const { startWeb } = require('./web');

const ROOT = path.join(__dirname, '..', '..');
const FILTERS = '||pub.test^\nmagasin.test##.banniere-pub\n';

class Explora {
  constructor(app, dir) {
    this.app = app;
    this.dir = dir;
  }

  async init() {
    this.ui = await this.page('renderer/index.html');
    await expect.poll(async () => (await this.state()).tabs.length).toBeGreaterThan(0);
    await expect(this.ui.locator('.engine.active')).toHaveCount(1);
    return this;
  }

  // Page ouverte dont l'adresse contient `part` (attend qu'elle existe)
  async page(part) {
    let found;
    await expect.poll(() => {
      found = this.app.windows().find((w) => w.url().includes(part));
      return !!found;
    }, { message: `page « ${part} »` }).toBe(true);
    await found.waitForLoadState();
    return found;
  }

  state() { return this.ui.evaluate(() => window.nav.getState()); }
  async active() { const s = await this.state(); return s.tabs.find((t) => t.id === s.activeId); }
  async expectActive(url) {
    await expect.poll(async () => { const t = await this.active(); return t.loading ? '' : t.url; }).toBe(url);
  }
  async expectTabs(urls) { await expect.poll(async () => (await this.state()).tabs.map((t) => t.url)).toEqual(urls); }

  // Saisie dans la barre d'adresse
  async type(text) {
    await this.ui.locator('#address').click();
    await this.ui.keyboard.press('ControlOrMeta+a');
    await this.ui.keyboard.type(text);
  }
  async go(text) {
    await this.type(text);
    await this.ui.keyboard.press('Enter');
  }
  async goTo(url) {
    await this.go(url);
    await this.expectActive(url);
    return this.page(url);
  }
  async openTab(url) {
    await this.ui.evaluate((u) => window.nav.newTab(u), url);
    await this.expectActive(url);
    return this.page(url);
  }
  // Page interne (réglages, favoris…)
  async internal(name) {
    await this.ui.evaluate((u) => window.nav.newTab(u), `explora://${name}/`);
    return this.page(`explora://${name}/`);
  }

  // Raccourci clavier, reçu par l'interface ou par la page `from`
  press(keys, from = 'renderer/index.html') {
    const parts = keys.split('+');
    const key = parts.pop();
    return this.app.evaluate((_e, a) => global.__test.press(a.from, a.key, a.mods), { from, key, mods: parts.map((m) => m.toLowerCase()) });
  }

  // Ouvre un menu natif avec `open` puis clique sur l'élément donné
  async menu(open, ...labels) {
    await this.app.evaluate(() => { global.__test.menu = null; });
    await open();
    await expect.poll(() => this.app.evaluate(() => !!global.__test.menu), { message: 'menu natif' }).toBe(true);
    if (labels.length) await this.app.evaluate((_e, l) => global.__test.clickMenu(l), labels);
    return this.app.evaluate(() => global.__test.menu.items.map((i) => i.label).filter(Boolean));
  }
  appMenu(...labels) { return this.menu(() => this.ui.locator('#app-menu').click(), ...labels); }
  tabMenu(n, ...labels) { return this.menu(() => this.ui.locator('.tab').nth(n).click({ button: 'right' }), ...labels); }

  answer(value) { return this.app.evaluate((_e, v) => { global.__test.answers.push(v); }, value); }

  file(name) { return path.join(this.dir, 'Explora', name); }
  json(name) { return JSON.parse(fs.readFileSync(this.file(name), 'utf8')); }
  // Ferme la fenêtre comme avec la croix, et attend que l'app se termine
  async quit() {
    const exited = new Promise((resolve) => { this.app.process().once('exit', resolve); });
    await this.ui.evaluate(() => { setTimeout(() => window.close(), 0); }).catch(() => {});
    return exited;
  }
  close() { return this.app.close(); }
}

// Installe une extension comme le fait le Chrome Web Store : un dossier
// Extensions/<id>/<version> dont l'id découle de la clé du manifeste.
function installExtension(data, { manifest, files }) {
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = publicKey.export({ type: 'spki', format: 'der' });
  const id = [...crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('');
  const dir = path.join(data, 'Extensions', id, `${manifest.version}_0`);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries({ ...files, 'manifest.json': JSON.stringify({ ...manifest, key: key.toString('base64') }) })) {
    fs.writeFileSync(path.join(dir, name), content);
  }
}

const test = base.extend({
  web: [async ({}, use) => {
    const web = await startWeb();
    await use(web);
    web.close();
  }, { scope: 'worker' }],

  // explora({ settings, history, messengers, extension, filters, dir }) : `dir` relance l'app
  // sur le même profil (pour vérifier ce qui survit à un redémarrage)
  explora: async ({ web }, use) => {
    web.reset();
    const apps = [];
    const crashes = [];
    const dirs = new Set();
    await use(async ({ dir, settings, history, messengers = { items: [] }, extension, filters = FILTERS, env = {} } = {}) => {
      if (!dir) {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explora-e2e-'));
        const data = path.join(dir, 'Explora');
        fs.mkdirSync(data);
        const files = { 'settings.json': settings, 'history.json': history, 'messengers.json': messengers };
        for (const [name, value] of Object.entries(files)) if (value) fs.writeFileSync(path.join(data, name), JSON.stringify(value));
        if (extension) installExtension(data, extension);
      }
      dirs.add(dir);
      const app = await _electron.launch({
        cwd: ROOT,
        args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), '-r', path.join(__dirname, 'hook.js'), ROOT],
        env: { ...process.env, ...env, EXPLORA_TEST: JSON.stringify({ appData: dir, httpPort: web.httpPort, httpsPort: web.httpsPort, filters }) },
      });
      apps.push(app);
      app.process().stderr.on('data', (d) => { if (String(d).includes('ERREUR NON RATTRAPÉE')) crashes.push(String(d)); });
      return new Explora(app, dir).init();
    });
    for (const app of apps) await app.close().catch(() => {});
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    expect(crashes).toEqual([]);
  },
});

module.exports = { test, expect };
