// Le vrai moteur Bergamot avec de vrais modèles, téléchargés comme le fait
// Explora (environ 60 Mo, gardés dans node_modules/.cache). Seul test qui
// utilise internet : s'il échoue sur un téléchargement, la traduction est sans
// doute en panne aussi dans Explora.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { Worker } = require('worker_threads');
const { electron, fresh } = require('../support/electron-stub');

const ROOT = path.join(__dirname, '..', '..');
electron.app.getPath = () => path.join(ROOT, 'node_modules', '.cache', 'explora');
electron.net.fetch = fetch;

const models = fresh('translation/models');
const worker = new Worker(path.join(ROOT, 'src', 'main', 'translation', 'worker.js'));
let serial = 0;
const call = (name, args) => new Promise((resolve, reject) => {
  const id = ++serial;
  const done = (m) => {
    if (m.id !== id) return;
    worker.off('message', done);
    if (m.error !== undefined) reject(new Error(m.error));
    else resolve(m.result);
  };
  worker.on('message', done);
  worker.once('error', reject);
  worker.postMessage({ id, name, args: [args] });
});
const translate = (keys, texts, html = false) => call('translate', { keys, texts, html });

before(async () => {
  await models.loadRegistry();
  for (const pair of ['enfr', 'deen']) {
    await models.ensurePair(pair);
    await call('load', { key: pair, ...models.modelFiles(pair) });
  }
}, { timeout: 300_000 });
after(() => worker.terminate());

test('anglais → français', async () => {
  const [cat, water] = await translate(['enfr'], ['The cat is in the house.', 'I drink water.']);
  assert.match(cat, /chat.*maison/i);
  assert.match(water, /bois.*eau/i);
});

test('allemand → français, par l’anglais', async () => {
  const [out] = await translate(['deen', 'enfr'], ['Die Katze ist im Haus.']);
  assert.match(out, /chat.*maison/i);
});

test('les balises de la page sont conservées', async () => {
  const [out] = await translate(['enfr'], ['The cat is <span id="cn0">in the house</span>.'], true);
  assert.match(out, /<span id="cn0">[^<]*maison[^<]*<\/span>/);
});

test('modèle libéré : erreur claire', async () => {
  await call('free', 'deen');
  await assert.rejects(translate(['deen'], ['Hallo']), /Modèle non chargé/);
});
