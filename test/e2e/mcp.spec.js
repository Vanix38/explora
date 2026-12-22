const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const net = require('net');
const { test, expect } = require('../support/explora');
const { listen } = require('../support/web');

const TOKEN = 'a'.repeat(48);

async function freePort() {
  const s = net.createServer();
  const port = await listen(s);
  await new Promise((r) => s.close(r));
  return port;
}

// Explora avec le serveur MCP actif, et un client connecté comme le ferait Claude
async function connect(explora) {
  const port = await freePort();
  const app = await explora({ settings: { mcp: { enabled: true, port, token: TOKEN } } });
  const url = `http://127.0.0.1:${port}/mcp`;
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const [c] = r.content;
    if (r.isError) return { error: c.text };
    if (c.type === 'image') return c;
    try { return JSON.parse(c.text); } catch { return c.text; }
  };
  return { app, url, client, call };
}

test('désactivé par défaut, activable dans les réglages', async ({ explora }) => {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}/mcp`;
  const app = await explora({ settings: { mcp: { port } } });
  await expect(fetch(url)).rejects.toThrow();
  const page = await app.internal('settings');
  await page.locator('#mcp-enabled').check();
  await expect(page.locator('#mcp-state')).toHaveText('Serveur actif.');
  const { token } = app.json('settings.json').mcp;
  await expect(page.locator('#mcp-cmd-code')).toContainText(token);
  expect((await fetch(url, { method: 'POST' })).status).toBe(401);
  await page.click('#mcp-regen');
  await page.click('#mcp-regen');
  await expect(page.locator('#mcp-cmd-code')).not.toContainText(token);
  await page.locator('#mcp-enabled').uncheck();
  await expect.poll(() => fetch(url).then(() => 'répond', () => 'fermé')).toBe('fermé');
});

test('refuse les demandes sans bon jeton ou venant d’un autre hôte', async ({ explora }) => {
  const { url } = await connect(explora);
  const { request } = require('http');
  const status = (headers) => new Promise((resolve, reject) => {
    request(url, { method: 'POST', headers }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end('{}');
  });
  expect(await status({})).toBe(401);
  expect(await status({ Authorization: `Bearer ${'b'.repeat(48)}` })).toBe(401);
  expect(await status({ Authorization: `Bearer ${TOKEN}`, Host: 'pirate.test' })).toBe(401);
});

test('onglets : lister, ouvrir, naviguer, afficher, fermer', async ({ explora }) => {
  const { app, client, call } = await connect(explora);
  expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
    'activate_tab', 'click', 'close_tab', 'list_engines', 'list_tabs', 'navigate', 'open_tab', 'read_page', 'screenshot', 'search', 'type_text']);
  const a = await call('open_tab', { url: 'a.test' });
  expect(a).toMatchObject({ url: 'https://a.test/', title: 'a.test/', active: true });
  const b = await call('open_tab', { url: 'https://b.test/', background: true });
  expect(b.active).toBe(false);
  await app.expectActive('https://a.test/');
  await call('navigate', { url: 'https://c.test/' });
  await app.expectActive('https://c.test/');
  expect((await call('navigate', { url: 'back' })).url).toBe('https://a.test/');
  expect((await call('navigate', { url: 'forward' })).url).toBe('https://c.test/');
  await call('activate_tab', { tab_id: b.id });
  await app.expectActive('https://b.test/');
  await call('close_tab', { tab_id: a.id });
  expect((await call('list_tabs')).map((t) => t.url)).toEqual(['explora://home/', 'https://b.test/']);
  expect((await call('activate_tab', { tab_id: 999 })).error).toContain('introuvable');
});

test('chercher avec un moteur choisi', async ({ explora }) => {
  const { call } = await connect(explora);
  expect((await call('list_engines')).find((e) => e.id === 'claude')).toEqual({ id: 'claude', name: 'Claude', type: 'IA', active: false });
  expect((await call('search', { query: 'chat', engine: 'duckduckgo' })).url).toBe('https://duckduckgo.com/?q=chat');
  expect((await call('search', { query: 'chat', engine: 'altavista' })).error).toContain('inconnu');
});

test('lire une page, cliquer, écrire, capturer', async ({ explora, web }) => {
  web.html('a.test/', 'Formulaire', '<p>Bonjour</p><a href="https://b.test/">Suite</a><form action="https://c.test/ok"><input name="nom"><button type="button" onclick="document.querySelector(\'p\').textContent=\'Cliqué\'">Valider</button></form>');
  const { app, call } = await connect(explora);
  expect((await call('read_page')).error).toContain('pages web'); // page interne
  await call('open_tab', { url: 'https://a.test/' });
  const read = await call('read_page', { include_links: true });
  expect(read.text).toContain('Bonjour');
  expect(read.links).toEqual([{ text: 'Suite', href: 'https://b.test/' }]);
  await call('click', { text: 'valider' });
  expect((await call('read_page')).text).toContain('Cliqué');
  expect((await call('click', { selector: '#absent' })).error).toContain('introuvable');
  const shot = await call('screenshot');
  expect(shot.mimeType).toBe('image/png');
  expect(Buffer.from(shot.data, 'base64').subarray(1, 4).toString()).toBe('PNG');
  await call('type_text', { selector: 'input', text: 'Vanix', submit: true });
  await app.expectActive('https://c.test/ok?nom=Vanix');
});

test('les fenêtres privées restent invisibles pour l’IA', async ({ explora }) => {
  const { app, call } = await connect(explora);
  await app.press('Control+Shift+N');
  const ui = await app.page('index.html?private=1');
  await expect(ui.locator('.tab')).toHaveCount(1);
  await ui.evaluate(() => window.nav.newTab('https://secret.test/'));
  await app.page('secret.test');
  expect(JSON.stringify(await call('list_tabs'))).not.toContain('secret');
});
