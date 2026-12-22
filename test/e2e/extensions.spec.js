const { test, expect } = require('../support/explora');

const extension = {
  manifest: {
    manifest_version: 3, name: 'Marqueur', version: '1.2.0', description: 'Marque les pages',
    options_page: 'options.html', permissions: ['contextMenus', 'tabs'], background: { service_worker: 'fond.js' },
    content_scripts: [{ matches: ['https://a.test/*'], js: ['page.js'] }],
  },
  files: {
    'page.js': "document.documentElement.dataset.marque = 'oui';",
    'options.html': '<title>Options du Marqueur</title><p>Options</p>',
    'fond.js': "chrome.contextMenus.create({ id: 'm', title: 'Marquer la page', contexts: ['all'] });",
  },
};
const mark = (page) => page.evaluate(() => document.documentElement.dataset.marque);

test('aucune extension : page vide et lien vers le Chrome Web Store', async ({ explora }) => {
  const app = await explora();
  const page = await app.internal('extensions');
  await expect(page.locator('#list')).toContainText('Aucune extension');
  await page.click('#web-store');
  await app.expectActive('https://chromewebstore.google.com/');
});

test('une extension installée agit sur ses pages, et seulement elles', async ({ explora }) => {
  const app = await explora({ extension });
  expect(await mark(await app.goTo('https://a.test/'))).toBe('oui');
  expect(await mark(await app.goTo('https://b.test/'))).toBeUndefined();
});

test('une extension ajoute ses actions au clic droit', async ({ explora }) => {
  // les fonctions Chrome ajoutées aux service workers exigent le bac à sable, coupé sous Linux
  test.skip(process.platform === 'linux', 'demande le bac à sable de Chromium');
  const app = await explora({ extension });
  const page = await app.goTo('https://a.test/');
  await expect.poll(() => app.menu(() => page.click('body', { button: 'right' }))).toContain('Marquer la page');
});

test('pas d’extension en navigation privée', async ({ explora }) => {
  const app = await explora({ extension });
  await app.press('Control+Shift+N');
  const ui = await app.page('index.html?private=1');
  await expect(ui.locator('.tab')).toHaveCount(1);
  await ui.evaluate(() => window.nav.newTab('https://a.test/'));
  expect(await mark(await app.page('a.test'))).toBeUndefined();
});

test('gérer : liste, options, suppression définitive', async ({ explora }) => {
  const app = await explora({ extension });
  const page = await app.internal('extensions');
  const row = page.locator('.ext');
  await expect(row).toHaveCount(1); // l'extension interne « Renvoyer » reste cachée
  await expect(row).toContainText('Marqueur');
  await expect(row).toContainText('v1.2.0');
  await row.getByRole('button', { name: 'Options' }).click();
  await expect(await app.page('options.html')).toHaveTitle('Options du Marqueur');
  await app.ui.locator('.tab').nth(1).click();
  await row.getByRole('button', { name: 'Supprimer' }).click();
  await row.getByRole('button', { name: 'Confirmer ?' }).click();
  await expect(page.locator('#status')).toHaveText('« Marqueur » supprimée.');
  await expect(row).toHaveCount(0);
  expect(await mark(await app.openTab('https://a.test/'))).toBeUndefined();
  await app.close();
  const again = await explora({ dir: app.dir });
  await expect((await again.internal('extensions')).locator('#list')).toContainText('Aucune extension');
});
