const { test, expect } = require('../support/explora');

test('connexion Google : présenté comme Firefox, seulement là', async ({ explora, web }) => {
  const app = await explora();
  const page = await app.goTo('https://accounts.google.com/');
  const ua = () => page.evaluate(() => navigator.userAgent);
  const headers = (host) => web.requests.find((r) => r.host === host).headers;
  expect(await ua()).toContain('Firefox/');
  expect(headers('accounts.google.com')['user-agent']).toContain('Firefox/');
  expect(Object.keys(headers('accounts.google.com')).filter((h) => h.startsWith('sec-ch-ua'))).toEqual([]);
  await app.goTo('https://mail.google.com/');
  expect(await ua()).toMatch(/Chrome\//);
  expect(await ua()).not.toMatch(/Firefox|Electron|Explora/i);
  expect(headers('mail.google.com')['user-agent']).toMatch(/Chrome\//);
});

test('connexion Google : redirections à l’aller et au retour', async ({ explora, web }) => {
  web.routes['site.test/connexion'] = (_e, send) => send('text/plain', '', 302, { Location: 'https://accounts.google.com/entrer' });
  web.routes['accounts.google.com/fini'] = (_e, send) => send('text/plain', '', 302, { Location: 'https://site.test/retour' });
  const app = await explora();
  const ua = (page) => page.evaluate(() => navigator.userAgent);
  const sent = (path) => web.requests.find((r) => r.path === path).headers['user-agent'];
  await app.go('https://site.test/connexion');
  await app.expectActive('https://accounts.google.com/entrer');
  const page = await app.page('accounts.google.com');
  expect(sent('/entrer')).toContain('Firefox/');
  await expect.poll(() => ua(page)).toContain('Firefox/');
  await page.evaluate(() => { location.href = '/fini'; });
  await app.expectActive('https://site.test/retour');
  expect(sent('/retour')).toMatch(/Chrome\//);
  await expect.poll(() => ua(page)).toMatch(/Chrome\//);
  expect(web.requests.filter((r) => r.path === '/retour')).toHaveLength(1); // pas rechargée
});

test('clés d’accès : jamais de demande automatique', async ({ explora }) => {
  const app = await explora();
  const page = await app.goTo('https://a.test/');
  expect(await page.evaluate(() => PublicKeyCredential.isConditionalMediationAvailable())).toBe(false);
  const outcome = await page.evaluate(() => {
    const stop = new AbortController();
    const ask = navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(32) }, signal: stop.signal })
      .then(() => 'réponse', (e) => e.name);
    const wait = new Promise((r) => { setTimeout(() => r('en attente'), 1000); });
    return Promise.race([ask, wait]).then((first) => { stop.abort(); return ask.then((last) => [first, last]); });
  });
  expect(outcome).toEqual(['en attente', 'AbortError']);
});

test('un site n’a accès ni aux fonctions ni aux pages internes', async ({ explora }) => {
  const app = await explora();
  const page = await app.goTo('https://a.test/');
  expect(await page.evaluate(() => [typeof window.customNav, typeof window.nav, typeof window.require, typeof window.process])).toEqual(Array(4).fill('undefined'));
  expect(await page.evaluate(() => fetch('explora://settings/').then(() => 'lu', () => 'refusé'))).toBe('refusé');
  await page.evaluate(() => { location.href = 'explora://settings/'; });
  await page.waitForTimeout(500);
  await app.expectActive('https://a.test/');
  await page.evaluate(() => { location.href = 'file:///etc/passwd'; });
  await page.waitForTimeout(500);
  await app.expectActive('https://a.test/');
});
