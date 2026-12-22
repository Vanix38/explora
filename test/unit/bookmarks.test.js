const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fresh, reset, userData, writeJson, readJson } = require('../support/electron-stub');

let b;
beforeEach(() => { reset(); b = fresh('bookmarks'); });
const titles = (node = b.getTree()) => node.children.map((c) => c.title);

test('ajout, recherche, modification, suppression, enregistrement', () => {
  const { id } = b.addLink({ title: 'A', url: 'https://a.fr/' });
  assert.equal(b.findByUrl('https://a.fr/').id, id);
  b.update(id, { title: 'A2', url: 'https://a2.fr/' });
  assert.deepEqual(readJson('settings.json').bookmarks, [{ id, type: 'link', title: 'A2', url: 'https://a2.fr/' }]);
  assert.deepEqual(titles(fresh('bookmarks').getTree()), ['A2']);
  assert.deepEqual(b.remove(id), {});
  assert.deepEqual(titles(), []);
});

test('sans titre, le nom du site est utilisé', () => {
  b.addLink({ url: 'https://exemple.fr/page' });
  assert.deepEqual(titles(), ['exemple.fr']);
});

test('les adresses non web et les identifiants inconnus sont refusés', () => {
  assert.ok(b.addLink({ title: 'x', url: 'javascript:alert(1)' }).error);
  const { id } = b.addLink({ title: 'A', url: 'https://a.fr/' });
  assert.ok(b.update(id, { url: 'file:///c:/' }).error);
  assert.equal(b.getNode(id).url, 'https://a.fr/');
  assert.ok(b.remove('zzz').error);
  assert.ok(b.remove(b.ROOT_ID).error);
  assert.ok(b.move('zzz').error);
});

test('dossiers : déplacement et réordonnancement', () => {
  const f = b.addFolder({ title: 'D' }).id;
  const sub = b.addFolder({ title: 'S', parentId: f }).id;
  const a = b.addLink({ title: 'A', url: 'https://a.fr/' }).id;
  b.addLink({ title: 'B', url: 'https://b.fr/' });
  b.move(a, sub);
  assert.deepEqual(titles(b.getNode(sub)), ['A']);
  assert.ok(b.move(f, sub).error, 'un dossier ne va pas dans son sous-dossier');
  assert.ok(b.move(f, f).error);
  b.move(a, b.ROOT_ID, 0);
  assert.deepEqual(titles(), ['A', 'D', 'B']);
  b.move(a, b.ROOT_ID, 2); // « ▼ » du gestionnaire
  assert.deepEqual(titles(), ['D', 'A', 'B']);
});

test('l’étoile retire la page de tous les dossiers', () => {
  const f = b.addFolder({ title: 'D' }).id;
  b.addLink({ url: 'https://a.fr/' });
  b.addLink({ url: 'https://a.fr/', parentId: f });
  b.removeUrl('https://a.fr/');
  assert.equal(b.findByUrl('https://a.fr/'), null);
  assert.deepEqual(titles(), ['D']);
});

test('les entrées invalides du fichier sont ignorées', () => {
  writeJson('settings.json', { bookmarks: [null, { type: 'link', title: 'x', url: 'javascript:1' }, { type: 'folder', children: 'non' }, { type: 'link', title: 'ok', url: 'https://ok.fr/' }] });
  b = fresh('bookmarks');
  assert.deepEqual(titles(), ['Dossier', 'ok']);
});

test('import depuis Chrome, Edge et Brave', () => {
  const before = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userData;
  try {
    assert.deepEqual(b.importSources(), []);
    assert.ok(b.importFrom('chrome').error);
    assert.ok(b.importFrom('netscape').error);
    const dir = path.join(userData, 'Google', 'Chrome', 'User Data', 'Default');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'Bookmarks'), JSON.stringify({ roots: {
      bookmark_bar: { children: [{ type: 'url', name: 'A', url: 'https://a.fr/' }, { type: 'url', name: 'interne', url: 'chrome://flags' }, { type: 'folder', name: 'F', children: [{ type: 'url', name: 'B', url: 'https://b.fr/' }] }] },
      other: { children: [{ type: 'url', name: 'C', url: 'https://c.fr/' }] },
    } }));
    assert.deepEqual(b.importSources(), [{ id: 'chrome', name: 'Google Chrome' }]);
    assert.deepEqual(b.importFrom('chrome'), { count: 3 });
    const folder = b.getTree().children[0];
    assert.equal(folder.title, 'Importés de Google Chrome');
    assert.deepEqual(titles(folder), ['A', 'F', 'Autres favoris']);
  } finally {
    if (before === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = before;
  }
});
