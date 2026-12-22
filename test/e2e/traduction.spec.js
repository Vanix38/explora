const fs = require('fs');
const { test, expect } = require('../support/explora');
const { serveModels, HOST, REGISTRY } = require('../support/translation');

const EN = '<h1>The history of the cat</h1><p id="p">This is the story of a cat that was not <a id="lien" href="https://b.test/">in the house</a> with us.</p><pre>the code of the page</pre><p id="non" translate="no">The name of the brand</p>';
const FR = '<p id="p">Le chat est dans la maison et il ne sort pas avec les autres.</p>';
const DE = '<p id="p">Der Hund ist nicht in dem Haus und die Katze ist auch nicht da.</p>';

const button = (app) => app.ui.locator('#translate');
const translateMenu = (app, ...labels) => app.menu(() => button(app).click(), ...labels);
const text = (page, selector = '#p') => page.locator(selector);

// Sites et modèles servis, puis page `url` ouverte
async function start(explora, web, url = 'https://en.test/', options) {
  const app = await explora(options); // vide les routes de `web`
  const models = serveModels(web);
  web.html('en.test/', 'Anglais', EN);
  web.html('fr.test/', 'Français', FR);
  web.html('de.test/', 'Allemand', DE);
  const page = await app.goTo(url);
  return { app, page, models };
}

test('le bouton n’apparaît que sur une page dans une autre langue', async ({ explora, web }) => {
  const { app } = await start(explora, web);
  await expect(button(app)).toBeVisible();
  await expect(button(app)).toHaveAttribute('title', 'Traduire cette page (anglais) en français');
  await app.goTo('https://fr.test/');
  await expect(button(app)).toBeHidden();
  await app.goTo('https://de.test/');
  await expect(button(app)).toHaveAttribute('title', /\(allemand\)/);
  await app.internal('settings');
  await expect(button(app)).toBeHidden();
});

test('traduire une page puis revenir à l’original', async ({ explora, web }) => {
  const { app, page, models } = await start(explora, web);
  await page.evaluate(() => { document.querySelector('#lien').addEventListener('click', (e) => { e.preventDefault(); document.title = 'cliqué'; }); });
  const before = await page.locator('body').innerHTML();
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Traduire de l’anglais en français');
  await expect(button(app)).toHaveClass(/translated/);
  await expect(text(page)).toHaveText('enfr(This is the story of a cat that was not in the house with us.)');
  await expect(text(page, 'h1')).toHaveText('enfr(The history of the cat)');
  await expect(text(page, 'pre')).toHaveText('the code of the page');
  await expect(text(page, '#non')).toHaveText('The name of the brand');
  await expect(text(page, '#lien')).toHaveAttribute('href', 'https://b.test/');
  await page.click('#lien');
  await expect(page).toHaveTitle('cliqué'); // les liens restent vivants
  expect(models.downloaded()).toEqual(['enfr']);
  // le texte de la page ne quitte pas le PC
  expect(web.requests.filter((r) => /cat/.test(decodeURIComponent(r.search) + r.body))).toEqual([]);

  expect(await translateMenu(app, 'Afficher la page originale')).toContain('Page traduite de l’anglais en français');
  await expect(text(page, 'h1')).toHaveText('The history of the cat');
  expect(await page.locator('body').innerHTML()).toBe(before);
  await expect(button(app)).toHaveClass(/idle/);
});

test('traduire depuis le menu ☰ et le clic droit', async ({ explora, web }) => {
  const { app, page } = await start(explora, web);
  await expect(button(app)).toBeVisible();
  await app.appMenu('Traduire la page');
  await expect(text(page, 'h1')).toHaveText(/^enfr/);
  await app.menu(() => page.click('h1', { button: 'right' }), 'Afficher la page originale');
  await expect(text(page, 'h1')).toHaveText('The history of the cat');
});

test('le contenu ajouté ensuite par le site est traduit', async ({ explora, web }) => {
  const { app, page } = await start(explora, web);
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Traduire');
  await expect(button(app)).toHaveClass(/translated/);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<p id="plus">More of the story</p>');
    document.querySelector('h1').textContent = 'Another title';
  });
  await expect(text(page, '#plus')).toHaveText('enfr(More of the story)');
  await expect(text(page, 'h1')).toHaveText('enfr(Another title)');
});

test('changer de page abandonne la traduction', async ({ explora, web }) => {
  const { app, page } = await start(explora, web);
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Traduire');
  await expect(button(app)).toHaveClass(/translated/);
  await app.goTo('https://de.test/');
  await expect(button(app)).toHaveClass(/idle/);
  await expect(text(page)).toHaveText(/^Der Hund/);
});

test('entre deux langues, on passe par l’anglais ; changer de langue retraduit', async ({ explora, web }) => {
  const { app, page, models } = await start(explora, web, 'https://de.test/');
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Traduire de l’allemand en français');
  await expect(text(page)).toHaveText(/^enfr\(deen\(Der Hund/);
  expect(models.downloaded().sort()).toEqual(['deen', 'enfr']);
  await translateMenu(app, 'Traduire vers', 'Anglais');
  await expect(text(page)).toHaveText(/^deen\(Der Hund/);
  expect(app.json('settings.json').translation.target).toBe('en');
});

test('corriger la langue de la page', async ({ explora, web }) => {
  const { app, page } = await start(explora, web);
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Langue de la page', 'Allemand');
  await expect(text(page, 'h1')).toHaveText('enfr(deen(The history of the cat))');
});

test('toujours traduire une langue, même au lancement suivant', async ({ explora, web }) => {
  const { app, page } = await start(explora, web);
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Toujours traduire les pages en anglais');
  await expect(text(page, 'h1')).toHaveText(/^enfr/);
  await page.reload();
  await expect(text(page, 'h1')).toHaveText(/^enfr/);
  await app.close();

  const again = await explora({ dir: app.dir });
  serveModels(web);
  web.html('en.test/', 'Anglais', EN);
  const next = await again.openTab('https://en.test/');
  await expect(text(next, 'h1')).toHaveText(/^enfr/);
  const settings = await again.internal('settings');
  await settings.locator('#translation-always button').click();
  await expect(settings.locator('#translation-always')).toContainText('Aucune langue');
  expect(again.json('settings.json').translation.always).toEqual([]);
});

test('modèle corrompu : refusé, puis nouvel essai possible', async ({ explora, web }) => {
  const { app, page, models } = await start(explora, web);
  const good = web.routes[models.key('enfr')];
  const { size } = models.registry.enfr.model;
  web.routes[models.key('enfr')] = (_r, send) => send('application/octet-stream', Buffer.alloc(size, 'x'));
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Traduire');
  await expect(button(app)).toHaveClass(/error/);
  await expect(button(app)).toHaveAttribute('title', /corrompu/);
  await expect(text(page, 'h1')).toHaveText('The history of the cat');
  web.routes[models.key('enfr')] = good;
  await translateMenu(app, 'Traduire');
  await expect(text(page, 'h1')).toHaveText(/^enfr/);
});

test('liste des langues inaccessible, moteur en panne : erreur claire', async ({ explora, web }) => {
  const app = await explora();
  web.html('en.test/', 'Anglais', EN);
  web.routes[REGISTRY] = (_r, send) => send('text/plain', '', 503);
  const page = await app.goTo('https://en.test/');
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Traduire');
  await expect(button(app)).toHaveAttribute('title', /Vérifie la connexion Internet/);

  serveModels(web);
  await app.app.evaluate(() => { global.__test.engine.error = 'panne'; });
  await translateMenu(app, 'Traduire');
  await expect(button(app)).toHaveAttribute('title', 'Traduction impossible : panne');
  await expect(text(page, 'h1')).toHaveText('The history of the cat');
});

test('arrêter une traduction en cours', async ({ explora, web }) => {
  const { app, page } = await start(explora, web);
  await app.app.evaluate(() => { global.__test.engine.wait = new Promise((r) => { global.__test.release = r; }); });
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Traduire');
  await expect(button(app)).toHaveClass(/translating/);
  await translateMenu(app, 'Arrêter et afficher la page originale');
  await app.app.evaluate(() => { global.__test.release(); });
  await expect(button(app)).toHaveClass(/idle/);
  await page.waitForTimeout(500);
  await expect(text(page, 'h1')).toHaveText('The history of the cat');
});

// Texte de la bulle : elle est dans un « shadow DOM » fermé, lisible seulement
// par le protocole de débogage
async function bubble(page) {
  const cdp = await page.context().newCDPSession(page);
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  await cdp.detach();
  const find = (n) => (n.attributes?.includes('cn-translate-bubble') ? n
    : [...(n.children || []), ...(n.shadowRoots || [])].map(find).find(Boolean));
  const host = find(root);
  if (!host) return null;
  const strings = (n) => (n.nodeType === 3 ? [n.nodeValue] : [...(n.children || []), ...(n.shadowRoots || [])].flatMap(strings));
  return strings(host).join('|');
}
const select = (page, selector) => page.evaluate((s) => { getSelection().selectAllChildren(document.querySelector(s)); }, selector);

test('traduire le texte sélectionné dans une bulle', async ({ explora, web }) => {
  const { app, page } = await start(explora, web);
  await select(page, 'h1');
  await app.menu(() => page.click('h1', { button: 'right' }), 'Traduire « The history of the cat » en français');
  await expect.poll(() => bubble(page)).toContain('Anglais → français');
  await expect.poll(() => bubble(page)).toContain('enfr(The history of the cat)');
  await expect(text(page, 'h1')).toHaveText('The history of the cat'); // la page ne change pas
  await page.keyboard.press('Escape');
  await expect.poll(() => bubble(page)).toBeNull();

  // un texte déjà en français est traduit en anglais
  await app.goTo('https://fr.test/');
  await select(page, '#p');
  await app.menu(() => page.click('#p', { button: 'right' }), 'Traduire « Le chat');
  await expect.poll(() => bubble(page)).toContain('fren(Le chat est');
  await page.mouse.click(5, 400); // un clic ailleurs ferme la bulle
  await expect.poll(() => bubble(page)).toBeNull();
});

test('réglages : télécharger, compléter, supprimer une langue', async ({ explora, web }) => {
  const { app, models } = await start(explora, web);
  await expect(button(app)).toBeVisible();
  await translateMenu(app, 'Traduire');
  await expect(button(app)).toHaveClass(/translated/);
  const page = await app.internal('settings');
  const row = (name) => page.locator('.lang-row', { hasText: name });
  await expect(page.locator('.lang-row .lang-name')).toHaveText(['Allemand', /^Espagnol\s*expérimental$/, 'Français']);
  await expect(row('Français').locator('.lang-state')).toHaveText('Anglais → français installé');
  await row('Français').getByRole('button', { name: 'Compléter' }).click();
  await expect(row('Français').locator('.lang-state')).toContainText('Installée');
  await row('Allemand').getByRole('button', { name: 'Télécharger' }).click();
  await expect(page.locator('#translation-status')).toHaveText('Allemand installée.');
  expect(models.downloaded().sort()).toEqual(['deen', 'ende', 'enfr', 'fren']);
  await row('Allemand').getByRole('button', { name: 'Supprimer' }).click();
  await expect(row('Allemand').getByRole('button', { name: 'Télécharger' })).toBeVisible();
  expect(fs.readdirSync(app.file('translation/models')).sort()).toEqual(['enfr', 'fren']);

  await page.selectOption('#translation-target', 'de');
  await expect.poll(() => app.json('settings.json').translation.target).toBe('de');
});

test('la traduction marche en navigation privée', async ({ explora, web }) => {
  const { app } = await start(explora, web);
  await app.press('Control+Shift+N');
  const ui = await app.page('index.html?private=1');
  await expect(ui.locator('.tab')).toHaveCount(1);
  await ui.evaluate(() => window.nav.newTab('https://de.test/'));
  const page = await app.page('de.test');
  await expect(ui.locator('#translate')).toBeVisible();
  await app.menu(() => ui.locator('#translate').click(), 'Traduire');
  await expect(text(page)).toHaveText(/^enfr\(deen\(Der Hund/);
  expect(web.requests.filter((r) => r.host === HOST && r.headers.cookie)).toEqual([]);
});
