const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fresh } = require('../support/electron-stub');

let search;
beforeEach(() => { search = fresh('search'); });

test('une adresse est ouverte telle quelle, le reste est une recherche', () => {
  const cases = {
    'github.com': 'https://github.com',
    'https://exemple.fr/a?b=c': 'https://exemple.fr/a?b=c',
    'localhost:3000': 'http://localhost:3000',
    '192.168.1.1/admin': 'http://192.168.1.1/admin',
    'explora://settings/': 'explora://settings/',
    'customnav://settings/': 'explora://settings/',
    'météo paris': 'https://www.google.com/search?q=m%C3%A9t%C3%A9o%20paris',
    'c++ & co': 'https://www.google.com/search?q=c%2B%2B%20%26%20co',
    'version 1.2': 'https://www.google.com/search?q=version%201.2',
    bonjour: 'https://www.google.com/search?q=bonjour',
  };
  for (const [input, url] of Object.entries(cases)) assert.equal(search.resolveInput(input).url, url, input);
});

test('une saisie vide ouvre la page du moteur', () => {
  assert.equal(search.resolveInput('  ', 'claude').url, 'https://claude.ai/new');
});

test('chaque moteur et IA reçoit la question', () => {
  for (const engine of search.DEFAULT_ENGINES) {
    const r = search.resolveInput('le chat & moi', engine.id);
    assert.equal(r.query, 'le chat & moi');
    if (engine.inject) assert.deepEqual(r.inject, { selector: engine.inject.selector, text: 'le chat & moi' });
    else assert.ok(r.url.includes('le%20chat%20%26%20moi'), engine.id);
  }
});

test('la question est retrouvée dans une page de résultats', () => {
  assert.equal(search.extractQuery('https://www.google.com/search?q=chat+noir&hl=fr'), 'chat noir');
  assert.equal(search.extractQuery('https://www.youtube.com/results?search_query=lofi'), 'lofi');
  assert.equal(search.extractQuery('https://www.google.com/maps?q=paris'), null);
  assert.equal(search.extractQuery('https://autre.fr/search?q=x'), null);
  assert.equal(search.extractQuery('pas une url'), null);
});

test('un moteur inconnu est remplacé par Google, sinon par le premier', () => {
  assert.equal(search.getEngine('inconnu').id, 'google');
  search.setEngines([{ id: 'a', name: 'A', type: 'search', url: 'https://a.fr/?q=%s', home: 'https://a.fr/' }]);
  assert.equal(search.getEngine('inconnu').id, 'a');
  assert.equal(search.resolveInput('x y').url, 'https://a.fr/?q=x%20y');
  search.setEngines(null);
  assert.equal(search.getEngines().length, search.DEFAULT_ENGINES.length);
});

test('validation des moteurs personnalisés', () => {
  const { engine } = search.validateEngine({ name: ' Ecosia ', url: 'https://www.ecosia.org/search?q=%s' });
  assert.equal(engine.name, 'Ecosia');
  assert.equal(engine.home, 'https://www.ecosia.org/');
  assert.equal(engine.type, 'search');
  assert.ok(engine.id);
  assert.match(search.validateEngine({ name: '', url: 'https://a.fr/{q}' }).error, /nom/);
  assert.match(search.validateEngine({ name: 'A', url: 'https://a.fr/' }).error, /\{q\}/);
  assert.match(search.validateEngine({ name: 'A', url: 'javascript:alert({q})' }).error, /http/);
  assert.match(search.validateEngine({ name: 'A', url: 'https://a.fr/{q}', home: 'file:///c:/' }).error, /accueil/);
  assert.ok(search.validateEngine({ name: 'A', url: 'https://a.fr/', inject: {} }).engine.inject.selector);
});
