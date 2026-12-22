const { test, expect } = require('../support/explora');
const fs = require('fs');
const path = require('path');

const link = (id, title) => ({ id, type: 'link', title, url: `https://${id}.test/` });

test('étoile et Ctrl+D : ajouter puis retirer la page', async ({ explora }) => {
  const app = await explora();
  const star = app.ui.locator('#star');
  await expect(star).toBeDisabled(); // pas sur la page d'accueil
  await app.goTo('https://a.test/');
  await star.click();
  await expect(star).toHaveText('★');
  await expect(app.ui.locator('.bm .label')).toHaveText(['a.test/']);
  await app.press('Control+D', 'a.test');
  await expect(star).toHaveText('☆');
  await expect(app.ui.locator('#bookmarks-items .bm')).toHaveCount(0);
});

test('barre de favoris : ouvrir, dossier, clic droit, masquer', async ({ explora }) => {
  const app = await explora({ settings: { bookmarks: [link('a', 'A'), { id: 'f', type: 'folder', title: 'Dossier', children: [link('b', 'B'), link('c', 'C')] }] } });
  const bar = app.ui.locator('#bookmarks-bar');
  const item = (name) => bar.locator('.bm', { hasText: name });
  await item('A').click();
  await app.expectActive('https://a.test/');
  await item('A').click({ button: 'middle' });
  await app.expectTabs(['https://a.test/', 'https://a.test/']);
  await app.menu(() => item('Dossier').click(), 'B');
  await app.expectActive('https://b.test/');
  await app.menu(() => item('Dossier').click(), 'Tout ouvrir (2)');
  await app.expectTabs(['https://b.test/', 'https://a.test/', 'https://b.test/', 'https://c.test/']);
  await app.expectActive('https://b.test/');
  await app.menu(() => item('A').click({ button: 'right' }), 'Supprimer');
  await expect(bar.locator('#bookmarks-items .bm')).toHaveCount(1);
  await app.press('Control+Shift+B');
  await expect(bar).toBeHidden();
  await app.press('Control+Shift+B');
  await expect(bar).toBeVisible();
});

test('les favoris qui ne tiennent pas passent dans le menu »', async ({ explora }) => {
  const app = await explora({ settings: { bookmarks: Array.from({ length: 40 }, (_, i) => link(`s${i}`, `Favori numéro ${i}`)) } });
  const more = app.ui.locator('#bookmarks-more');
  await expect(more).toBeVisible();
  await app.menu(() => more.click(), 'Favori numéro 39');
  await app.expectActive('https://s39.test/');
});

test('gestionnaire : ajouter, dossier, modifier, déplacer, chercher, supprimer', async ({ explora }) => {
  const app = await explora();
  const page = await app.internal('bookmarks');
  const nodes = page.locator('.node');
  await page.fill('#folder-title', 'Travail');
  await page.click('#add-folder button');
  await expect(nodes).toHaveCount(1);
  for (const id of ['a', 'b']) {
    await page.fill('#new-title', id.toUpperCase());
    await page.fill('#new-url', `https://${id}.test/`);
    await page.click('#add-link button');
    await expect(page.locator('#new-url')).toHaveValue('');
  }
  await expect(nodes).toHaveCount(3);
  const tree = () => app.json('settings.json').bookmarks.map((n) => [n.title, ...(n.children || []).map((c) => c.title)]);

  await nodes.nth(2).getByTitle('Monter').click();
  await expect.poll(tree).toEqual([['Travail'], ['B'], ['A']]);
  await nodes.nth(1).getByTitle('Déplacer vers').selectOption({ label: await page.locator('#new-parent option').nth(1).textContent() });
  await expect.poll(tree).toEqual([['Travail', 'B'], ['A']]);

  const title = nodes.nth(2).locator('.title');
  await title.fill('Alpha');
  await title.press('Tab');
  await expect.poll(tree).toEqual([['Travail', 'B'], ['Alpha']]);
  const url = nodes.nth(2).locator('.url');
  await url.fill('javascript:alert(1)');
  await url.press('Tab');
  await expect(page.locator('#tree-status')).toHaveClass(/error/);

  await page.fill('#filter', 'alp');
  await expect(nodes).toHaveCount(1);
  await page.fill('#filter', '');
  const del = nodes.first().locator('.tools .danger');
  await del.click(); // dossier non vide : à confirmer
  await expect(page.locator('#tree-status')).toContainText('1 favori');
  await del.click();
  await expect.poll(tree).toEqual([['Alpha']]);
});

test('import depuis un autre navigateur', async ({ explora }, info) => {
  const local = info.outputPath('local');
  const dir = path.join(local, 'Microsoft', 'Edge', 'User Data', 'Default');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { children: [{ type: 'url', name: 'A', url: 'https://a.test/' }] } } }));
  const app = await explora({ env: { LOCALAPPDATA: local } });
  const page = await app.internal('bookmarks');
  await page.getByRole('button', { name: 'Importer depuis Microsoft Edge' }).click();
  await expect(page.locator('#import-status')).toHaveText('1 favori(s) importé(s) depuis Microsoft Edge.');
  await expect(app.ui.locator('.bm .label')).toHaveText(['Importés de Microsoft Edge']);
});
