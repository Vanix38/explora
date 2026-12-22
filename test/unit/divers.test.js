// Petits modules : migration, suggestions en ligne, barre latérale, courrier,
// connexion Google, « Modifier et renvoyer ».
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { electron, fresh, reset, userData, writeJson } = require('../support/electron-stub');

beforeEach(reset);

test('migration Custom Nav → Explora : copie, adresses converties, ancien dossier gardé', (t) => {
  t.mock.method(console, 'log', () => {});
  const { migrateUserData, upgradeLegacyUrl } = fresh('migrate');
  const from = path.join(userData, 'custom-nav');
  const to = path.join(userData, 'Explora');
  fs.mkdirSync(path.join(from, 'Partitions'), { recursive: true });
  fs.writeFileSync(path.join(from, 'settings.json'), '{"u":"customnav://settings/"}');
  fs.writeFileSync(path.join(from, 'Partitions', 'x'), 'cookies');
  migrateUserData(from, to);
  assert.equal(fs.readFileSync(path.join(to, 'settings.json'), 'utf8'), '{"u":"explora://settings/"}');
  assert.equal(fs.readFileSync(path.join(to, 'Partitions', 'x'), 'utf8'), 'cookies');
  assert.ok(fs.existsSync(path.join(from, 'settings.json')));
  // au lancement suivant, les nouveaux réglages ne sont pas écrasés
  fs.writeFileSync(path.join(to, 'settings.json'), '{"nouveau":1}');
  migrateUserData(from, to);
  assert.equal(fs.readFileSync(path.join(to, 'settings.json'), 'utf8'), '{"nouveau":1}');
  assert.equal(upgradeLegacyUrl('CustomNav://home/'), 'explora://home/');
  assert.equal(upgradeLegacyUrl('https://a.fr/'), 'https://a.fr/');
});

test('suggestions en ligne : bonne API selon le moteur, sans cookies, avec cache', async () => {
  const calls = [];
  electron.session.fetch = async (url, init) => {
    calls.push({ url, init });
    const data = url.includes('qwant') ? { data: { items: [{ value: 'q1' }] } } : ['x', ['un', 'UN', ' deux ', 3]];
    return { ok: true, text: async () => JSON.stringify(data) };
  };
  const { fetchSuggestions } = fresh('suggest');
  const engine = (url, type = 'search') => ({ type, url });
  assert.deepEqual(await fetchSuggestions(engine('https://www.google.com/search?q={q}'), 'chat'), ['un', 'deux']);
  await fetchSuggestions(engine('https://www.google.com/search?q={q}'), 'CHAT');
  assert.equal(calls.length, 1, 'la même recherche vient du cache');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.deepEqual(await fetchSuggestions(engine('https://www.qwant.com/?q={q}'), 'chat'), ['q1']);
  const hosts = {
    'https://duckduckgo.com/?q={q}': 'duckduckgo.com', 'https://www.bing.com/search?q={q}': 'api.bing.com',
    'https://fr.wikipedia.org/w/index.php?search={q}': 'fr.wikipedia.org', 'https://www.ecosia.org/search?q={q}': 'ac.ecosia.org',
    'https://inconnu.fr/?q={q}': 'suggestqueries.google.com',
  };
  for (const [url, host] of Object.entries(hosts)) {
    await fetchSuggestions(engine(url), `test ${host}`);
    assert.equal(new URL(calls.at(-1).url).hostname, host);
  }
  await fetchSuggestions(engine('https://claude.ai/new?q={q}', 'ai'), 'ia');
  assert.equal(new URL(calls.at(-1).url).hostname, 'suggestqueries.google.com');
  electron.session.fetch = async () => { throw new Error('hors ligne'); };
  assert.deepEqual(await fetchSuggestions(engine('https://www.google.com/search?q={q}'), 'autre'), []);
});

test('barre latérale : non-lus d’après le titre', () => {
  const { unreadFromTitle } = fresh('messengers');
  assert.deepEqual(unreadFromTitle('(3) WhatsApp'), { count: 3, dot: false });
  assert.deepEqual(unreadFromTitle('Boîte de réception (12) - Gmail'), { count: 12, dot: false });
  assert.deepEqual(unreadFromTitle('• Discord | Amis'), { count: 0, dot: true });
  assert.deepEqual(unreadFromTitle('WhatsApp'), { count: 0, dot: false });
});

test('barre latérale : ajouter, modifier, réordonner', async () => {
  const m = fresh('messengers');
  const ids = () => m.settingsState().items.map((i) => i.id);
  assert.deepEqual(ids(), ['whatsapp', 'discord']);
  assert.ok((await m.addItem({ preset: 'discord' })).error);
  assert.ok((await m.addItem({ preset: 'inconnu' })).error);
  assert.ok((await m.addItem({ url: 'javascript:1' })).error);
  await m.addItem({ preset: 'spotify' });
  await m.addItem({ url: 'www.notion.so' });
  const notion = m.settingsState().items[3];
  assert.equal(notion.name, 'notion.so');
  assert.equal(notion.url, 'https://www.notion.so/');
  m.moveItem(notion.id, -1);
  assert.deepEqual(ids(), ['whatsapp', 'discord', notion.id, 'spotify']);
  m.moveItem('whatsapp', -1);
  assert.equal(ids()[0], 'whatsapp');
  await m.updateItem('spotify', { name: 'Musique', width: 'full', enabled: false });
  const s = m.settingsState().items[3];
  assert.deepEqual([s.name, s.width, s.enabled], ['Musique', 'full', false]);
  assert.ok((await m.updateItem('spotify', { name: ' ' })).error);
  assert.ok((await m.updateItem('spotify', { url: 'nul' })).error);
});

test('barre latérale : ancien format et entrées invalides', () => {
  writeJson('messengers.json', { items: { discord: { enabled: false, width: 'narrow' } } });
  let items = fresh('messengers').settingsState().items;
  assert.deepEqual(items.map((i) => [i.id, i.enabled, i.width]), [['whatsapp', true, 'medium'], ['discord', false, 'narrow']]);
  writeJson('messengers.json', { items: [{ id: '../x', url: 'https://a.fr' }, { id: 'a', url: 'https://a.fr' }, { id: 'a', url: 'https://b.fr' }] });
  items = fresh('messengers').settingsState().items;
  assert.deepEqual(items.map((i) => i.url), ['https://a.fr/']);
});

test('courrier : serveurs devinés', async () => {
  const p = fresh('mail-providers');
  assert.equal((await p.guess('Moi@GMAIL.com')).imap.host, 'imap.gmail.com');
  assert.match((await p.guess('moi@hotmail.fr')).note, /OAuth/);
  const g = await p.guess('moi@perso.fr');
  assert.deepEqual([g.source, g.imap.host, g.smtp.host], ['guess', 'imap.perso.fr', 'smtp.perso.fr']);
  assert.equal(await p.guess('rien'), null);
  const xml = `<displayShortName>Perso</displayShortName>
    <incomingServer type="imap"><hostname>in.perso.fr</hostname><port>143</port><socketType>STARTTLS</socketType></incomingServer>
    <outgoingServer type="smtp"><hostname>out.perso.fr</hostname><port>465</port><socketType>SSL</socketType></outgoingServer>`;
  assert.deepEqual(p.parseIspdb(xml, 'moi@perso.fr'), {
    name: 'Perso', imap: { host: 'in.perso.fr', port: 143, secure: false }, smtp: { host: 'out.perso.fr', port: 465, secure: true },
  });
  assert.equal(p.parseIspdb('<x/>', 'moi@perso.fr'), null);
});

test('connexion Google : seulement les vraies pages de connexion', () => {
  const { isGoogleLogin } = fresh('google-login');
  assert.ok(isGoogleLogin('https://accounts.google.com/signin'));
  for (const url of ['http://accounts.google.com/', 'https://accounts.google.com.pirate.fr/', 'https://www.google.com/', 'x']) assert.equal(isGoogleLogin(url), false, url);
});

test('renvoyer une requête : tri des en-têtes', () => {
  const { splitHeaders } = fresh('resend');
  const list = [
    { name: ':authority', value: 'a.fr' }, { name: 'Cookie', value: 'a=1' }, { name: 'Host', value: 'a.fr' },
    { name: 'X-Test', value: '1' }, { name: 'Mauvais nom', value: '1' }, { name: 'X-Coupe', value: 'a\r\nb' },
  ];
  assert.deepEqual(splitHeaders(list, 'browser'), { send: [['Cookie', 'a=1'], ['X-Test', '1']], ignored: ['Host'], invalid: ['Mauvais nom', 'X-Coupe'] });
  assert.deepEqual(splitHeaders(list, 'page').ignored, ['Cookie', 'Host']);
});
