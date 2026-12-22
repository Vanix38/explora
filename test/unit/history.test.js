const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fresh, reset, writeJson, readJson } = require('../support/electron-stub');

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const seed = (list) => {
  writeJson('history.json', { version: 1, entries: list.map(([url, title, ago], i) => ({ id: i + 1, url, title, time: Date.now() - ago })) });
  return fresh('history');
};
beforeEach(reset);

test('enregistre les pages web seulement, la plus récente en premier', () => {
  const h = fresh('history');
  assert.equal(h.addVisit('explora://home/', 'Accueil'), null);
  assert.equal(h.addVisit('file:///c:/x', 'x'), null);
  h.addVisit('https://a.fr/', 'A');
  h.addVisit('https://b.fr/', 'B');
  assert.deepEqual(h.list().entries.map((e) => e.title), ['B', 'A']);
  h.saveNow();
  assert.equal(readJson('history.json').entries.length, 2);
  assert.equal(fresh('history').list().entries.length, 2);
});

test('un rechargement ne crée pas de doublon', () => {
  const h = fresh('history');
  assert.equal(h.addVisit('https://a.fr/', 'A'), h.addVisit('https://a.fr/', 'A2'));
  assert.deepEqual(h.list().entries.map((e) => e.title), ['A2']);
});

test('le titre reçu après coup va à la bonne page', () => {
  const h = fresh('history');
  const id = h.addVisit('https://a.fr/');
  h.setTitle(id, 'https://autre.fr/', 'Faux');
  h.setTitle(id, 'https://a.fr/', 'Vrai');
  assert.equal(h.list().entries[0].title, 'Vrai');
});

test('les pages de plus de 90 jours sont oubliées', () => {
  const h = seed([['https://vieux.fr/', 'Vieux', 91 * DAY], ['https://a.fr/', 'A', 89 * DAY]]);
  assert.deepEqual(h.list().entries.map((e) => e.title), ['A']);
});

test('recherche et pagination', () => {
  const h = seed([['https://a.fr/chat', 'Le chat', 3 * HOUR], ['https://b.fr/', 'Chien', 2 * HOUR], ['https://c.fr/', 'Chat noir', HOUR]]);
  assert.deepEqual(h.list({ query: 'CHAT' }).entries.map((e) => e.title), ['Chat noir', 'Le chat']);
  assert.deepEqual(h.list({ query: 'chat a.fr' }).entries.map((e) => e.title), ['Le chat']);
  const first = h.list({ limit: 2 });
  assert.equal(first.more, true);
  const next = h.list({ limit: 2, before: first.entries[1].time });
  assert.deepEqual(next.entries.map((e) => e.title), ['Le chat']);
  assert.equal(next.more, false);
});

test('suppression d’une page et effacement par période', () => {
  const list = [['https://a.fr/', 'A', 40 * DAY], ['https://b.fr/', 'B', 10 * DAY], ['https://c.fr/', 'C', 3 * DAY], ['https://d.fr/', 'D', 5 * HOUR], ['https://e.fr/', 'E', 60e3]];
  for (const [range, left] of Object.entries({ hour: 4, day: 3, week: 2, month: 1, all: 0 })) {
    const h = seed(list);
    assert.equal(h.clear(range).removed, 5 - left, range);
    assert.equal(h.list().entries.length, left, range);
  }
  const h = seed(list);
  assert.equal(h.remove([1, 3]).removed, 2);
  assert.deepEqual(h.list().entries.map((e) => e.title), ['E', 'D', 'B']);
  assert.ok(h.clear('siècle').error);
  assert.ok(h.remove('1').error);
});

test('suggestions : complétion de l’adresse et classement', () => {
  const h = seed([
    ['https://www.youtube.com/', 'YouTube', 3 * DAY], ['https://yoga.fr/cours', 'Yoga', 2 * DAY],
    ['https://www.youtube.com/', 'YouTube', DAY], ['https://github.com/Vanix38/explora', 'Explora', HOUR],
  ]);
  const yo = h.suggest('yo');
  assert.equal(yo.inline, 'youtube.com');
  assert.equal(yo.entries[0].url, 'https://www.youtube.com/');
  assert.equal(yo.entries.length, 2);
  assert.equal(h.suggest('github.com/v').inline, 'github.com/Vanix38');
  assert.deepEqual(h.suggest('explora').entries.map((e) => e.title), ['Explora']);
  assert.equal(h.suggest('explora').inline, null);
  assert.deepEqual(h.suggest('  '), { entries: [], inline: null });
});

test('un fichier abîmé ne bloque pas l’app', () => {
  require('fs').writeFileSync(require('path').join(require('../support/electron-stub').userData, 'history.json'), '{oups');
  assert.deepEqual(fresh('history').list().entries, []);
});
