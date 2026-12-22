// Traduction : détection de la langue, choix et téléchargement des modèles.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { electron, fresh, reset, userData, writeJson } = require('../support/electron-stub');

beforeEach(reset);

const DAY = 24 * 3600 * 1000;
const content = Buffer.from('modele');
const file = (name, extra) => ({ name, size: content.length, expectedSha256Hash: crypto.createHash('sha256').update(content).digest('hex'), ...extra });
const REGISTRY = {
  enfr: { model: file('m'), lex: file('l'), vocab: file('v') },
  fren: { model: file('m'), lex: file('l'), vocab: file('v') },
  esen: { model: file('m', { modelType: 'dev' }), lex: file('l'), vocab: file('v') },
  enuk: { model: file('m.intgemm8.bin'), lex: file('l'), srcvocab: file('s'), trgvocab: file('t') },
};

// Remplace internet : `answer(url)` donne la réponse ; renvoie les adresses demandées
function internet(t, answer) {
  const urls = [];
  t.mock.method(electron.net, 'fetch', async (url) => { urls.push(url); return answer(url); });
  return urls;
}
const online = (url) => (url.endsWith('registry.json') ? Response.json(REGISTRY) : new Response(content));
const cacheRegistry = (age, data = REGISTRY) => {
  fs.mkdirSync(path.join(userData, 'translation'), { recursive: true });
  writeJson('translation/registry.json', { fetchedAt: Date.now() - age, data });
};

test('détection de la langue', () => {
  const { detect } = fresh('translation/languages');
  const samples = {
    fr: 'Le chat est dans la maison et il ne sort pas avec les autres.',
    en: 'The cat is in the house and it is not with the others.',
    de: 'Der Hund ist nicht in dem Haus und die Katze ist auch nicht da.',
    es: 'El perro no está en la casa pero los gatos son muy buenos para mí.',
    it: 'Il gatto non è nella casa ma il cane è con gli altri nel giardino.',
    pt: 'O gato não está em casa, mas os cães são do vizinho e foi ele que os trouxe.',
    nl: 'De hond is niet in het huis en de kat is er ook niet bij.',
    pl: 'Nie wiem, czy to jest dobre, ale już się na to nie da nic poradzić.',
    ru: 'Кошка была в доме, и мы её не видели, потому что ночь.',
    uk: 'Кішка була вдома, і її ніхто не бачив цієї ночі.',
    bg: 'Котката не беше в къщата и никой не я видя през нощта.',
    fa: 'گربه در خانه نبود و هیچ کس او را ندید',
  };
  for (const [lang, text] of Object.entries(samples)) assert.deepEqual(detect(text), { lang, confident: true }, lang);
  assert.equal(detect(''), null);
  assert.equal(detect('42 !'), null);
  assert.equal(detect('xyzzy plugh'), null);
});

test('noms des langues et attribut lang', () => {
  const L = fresh('translation/languages');
  assert.equal(L.fromName('en'), 'de l’anglais');
  assert.equal(L.fromName('fr'), 'du français');
  assert.equal(L.inName('nb'), 'en norvégien');
  assert.equal(L.capitalized('cs'), 'Tchèque');
  assert.equal(L.normalizeLangAttr('en-US'), 'en');
  assert.equal(L.normalizeLangAttr('no'), 'nb');
  assert.equal(L.normalizeLangAttr(undefined), '');
});

test('choix des modèles : direct, par l’anglais, ou impossible', async (t) => {
  internet(t, online);
  const models = fresh('translation/models');
  assert.equal(models.route('en', 'fr'), null); // liste pas encore chargée
  await models.loadRegistry();
  assert.deepEqual(models.route('en', 'fr'), ['enfr']);
  assert.deepEqual(models.route('es', 'fr'), ['esen', 'enfr']);
  assert.equal(models.route('fr', 'es'), null);
  assert.equal(models.route('fr', 'fr'), null);
  assert.deepEqual(models.languages().sort(), ['en', 'es', 'fr', 'uk']);
  assert.deepEqual(models.pairsForLanguage('fr'), ['fren', 'enfr']);
  assert.deepEqual(models.pairsForLanguage('en'), []);
  assert.equal(models.isExperimental('esen'), true);
  assert.equal(models.isExperimental('enfr'), false);
});

test('liste des langues : cache d’une semaine, et secours hors ligne', async (t) => {
  cacheRegistry(DAY);
  const urls = internet(t, () => { throw new Error('hors ligne'); });
  assert.deepEqual(Object.keys(await fresh('translation/models').loadRegistry()), Object.keys(REGISTRY));
  assert.equal(urls.length, 0);
  cacheRegistry(8 * DAY);
  assert.deepEqual(Object.keys(await fresh('translation/models').loadRegistry()), Object.keys(REGISTRY));
  assert.equal(urls.length, 1); // a essayé, puis gardé l'ancienne
  reset();
  await assert.rejects(fresh('translation/models').loadRegistry(), /Vérifie la connexion Internet/);
});

test('liste périmée : remplacée par la nouvelle', async (t) => {
  cacheRegistry(8 * DAY, { deen: REGISTRY.enfr });
  internet(t, online);
  const models = fresh('translation/models');
  await models.loadRegistry();
  assert.equal(models.route('de', 'en'), null);
  assert.deepEqual(models.route('en', 'fr'), ['enfr']);
});

test('télécharger un modèle : une seule fois, vérifié, supprimable', async (t) => {
  const urls = internet(t, online);
  const models = fresh('translation/models');
  await models.loadRegistry();
  assert.equal(models.isInstalled('enfr'), false);
  await Promise.all([models.ensurePair('enfr'), models.ensurePair('enfr')]);
  await models.ensurePair('enfr');
  assert.equal(urls.length, 1 + 3);
  assert.equal(models.isInstalled('enfr'), true);
  const { files, precision } = models.modelFiles('enfr');
  assert.equal(fs.readFileSync(files.model, 'utf8'), 'modele');
  assert.equal(files.vocabs.length, 1);
  assert.equal(precision, 'int8shiftAlphaAll');
  assert.equal(models.removePair('enfr'), true);
  assert.equal(models.isInstalled('enfr'), false);
  assert.deepEqual([models.modelFiles('enuk').precision, models.modelFiles('enuk').files.vocabs.length], ['int8shiftAll', 2]);
  await assert.rejects(models.ensurePair('zzen'), /Modèle inconnu/);
});

test('fichier corrompu ou introuvable : rien n’est gardé', async (t) => {
  let bad = () => new Response('pirate');
  internet(t, (url) => (url.endsWith('registry.json') ? online(url) : bad()));
  const models = fresh('translation/models');
  await models.loadRegistry();
  await assert.rejects(models.ensurePair('enfr'), /corrompu/);
  bad = () => new Response('', { status: 404 });
  await assert.rejects(models.ensurePair('enfr'), /HTTP 404/);
  assert.deepEqual(fs.readdirSync(path.join(userData, 'translation', 'models', 'enfr')), []);
  bad = () => new Response(content);
  await models.ensurePair('enfr');
  assert.equal(models.isInstalled('enfr'), true);
});
