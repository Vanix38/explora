const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fresh, reset, writeJson, readJson } = require('../support/electron-stub');

let config;
beforeEach(() => { reset(); config = fresh('config'); config.load(); });
const relaunch = () => { config = fresh('config'); config.load(); return config.getConfig(); };

test('valeurs par défaut', () => {
  const c = config.getConfig();
  assert.equal(c.activeEngine, 'google');
  assert.equal(c.engines.length, 10);
  assert.equal(c.theme, 'system');
  assert.deepEqual([c.restoreTabs, c.showBookmarksBar, c.searchSuggestions], [true, true, true]);
  assert.equal(config.homeUrl(), 'explora://home/');
});

test('les réglages survivent au redémarrage', () => {
  config.setActiveEngine('claude');
  config.setTheme('dark');
  config.setRestoreTabs(false);
  config.setShowBookmarksBar(false);
  config.setSearchSuggestions(false);
  config.setHomepage({ mode: 'url', url: ' https://a.fr/ ' });
  config.setFavorites([{ name: '', url: 'https://b.fr/x' }, { name: '', url: '' }]);
  const c = relaunch();
  assert.equal(c.activeEngine, 'claude');
  assert.equal(c.theme, 'dark');
  assert.deepEqual([c.restoreTabs, c.showBookmarksBar, c.searchSuggestions], [false, false, false]);
  assert.equal(config.homeUrl(), 'https://a.fr/');
  assert.deepEqual(c.favorites, [{ name: 'b.fr', url: 'https://b.fr/x' }]);
});

test('les valeurs invalides sont refusées sans rien changer', () => {
  assert.ok(config.setTheme('fluo').error);
  assert.ok(config.setHomepage({ mode: 'url', url: 'a.fr' }).error);
  assert.ok(config.setFavorites([{ name: 'x', url: 'javascript:1' }]).error);
  assert.ok(config.setFavorites('x').error);
  assert.ok(config.setEngines([]).error);
  assert.ok(config.setEngines([{ name: 'A', url: 'https://a.fr/' }]).error);
  assert.equal(config.getConfig().engines.length, 10);
  assert.equal(config.homeUrl(), 'explora://home/');
});

test('liste de moteurs personnalisée puis réinitialisée', () => {
  config.setActiveEngine('claude');
  const e = { id: 'x', name: 'X', url: 'https://x.fr/?q={q}' };
  assert.deepEqual(config.setEngines([e, e]), {});
  const c = relaunch();
  assert.equal(c.engines.length, 2);
  assert.notEqual(c.engines[0].id, c.engines[1].id);
  assert.equal(c.activeEngine, 'x', 'le moteur actif supprimé est remplacé');
  config.resetEngines();
  assert.equal(relaunch().engines.length, 10);
});

test('session : une valeur abîmée est ignorée', () => {
  config.saveSession({ tabs: [{ url: 'https://a.fr/' }] });
  assert.equal(readJson('settings.json').lastSession.tabs.length, 1);
  writeJson('settings.json', { lastSession: { tabs: 'x' }, theme: 'fluo' });
  assert.equal(relaunch().theme, 'system');
  assert.equal(config.getLastSession(), null);
});
