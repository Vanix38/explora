const { test, expect } = require('../support/explora');

// Ouvre les outils de développement (F12) sur l'onglet « Renvoyer » et renvoie
// son cadre. `ui` : partie de l'adresse de l'interface de la fenêtre visée.
async function openResend(app, ui) {
  await app.press('F12', ui);
  const tools = await app.page('devtools://');
  await expect.poll(() => tools.evaluate(async () => {
    const { ViewManager } = await import('devtools://devtools/bundled/ui/legacy/legacy.js');
    const views = ViewManager.ViewManager.instance();
    const id = [...views.views.keys()].find((k) => k.startsWith('chrome-extension://') && k.endsWith('Renvoyer'));
    if (id) await views.showView(id);
    return !!id;
  }).catch(() => false)).toBe(true);
  let frame;
  await expect.poll(() => { frame = tools.frames().find((f) => f.url().endsWith('/panel.html')); return !!frame; }).toBe(true);
  await expect.poll(() => frame.evaluate(() => typeof window.customNavResendToken)).toBe('string');
  return frame;
}

async function fill(panel, { method = 'GET', url, headers = '', body = '' }) {
  await panel.fill('#method', method);
  await panel.fill('#url', url);
  await panel.fill('#headers', headers);
  await panel.fill('#body', body);
}

test('F12, Ctrl+Shift+I et le menu ouvrent et ferment les outils', async ({ explora }) => {
  const app = await explora();
  await app.goTo('https://a.test/');
  const open = () => app.app.windows().filter((w) => w.url().startsWith('devtools://')).length;
  await app.press('F12');
  await expect.poll(open).toBe(1);
  await app.press('F12', 'devtools://');
  await expect.poll(open).toBe(0);
  await app.press('Control+Shift+I');
  await expect.poll(open).toBe(1);
  await app.appMenu('Outils de développement');
  await expect.poll(open).toBe(0);
});

test('fermer la fenêtre avec les outils ouverts termine l’app', async ({ explora }) => {
  const app = await explora();
  await app.goTo('https://a.test/');
  await app.press('F12');
  await app.page('devtools://');
  expect(await app.quit()).toBe(0);
});

test('modifier et renvoyer une requête de la page', async ({ explora, web }) => {
  web.routes['api.test/donnees'] = (entry, send) => send('application/json', JSON.stringify({ methode: entry.method, corps: entry.body }), 201);
  const app = await explora();
  const page = await app.goTo('https://a.test/');
  await page.evaluate(() => { document.cookie = 'compte=vanix; path=/'; });
  const panel = await openResend(app);
  await page.evaluate(() => fetch('/enregistrer', { method: 'POST', body: 'avant', headers: { 'X-Test': '1' } }).catch(() => {}));
  await panel.locator('#list li', { hasText: 'a.test/enregistrer' }).click();
  await expect(panel.locator('#method')).toHaveValue('POST');
  await expect(panel.locator('#headers')).toHaveValue(/x-test: 1/i);
  await expect(panel.locator('#body')).toHaveValue('avant');

  web.requests.length = 0;
  await fill(panel, { method: 'PUT', url: 'https://a.test/enregistrer', headers: 'X-Test: 2\n# X-Non: 1\nReferer: https://ailleurs.test/', body: 'après' });
  await panel.click('#send');
  await expect(panel.locator('#status')).toContainText('200');
  const sent = web.requests.find((r) => r.path === '/enregistrer');
  expect(sent).toMatchObject({ method: 'PUT', body: 'après' });
  expect(sent.headers).toMatchObject({ 'x-test': '2', cookie: 'compte=vanix' });
  expect(sent.headers).not.toHaveProperty('x-non');
  await expect(panel.locator('#list li', { hasText: '↻ PUT' })).toHaveCount(1);

  // un en-tête Cookie saisi remplace ceux de la session ; JSON mis en forme ; pas de CORS
  await fill(panel, { method: 'POST', url: 'https://api.test/donnees', headers: 'Cookie: autre=1\nHost: x.test', body: 'x' });
  await panel.click('#send');
  await expect(panel.locator('#status')).toContainText('201');
  await expect(panel.locator('#res-body')).toHaveText('{\n  "methode": "POST",\n  "corps": "x"\n}');
  await expect(panel.locator('#notice')).toContainText('Host');
  expect(web.requests.find((r) => r.host === 'api.test').headers.cookie).toBe('autre=1');
});

test('renvoyer depuis la page : CORS s’applique', async ({ explora, web }) => {
  const app = await explora();
  await app.goTo('https://a.test/');
  const panel = await openResend(app);
  await panel.check('input[value=page]');
  await fill(panel, { url: 'https://a.test/ici', headers: 'X-Test: 3\nCookie: a=1' });
  await panel.click('#send');
  await expect(panel.locator('#status')).toContainText('200');
  await expect(panel.locator('#notice')).toContainText('Cookie');
  expect(web.requests.find((r) => r.path === '/ici').headers['x-test']).toBe('3');
  await fill(panel, { url: 'https://api.test/' });
  await panel.click('#send');
  await expect(panel.locator('#status')).toHaveText('Échec');
});

test('renvoyer : redirections, adresses refusées', async ({ explora, web }) => {
  web.routes['a.test/vieux'] = (_e, send) => send('text/plain', '', 302, { Location: 'https://a.test/neuf' });
  const app = await explora();
  await app.goTo('https://a.test/');
  const panel = await openResend(app);
  await fill(panel, { url: 'https://a.test/vieux' });
  await panel.click('#send');
  await expect(panel.locator('#meta')).toContainText('redirigée vers https://a.test/neuf');
  await panel.uncheck('#follow');
  await panel.click('#send');
  await expect(panel.locator('#status')).toContainText('302');
  await expect(panel.locator('#res-headers')).toContainText('https://a.test/neuf');
  await fill(panel, { url: 'file:///etc/passwd' });
  await panel.click('#send');
  await expect(panel.locator('#res-body')).toContainText('Seules les URL http(s)');
});

test('renvoyer en navigation privée utilise les cookies de la fenêtre privée', async ({ explora, web }) => {
  const app = await explora();
  const normal = await app.goTo('https://a.test/');
  await normal.evaluate(() => { document.cookie = 'qui=normal; path=/'; });
  await app.press('Control+Shift+N');
  const ui = await app.page('index.html?private=1');
  await expect(ui.locator('.tab')).toHaveCount(1);
  await ui.evaluate(() => window.nav.newTab('https://a.test/prive'));
  await (await app.page('a.test/prive')).evaluate(() => { document.cookie = 'qui=prive; path=/'; });
  const panel = await openResend(app, 'index.html?private=1');
  await fill(panel, { url: 'https://a.test/verif' });
  await panel.click('#send');
  await expect(panel.locator('#status')).toContainText('200');
  expect(web.requests.find((r) => r.path === '/verif').headers.cookie).toBe('qui=prive');
});
