// Barre d'adresse, sélecteur moteurs / IA, autocomplétion, page d'accueil
const { test, expect } = require('../support/explora');

const suggest = (app) => app.page('renderer/suggest.html');
const visit = (url, title, minutes) => ({ url, title, time: Date.now() - minutes * 60e3 });
const withHistory = (...entries) => ({ version: 1, entries: entries.map((e, i) => ({ id: i + 1, ...e })) });

test('texte → recherche, adresse → site', async ({ explora }) => {
  const app = await explora();
  await app.go('météo paris');
  await app.expectActive('https://www.google.com/search?q=m%C3%A9t%C3%A9o%20paris');
  await app.go('exemple.test');
  await app.expectActive('https://exemple.test/');
});

test('choisir un moteur au clic ou avec Ctrl+chiffre, retenu au lancement suivant', async ({ explora }) => {
  let app = await explora();
  const active = app.ui.locator('.engine.active');
  await expect(app.ui.locator('.engine')).toHaveCount(10);
  await app.ui.locator('.engine', { hasText: 'DuckDuckGo' }).click();
  await expect(active).toContainText('DuckDuckGo');
  await expect(app.ui.locator('#address')).toHaveAttribute('placeholder', /Rechercher sur DuckDuckGo/);
  await app.go('chat');
  await app.expectActive('https://duckduckgo.com/?q=chat');
  await app.press('Control+6');
  await expect(active).toContainText('Claude');
  await app.go('bonjour');
  await app.expectActive('https://claude.ai/new?q=bonjour');
  await app.press('Control+7', 'claude.ai'); // clavier dans la page
  await expect(active).toContainText('ChatGPT');
  await app.close();
  app = await explora({ dir: app.dir });
  await expect(app.ui.locator('.engine.active')).toContainText('ChatGPT');
});

test('choisir un moteur pendant la frappe pose la question tout de suite', async ({ explora }) => {
  const app = await explora();
  await app.type('chat noir');
  await app.ui.locator('.engine', { hasText: 'Bing' }).click();
  await app.expectActive('https://www.bing.com/search?q=chat%20noir');
});

test('renvoyer la question vers une autre IA dans un nouvel onglet', async ({ explora }) => {
  const app = await explora();
  const google = 'https://www.google.com/search?q=chat';
  await app.go('chat');
  await app.expectActive(google);
  await app.ui.locator('.engine', { hasText: 'Perplexity' }).click({ modifiers: ['Shift'] });
  await app.expectTabs([google, 'https://www.perplexity.ai/search?q=chat']);
  await expect(app.ui.locator('.engine.active')).toContainText('Google');
  await app.ui.locator('.tab').first().click();
  await app.press('Control+Shift+2');
  await app.expectTabs([google, 'https://www.perplexity.ai/search?q=chat', 'https://duckduckgo.com/?q=chat']);
  // recherche tapée directement dans la page Google : reconnue aussi
  await app.goTo('https://www.google.com/search?q=chien');
  await app.press('Control+Shift+2');
  await app.expectActive('https://duckduckgo.com/?q=chien');
});

test('Gemini : la question est écrite dans la page, sans être envoyée', async ({ explora, web }) => {
  web.html('gemini.google.com/app', 'Gemini', '<rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea>');
  const app = await explora({ settings: { activeEngine: 'gemini' } });
  await app.go('raconte une "histoire"');
  const page = await app.page('gemini.google.com/app');
  await expect(page.locator('.ql-editor')).toHaveText('raconte une "histoire"');
  expect(await app.active()).toMatchObject({ url: 'https://gemini.google.com/app' });
});

test('autocomplétion : adresse déjà visitée complétée dans la barre', async ({ explora }) => {
  const app = await explora({ history: withHistory(visit('https://www.youtube.com/', 'YouTube', 60)) });
  await app.type('yo');
  await expect(app.ui.locator('#address')).toHaveValue('youtube.com');
  await app.ui.keyboard.press('Enter');
  await app.expectActive('https://youtube.com/');
});

test('autocomplétion : liste, flèches, Échap, Alt+Entrée', async ({ explora, web }) => {
  web.suggestions = ['chat noir', 'chat roux'];
  const app = await explora({ history: withHistory(visit('https://animaux.test/felins', 'Le chat domestique', 60)) });
  const address = app.ui.locator('#address');
  const rows = (await suggest(app)).locator('.row');
  await app.type('chat');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('Rechercher sur Google');
  await expect(rows.nth(1)).toContainText('Le chat domestique');
  await expect(rows.nth(2)).toHaveText('chat noir');
  await app.ui.keyboard.press('ArrowDown');
  await expect(address).toHaveValue('https://animaux.test/felins');
  await app.ui.keyboard.press('ArrowDown');
  await expect(address).toHaveValue('chat noir');
  await expect(rows.nth(2)).toHaveClass(/selected/);
  await app.ui.keyboard.press('Escape');
  await expect(address).toHaveValue('chat');
  await app.ui.keyboard.press('ArrowUp');
  await expect(address).toHaveValue('chat roux');
  await app.ui.keyboard.press('Alt+Enter');
  await app.expectTabs(['explora://home/', 'https://www.google.com/search?q=chat%20roux']);
});

test('autocomplétion : clic et Ctrl+clic sur une ligne', async ({ explora, web }) => {
  web.suggestions = ['chat noir'];
  const app = await explora();
  const rows = (await suggest(app)).locator('.row');
  await app.type('chat');
  await expect(rows).toHaveCount(2);
  await rows.nth(1).dispatchEvent('mousedown', { button: 0, ctrlKey: true });
  await app.expectTabs(['explora://home/', 'https://www.google.com/search?q=chat%20noir']);
  await expect.poll(async () => (await app.state()).tabs[1].loading).toBe(false); // enregistrée une fois chargée
  await app.type('chat');
  await expect(rows).toHaveCount(3); // la recherche précédente est dans l'historique
  await rows.nth(0).dispatchEvent('mousedown', { button: 0 });
  await app.expectTabs(['explora://home/', 'https://www.google.com/search?q=chat']);
});

test('suggestions en ligne : envoyées sans cookies, et désactivables', async ({ explora, web }) => {
  web.suggestions = ['chat noir'];
  const asked = () => web.requests.filter((r) => r.path === '/complete/search');
  const app = await explora({ settings: { searchSuggestions: false } });
  await app.type('chat');
  await expect((await suggest(app)).locator('.row')).toHaveCount(1);
  await app.ui.waitForTimeout(500);
  expect(asked()).toHaveLength(0);
  await (await app.internal('settings')).locator('#search-suggestions').check();
  await app.type('chien');
  await expect.poll(() => asked().length).toBeGreaterThan(0);
  expect(asked()[0].headers.cookie).toBeUndefined();
});

test('page d’accueil : recherche, moteurs, raccourcis', async ({ explora }) => {
  const app = await explora({ settings: { favorites: [{ name: 'Mon site', url: 'https://monsite.test/' }] } });
  let home = await app.page('explora://home/');
  await home.locator('.pill', { hasText: 'Wikipédia' }).click();
  await expect(app.ui.locator('.engine.active')).toContainText('Wikipédia');
  await home.fill('#q', 'chat');
  await home.locator('.pill', { hasText: 'Bing' }).click({ modifiers: ['Shift'] });
  await app.expectTabs(['explora://home/', 'https://www.bing.com/search?q=chat']);
  await app.ui.locator('.tab').first().click();
  await home.press('#q', 'Enter');
  await app.expectActive('https://fr.wikipedia.org/w/index.php?search=chat');
  await app.press('Control+T');
  home = await app.page('explora://home/');
  await home.locator('.fav', { hasText: 'Mon site' }).click();
  await app.expectActive('https://monsite.test/');
});
