const { test, expect } = require('../support/explora');

// Ouvre une fenêtre privée ; renvoie son interface
async function openPrivate(app, action = () => app.press('Control+Shift+N')) {
  await action();
  const ui = await app.page('index.html?private=1');
  await expect(ui.locator('.engine.active')).toHaveCount(1);
  await expect(ui.locator('.tab')).toHaveCount(1);
  return ui;
}
const go = async (ui, text) => {
  await ui.locator('#address').click();
  await ui.keyboard.type(text);
  await ui.keyboard.press('Enter');
};
const urls = (ui) => ui.evaluate(async () => (await window.nav.getState()).tabs.map((t) => t.url));

test('la fenêtre privée est reconnaissable et sans extensions ni barre latérale', async ({ explora }) => {
  const app = await explora();
  const ui = await openPrivate(app, () => app.appMenu('Nouvelle fenêtre privée'));
  await expect(ui.locator('#private-badge')).toBeVisible();
  await expect(ui.locator('#extensions')).toBeHidden();
  await expect(ui.locator('#extension-actions')).toHaveCount(0);
  expect(await ui.title()).toContain('navigation privée');
  const labels = await app.menu(() => ui.locator('#app-menu').click());
  expect(labels).not.toContain('Barre latérale');
});

test('rien ne sort de la fenêtre privée : cookies, historique, onglets', async ({ explora }) => {
  let app = await explora({ history: { version: 1, entries: [{ id: 1, url: 'https://souvenir.test/', title: 'Souvenir', time: Date.now() - 1000 }] } });
  const normal = await app.goTo('https://a.test/');
  await normal.evaluate(() => { document.cookie = 'compte=normal; max-age=3600'; });

  const ui = await openPrivate(app);
  await go(ui, 'https://a.test/prive');
  const page = await app.page('a.test/prive');
  expect(await page.evaluate(() => document.cookie)).toBe('');
  await page.evaluate(() => { document.cookie = 'compte=prive; max-age=3600'; });
  expect(await normal.evaluate(() => document.cookie)).toBe('compte=normal');
  // l'historique normal n'est pas proposé pendant la frappe
  expect(await ui.evaluate(() => window.nav.suggestLocal('souvenir'))).toEqual({ entries: [], inline: null });

  await ui.close();
  await app.close();
  expect(JSON.stringify(app.json('history.json'))).not.toContain('prive');
  expect(JSON.stringify(app.json('settings.json'))).not.toContain('a.test/prive');
  app = await explora({ dir: app.dir });
  await app.expectTabs(['https://a.test/']);
  const again = await openPrivate(app);
  await go(again, 'https://a.test/prive');
  expect(await (await app.page('a.test/prive')).evaluate(() => document.cookie)).toBe('');
});

test('les nouveaux onglets privés ouvrent la page d’accueil Explora', async ({ explora }) => {
  const app = await explora({ settings: { homepage: { mode: 'url', url: 'https://monsite.test/' } } });
  await app.expectTabs(['https://monsite.test/']);
  const ui = await openPrivate(app);
  expect(await urls(ui)).toEqual(['explora://home/']);
  await expect((await app.page('explora://home/')).locator('#private-note')).toBeVisible();
});

test('pas de courrier en privé, et Ctrl+N rouvre la fenêtre normale', async ({ explora }) => {
  const app = await explora();
  const ui = await openPrivate(app);
  await ui.evaluate(() => window.nav.newTab('explora://mail/'));
  await expect((await app.page('explora://mail/')).locator('#folders')).toContainText('navigation privée');
  await app.ui.close();
  await expect.poll(() => app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await app.press('Control+N', 'index.html?private=1');
  await expect.poll(() => app.app.windows().filter((w) => w.url().endsWith('renderer/index.html')).length).toBe(1);
});

test('fermer la fenêtre privée arrête vraiment ses pages', async ({ explora }) => {
  const app = await explora();
  const ui = await openPrivate(app);
  await go(ui, 'https://secret.test/');
  await app.page('secret.test');
  await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('private=1')).close());
  await expect.poll(() => app.app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()).filter((u) => /secret|private/.test(u)))).toEqual([]);
  await app.goTo('https://a.test/'); // la fenêtre normale marche toujours
});
