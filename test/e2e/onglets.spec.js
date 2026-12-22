const { test, expect } = require('../support/explora');

const A = 'https://a.test/';
const B = 'https://b.test/';
const C = 'https://c.test/';

test('ouvrir, changer et fermer des onglets', async ({ explora }) => {
  const app = await explora();
  await app.expectTabs(['explora://home/']);
  await app.goTo(A);
  await app.ui.locator('#new-tab').click();
  await app.expectActive('explora://home/');
  await app.goTo(B);
  await expect(app.ui.locator('.tab .title')).toHaveText(['a.test/', 'b.test/']);

  await app.ui.locator('.tab').first().click();
  await app.expectActive(A);
  await expect(app.ui.locator('#address')).toHaveValue(A);

  await app.ui.locator('.tab').nth(1).locator('.close').click();
  await app.expectTabs([A]);
  await app.openTab(C);
  await app.ui.locator('.tab').nth(1).click({ button: 'middle' });
  await app.expectTabs([A]);
  await app.ui.locator('.tab .close').click();
  await app.expectTabs(['explora://home/']); // il reste toujours un onglet
});

test('précédent, suivant, recharger', async ({ explora, web }) => {
  const app = await explora();
  await app.goTo(A);
  await app.goTo(B);
  await expect(app.ui.locator('#forward')).toBeDisabled();
  await app.ui.locator('#back').click();
  await app.expectActive(A);
  await app.ui.locator('#forward').click();
  await app.expectActive(B);
  await app.press('Alt+Left');
  await app.expectActive(A);
  await app.press('Alt+Right');
  await app.expectActive(B);
  const count = () => web.requests.filter((r) => r.host === 'b.test' && r.path === '/').length;
  let before = count();
  await app.ui.locator('#reload').click();
  await expect.poll(count).toBe(before + 1);
  before = count();
  await app.press('F5');
  await expect.poll(count).toBe(before + 1);
});

test('recharger plusieurs fois de suite ne fait pas planter l’app', async ({ explora, web }) => {
  const app = await explora();
  await app.goTo(A);
  const count = () => web.requests.filter((r) => r.host === 'a.test' && r.path === '/').length;
  for (let i = 0; i < 40; i++) {
    const before = count();
    await app.ui.locator('#reload').click();
    await expect.poll(count, { intervals: [1] }).toBeGreaterThan(before);
    await app.press('F5'); // pendant que la page s'affiche
    await expect(app.ui.locator('#reload')).toHaveText('↻');
  }
  await app.expectActive(A);
});

test('arrêter une page qui ne finit pas de charger', async ({ explora, web }) => {
  web.routes['lent.test/'] = () => {}; // ne répond jamais
  const app = await explora();
  await app.go('https://lent.test/');
  await expect(app.ui.locator('#reload')).toHaveText('✕');
  await app.ui.locator('#reload').click();
  await expect(app.ui.locator('#reload')).toHaveText('↻');
});

test('une page introuvable affiche une erreur', async ({ explora }) => {
  const app = await explora();
  await app.go('http://127.0.0.1:1/');
  await expect(app.ui.locator('.tab .title')).toHaveText(/^Erreur : ERR_/);
});

test('clic droit sur un onglet : dupliquer, fermer les autres, à droite, à gauche', async ({ explora }) => {
  const app = await explora();
  await app.goTo(A);
  await app.openTab(B);
  await app.openTab(C);
  await app.tabMenu(0, 'Dupliquer');
  await app.expectTabs([A, B, C, A]);
  await app.tabMenu(2, 'Fermer les onglets à droite');
  await app.expectTabs([A, B, C]);
  await app.tabMenu(1, 'Fermer les onglets à gauche');
  await app.expectTabs([B, C]);
  await app.tabMenu(1, 'Fermer les autres onglets');
  await app.expectTabs([C]);
});

test('les liens « nouvel onglet » et window.open ouvrent un onglet', async ({ explora, web }) => {
  web.html('a.test/', 'liens', '<a href="https://b.test/" target="_blank">lien</a><button onclick="window.open(\'https://c.test/\')">ouvrir</button>');
  const app = await explora();
  const page = await app.goTo(A);
  await page.click('a');
  await app.expectTabs([A, B]);
  await app.ui.locator('.tab').first().click();
  await page.click('button');
  await app.expectTabs([A, B, C]);
  await app.expectActive(C);
});

test('clic droit dans une page : lien et sélection', async ({ explora, web }) => {
  web.html('a.test/', 'liens', '<a href="https://b.test/">lien</a><p>texte</p>');
  const app = await explora();
  const page = await app.goTo(A);
  await app.menu(() => page.click('a', { button: 'right' }), 'Ouvrir le lien dans un nouvel onglet');
  await app.expectTabs([A, B]);
  await app.expectActive(A); // ouvert en arrière-plan
  await app.menu(() => page.click('a', { button: 'right' }), 'Copier l\'adresse du lien');
  expect(await app.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(B);
  expect(await app.menu(() => page.click('p', { button: 'right', position: { x: 300, y: 5 } }))).toEqual(expect.arrayContaining(['Précédent', 'Suivant', 'Recharger', "Inspecter l'élément"]));
});

test('raccourcis des onglets', async ({ explora }) => {
  const app = await explora();
  await app.goTo(A);
  await app.press('Control+T', 'a.test'); // aussi quand le clavier est dans la page
  await app.expectTabs([A, 'explora://home/']);
  await app.goTo(B);
  await app.press('Control+Tab');
  await app.expectActive(A);
  await app.press('Control+Shift+Tab');
  await app.expectActive(B);
  await app.press('Control+W');
  await app.expectTabs([A]);
  await app.press('Control+L', 'a.test');
  await expect(app.ui.locator('#address')).toBeFocused();
});

test('groupes : créer, nommer, colorer, replier, dissocier, fermer', async ({ explora }) => {
  const app = await explora();
  await app.goTo(A);
  await app.openTab(B);
  await app.openTab(C);
  const label = app.ui.locator('.tab-group');
  const groupMenu = (...l) => app.menu(() => label.click({ button: 'right' }), ...l);

  await app.tabMenu(0, "Ajouter l'onglet à un nouveau groupe");
  await app.ui.locator('.group-name').fill('Travail');
  await app.ui.locator('.group-name').press('Enter');
  await expect(label.locator('.label')).toHaveText('Travail');
  await app.tabMenu(1, "Ajouter l'onglet au groupe", 'Travail');
  await expect(app.ui.locator('.tab.grouped')).toHaveCount(2);

  await groupMenu('Couleur', 'Rouge');
  await expect(label).toHaveClass(/group-red/);
  await groupMenu('Renommer');
  await app.ui.locator('.group-name').fill('Perso');
  await app.ui.locator('.group-name').press('Enter');
  await expect(label.locator('.label')).toHaveText('Perso');

  await label.click();
  await expect(app.ui.locator('.tab.collapsed')).toHaveCount(2);
  await expect(label.locator('.count')).toHaveText('2');
  await label.click();
  await expect(app.ui.locator('.tab.collapsed')).toHaveCount(0);

  await groupMenu('Nouvel onglet dans le groupe');
  await expect(app.ui.locator('.tab.grouped')).toHaveCount(3);
  await app.tabMenu(2, 'Retirer du groupe');
  await expect(app.ui.locator('.tab.grouped')).toHaveCount(2);
  await groupMenu('Dissocier');
  await expect(label).toHaveCount(0);
  await expect(app.ui.locator('.tab')).toHaveCount(4);

  await app.tabMenu(0, "Ajouter l'onglet à un nouveau groupe");
  await app.ui.locator('.group-name').press('Escape');
  await groupMenu('Fermer le groupe');
  await expect(app.ui.locator('.tab')).toHaveCount(3);
});

test('écran partagé : ouvrir, activer un panneau, redimensionner, fermer', async ({ explora }) => {
  const app = await explora();
  const page = await app.goTo(A);
  await app.ui.locator('#split').click();
  await app.go(B);
  await app.expectActive(B);
  await app.expectTabs([A, B]);
  await expect(app.ui.locator('.split-divider')).toHaveCount(1);
  const layout = () => app.ui.evaluate(() => window.nav.getSplitLayout());
  const { panes: [left, right] } = await layout();
  expect(Math.abs(left.width - right.width)).toBeLessThanOrEqual(2);

  await app.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getURL().includes('a.test')).focus());
  await app.expectActive(A);

  // glisser le séparateur de 200 px vers la gauche
  const d = (await layout()).dividers[0];
  const y = d.y + 100;
  await app.app.evaluate(({ BrowserWindow }, p) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  }, { x: d.x + 4, y });
  await page.waitForTimeout(200);
  await app.app.evaluate(({ BrowserWindow }, p) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y, button: 'left', modifiers: ['leftButtonDown'] });
    wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  }, { x: d.x + 4 - 200, y });
  await expect.poll(async () => (await layout()).panes[0].width).toBe(left.width - 200);

  await app.press('Control+Shift+S');
  await expect(app.ui.locator('#split-layer')).toBeHidden();
  await app.expectTabs([A, B]);
});

test('écran partagé depuis les menus', async ({ explora, web }) => {
  web.html('a.test/', 'liens', '<a href="https://c.test/">lien</a>');
  const app = await explora();
  const page = await app.goTo(A);
  await app.openTab(B);
  await app.tabMenu(0, "Afficher à côté de l'onglet actif");
  await expect(app.ui.locator('.tab.split')).toHaveCount(2);
  await app.expectTabs([B, A]);
  await app.tabMenu(0, 'Inverser les panneaux');
  await app.expectTabs([A, B]);
  await app.menu(() => page.click('a', { button: 'right' }), "Ouvrir le lien dans l'écran partagé");
  await expect(app.ui.locator('.tab.split')).toHaveCount(3);
  await app.tabMenu(1, "Retirer de l'écran partagé");
  await expect(app.ui.locator('.tab.split')).toHaveCount(2);
  await app.tabMenu(0, "Fermer l'écran partagé");
  await expect(app.ui.locator('.tab.split')).toHaveCount(0);
});

test('les onglets, groupes et écrans partagés reviennent au lancement suivant', async ({ explora }) => {
  let app = await explora();
  await app.goTo(A);
  await app.openTab(B);
  await app.openTab(C);
  await app.tabMenu(2, "Ajouter l'onglet à un nouveau groupe");
  await app.ui.locator('.group-name').fill('Lecture');
  await app.ui.locator('.group-name').press('Enter');
  await app.ui.locator('.tab').first().click();
  await app.tabMenu(1, "Afficher à côté de l'onglet actif");
  await expect(app.ui.locator('.tab.split')).toHaveCount(2);
  await app.close();

  app = await explora({ dir: app.dir });
  await app.expectTabs([A, B, C]);
  await expect(app.ui.locator('.tab.split')).toHaveCount(2);
  await expect(app.ui.locator('.tab-group .label')).toHaveText('Lecture');
  await app.expectActive(B);
});
