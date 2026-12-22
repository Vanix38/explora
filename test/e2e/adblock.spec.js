const { test, expect } = require('../support/explora');

const SHOP = 'https://magasin.test/';
const setup = (web) => web.html('magasin.test/', 'Magasin', '<div class="banniere-pub">PUB</div><script src="https://pub.test/a.js"></script><img src="https://cdn.pub.test/b.png"><p>Produits</p>');
const adRequests = (web) => web.requests.filter((r) => r.host.endsWith('pub.test')).length;
const count = (app) => app.ui.locator('#adblock-count');
const ready = (app) => expect.poll(() => app.ui.evaluate(async () => (await window.nav.getAdblock()).ready)).toBe(true);
const shield = (app, ...labels) => app.menu(() => app.ui.locator('#adblock').click(), ...labels);

test('bloque les requêtes, masque les bannières et compte', async ({ explora, web }) => {
  setup(web);
  const app = await explora();
  await ready(app);
  const page = await app.goTo(SHOP);
  await expect(count(app)).toHaveText('2');
  await expect(page.locator('.banniere-pub')).toBeHidden();
  await expect(page.locator('p')).toBeVisible();
  expect(adRequests(web)).toBe(0);
});

test('autoriser un site, le bloquer à nouveau, tout désactiver', async ({ explora, web }) => {
  setup(web);
  const app = await explora();
  await ready(app);
  const page = await app.goTo(SHOP);
  await expect(count(app)).toHaveText('2');
  await shield(app, 'Autoriser les pubs sur magasin.test');
  await expect.poll(() => adRequests(web)).toBe(2);
  await expect(page.locator('.banniere-pub')).toBeVisible();
  await expect(count(app)).toBeHidden();
  await shield(app, 'Bloquer à nouveau');
  await expect(count(app)).toHaveText('2');
  await shield(app, 'Désactiver le bloqueur partout');
  await expect.poll(() => adRequests(web)).toBe(4);
  await expect(app.ui.locator('#adblock')).toHaveClass(/off/);
});

test('réglages : sites autorisés et mise à jour des listes', async ({ explora, web }) => {
  web.html('autre.test/', 'Autre', '<script src="https://nouvelle-pub.test/a.js"></script>');
  const app = await explora();
  await ready(app);
  const page = await app.internal('settings');
  await page.fill('#adblock-host', 'pas un site !');
  await page.click('#adblock-allow-form button');
  await expect(page.locator('#adblock-status')).toHaveClass(/error/);
  await page.fill('#adblock-host', 'www.magasin.test');
  await page.click('#adblock-allow-form button');
  await expect(page.locator('.allow-row .host')).toHaveText(['magasin.test']);
  await page.locator('.allow-row button').click();
  await expect(page.locator('.allow-row')).toHaveCount(0);

  await app.app.evaluate(() => { global.__test.filters = '||nouvelle-pub.test^\n'; });
  await page.click('#adblock-update');
  await expect(page.locator('#adblock-status')).toHaveText('Listes à jour.');
  await app.goTo('https://autre.test/');
  await expect(count(app)).toHaveText('1');
});

test('bloque aussi en navigation privée', async ({ explora, web }) => {
  setup(web);
  const app = await explora();
  await ready(app);
  await app.press('Control+Shift+N');
  const ui = await app.page('index.html?private=1');
  await expect(ui.locator('.tab')).toHaveCount(1);
  await ui.evaluate((u) => window.nav.newTab(u), SHOP);
  await expect(ui.locator('#adblock-count')).toHaveText('2');
  expect(adRequests(web)).toBe(0);
});

test('hors ligne : les listes en cache sont utilisées, sinon l’app marche quand même', async ({ explora, web }) => {
  setup(web);
  let app = await explora();
  await ready(app);
  await app.close();
  app = await explora({ dir: app.dir, filters: null });
  await ready(app);
  const sans = await explora({ filters: null });
  await sans.goTo(SHOP);
  await expect.poll(() => adRequests(web)).toBe(2);
  await expect((await sans.internal('settings')).locator('#adblock-lists')).toContainText('impossible');
});
