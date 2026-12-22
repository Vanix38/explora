const { test, expect } = require('../support/explora');

const HOUR = 3600e3;
const seed = (...list) => ({ version: 1, entries: list.map(([title, ago], i) => ({ id: i + 1, url: `https://${title.toLowerCase()}.test/`, title, time: Date.now() - ago })) });

test('les pages visitées sont enregistrées avec leur titre', async ({ explora, web }) => {
  web.html('a.test/', 'Page A', '');
  let app = await explora();
  await app.goTo('https://a.test/');
  await app.goTo('https://b.test/');
  await app.go('http://127.0.0.1:1/'); // page en erreur : pas enregistrée
  await expect(app.ui.locator('.tab .title')).toHaveText(/^Erreur/);
  await app.close();
  app = await explora({ dir: app.dir });
  const page = await app.internal('history');
  await expect(page.locator('.entry .title')).toHaveText(['b.test/', 'Page A']);
  await expect(page.locator('.day h2').first()).toContainText("Aujourd'hui");
  await page.locator('.entry .link').last().click();
  await app.expectActive('https://a.test/');
});

test('recherche, ouverture en arrière-plan, suppressions', async ({ explora }) => {
  const app = await explora({ history: seed(['Un', 5 * HOUR], ['Deux', 4 * HOUR], ['Trois', 3 * HOUR], ['Quatre', 2 * HOUR]) });
  const page = await app.internal('history');
  const titles = page.locator('.entry .title');
  await page.fill('#filter', 'tro');
  await expect(titles).toHaveText(['Trois']);
  await page.locator('.entry .link').click({ modifiers: ['Control'] });
  await app.expectTabs(['explora://home/', 'explora://history/', 'https://trois.test/']);
  await app.expectActive('explora://history/');
  await page.press('#filter', 'Escape');
  await expect(titles.last()).toHaveText('Un');

  await page.locator('.entry', { hasText: 'Un' }).locator('.remove').click();
  await expect(titles.last()).toHaveText('Deux');
  await page.locator('.entry', { hasText: 'Quatre' }).locator('input').check();
  await page.locator('.entry', { hasText: 'Deux' }).locator('input').click({ modifiers: ['Shift'] });
  await expect(page.locator('#selection-count')).toHaveText('3 éléments sélectionnés');
  await page.click('#delete-selected');
  await expect(page.locator('#status')).toHaveText("3 pages retirées de l'historique.");
});

test('effacer une période puis tout', async ({ explora }) => {
  const app = await explora({ history: seed(['Vieux', 50 * HOUR], ['Hier', 20 * HOUR], ['Recent', 0.5 * HOUR]) });
  const page = await app.internal('history');
  const titles = page.locator('.entry .title');
  const clear = async (range) => {
    await page.click('#clear-open');
    await page.selectOption('#clear-range', range);
    await page.click('#clear-yes');
  };
  await expect(titles).toHaveCount(3);
  await clear('hour');
  await expect(titles).toHaveText(['Hier', 'Vieux']);
  await clear('day');
  await expect(titles).toHaveText(['Vieux']);
  await clear('all');
  await expect(page.locator('.empty')).toHaveText("L'historique est vide.");
});
