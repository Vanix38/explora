const { test, expect } = require('../support/explora');

test('les pages internes s’ouvrent depuis le menu ☰ et les raccourcis', async ({ explora }) => {
  const app = await explora();
  const open = async (name, action) => {
    await action();
    await app.expectActive(`explora://${name}/`);
    await app.press('Control+W');
    await app.expectTabs(['explora://home/']);
  };
  await open('settings', () => app.appMenu('Paramètres'));
  await open('settings', () => app.press('Control+,'));
  await open('history', () => app.appMenu('Historique'));
  await open('history', () => app.press('Control+H'));
  await open('bookmarks', () => app.appMenu('Favoris'));
  await open('bookmarks', () => app.press('Control+Shift+O'));
  await open('mail', () => app.appMenu('Courrier'));
  await open('mail', () => app.press('Control+Shift+E'));
  await open('extensions', () => app.appMenu('Extensions'));
  await open('extensions', () => app.ui.locator('#extensions').click());
  await app.appMenu('Nouvel onglet');
  await app.expectTabs(['explora://home/', 'explora://home/']);
});

test('moteurs : ajouter, réordonner, par défaut, supprimer, réinitialiser', async ({ explora }) => {
  const app = await explora();
  const page = await app.internal('settings');
  const rows = page.locator('.engine-row');
  const names = () => app.ui.locator('.engine .name').allTextContents();
  await expect(rows).toHaveCount(10);

  await page.click('#engine-add');
  await rows.last().locator('.name').fill('Ecosia');
  await page.click('#engine-save');
  await expect(page.locator('#engine-status')).toHaveClass(/error/); // pas d'adresse
  await rows.last().locator('.url').fill('https://www.ecosia.test/search?q=%s');
  await rows.last().locator('.url').press('Tab');
  await rows.last().locator('input[type=radio]').check();
  await rows.last().getByTitle('Monter').click();
  await rows.first().getByTitle('Supprimer').click();
  await page.click('#engine-save');
  await expect(page.locator('#engine-status')).toHaveText('Liste enregistrée.');
  await expect.poll(names).toEqual(['DuckDuckGo', 'Bing', 'YouTube', 'Wikipédia', 'Claude', 'ChatGPT', 'Perplexity', 'Le Chat', 'Ecosia', 'Gemini']);
  await expect(app.ui.locator('.engine.active')).toContainText('Ecosia');
  await app.go('forêt');
  await app.expectActive('https://www.ecosia.test/search?q=for%C3%AAt');

  const again = await app.internal('settings');
  await again.click('#engine-reset');
  await again.click('#engine-reset');
  await expect.poll(names).toContain('Google');
  expect(await names()).not.toContain('Ecosia');
});

test('annuler les modifications de la liste des moteurs', async ({ explora }) => {
  const app = await explora();
  const page = await app.internal('settings');
  await page.locator('.engine-row').first().getByTitle('Supprimer').click();
  await expect(page.locator('.engine-row')).toHaveCount(9);
  await page.click('#engine-cancel');
  await expect(page.locator('.engine-row')).toHaveCount(10);
});

test('page d’accueil personnalisée', async ({ explora }) => {
  const app = await explora();
  const page = await app.internal('settings');
  await page.fill('#home-url', 'pas une adresse');
  await page.click('#home-save');
  await expect(page.locator('#home-status')).toHaveClass(/error/);
  await page.fill('#home-url', 'https://monsite.test/');
  await page.click('#home-save');
  await expect(page.locator('#home-status')).toHaveClass(/ok/);
  await app.press('Control+T');
  await app.expectActive('https://monsite.test/');
});

test('raccourcis de la page d’accueil', async ({ explora }) => {
  const app = await explora();
  const page = await app.internal('settings');
  await page.locator('.fav-row').first().getByTitle('Supprimer').click();
  await page.click('#fav-add');
  await page.locator('.fav-row').last().locator('input').first().fill('Mon site');
  await page.locator('.fav-row').last().locator('input').last().fill('https://monsite.test/');
  await page.click('#fav-save');
  await expect(page.locator('#fav-status')).toHaveClass(/ok/);
  const home = await app.page('explora://home/');
  await expect(home.locator('.fav .name')).toHaveText(['GitHub', 'Gmail', 'Wikipédia', 'Mon site']);
});

test('thème clair / sombre, transmis aux sites', async ({ explora }) => {
  const app = await explora();
  const site = await app.goTo('https://a.test/');
  const page = await app.internal('settings');
  const dark = (p) => p.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  for (const [theme, expected] of [['dark', true], ['light', false]]) {
    await page.locator(`input[name=theme][value=${theme}]`).check({ force: true });
    await expect.poll(() => app.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe(theme);
    // Playwright impose sa propre préférence aux pages : on la retire
    for (const p of [site, app.ui]) {
      await p.emulateMedia({ colorScheme: null });
      await expect.poll(() => dark(p)).toBe(expected);
    }
  }
});

test('ne pas rouvrir les onglets du dernier lancement', async ({ explora }) => {
  let app = await explora();
  await app.goTo('https://a.test/');
  const page = await app.internal('settings');
  await page.locator('#restore-tabs').uncheck();
  await expect.poll(() => app.json('settings.json').restoreTabs).toBe(false);
  await app.close();
  app = await explora({ dir: app.dir });
  await app.expectTabs(['explora://home/']);
});

test('les connexions sont conservées, puis effacées à la demande', async ({ explora }) => {
  const cookie = (p) => p.evaluate(() => document.cookie);
  let app = await explora();
  let site = await app.goTo('https://a.test/');
  await site.evaluate(() => { document.cookie = 'compte=vanix; max-age=3600'; localStorage.x = '1'; });
  await app.close();
  app = await explora({ dir: app.dir });
  site = await app.page('a.test');
  expect(await cookie(site)).toBe('compte=vanix');

  const page = await app.internal('settings');
  await page.click('#clear-data');
  await page.click('#clear-no');
  expect(await cookie(site)).toBe('compte=vanix');
  await page.click('#clear-data');
  await page.click('#clear-yes');
  await expect(page.locator('#clear-status')).toHaveClass(/ok/);
  expect(await cookie(site)).toBe('');
  expect(await site.evaluate(() => localStorage.length)).toBe(0);
});
