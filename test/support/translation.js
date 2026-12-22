// Faux modèles de traduction servis par le faux internet (test/support/web.js).
// Le moteur est remplacé dans hook.js : il écrit « enfr(texte) » au lieu de
// traduire, ce qui montre quels modèles ont servi et dans quel ordre.
// Le vrai moteur est essayé à part (test/moteur).
const crypto = require('crypto');

const HOST = 'storage.googleapis.com';
const ROOT = '/bergamot-models-sandbox/0.3.3/';

function serveModels(web, pairs = ['enfr', 'fren', 'deen', 'ende', 'esen']) {
  const registry = {};
  for (const pair of pairs) {
    registry[pair] = {};
    for (const kind of ['model', 'lex', 'vocab']) {
      const name = `${kind}.${pair}.bin`;
      const content = Buffer.from(`${name} `.repeat(50));
      registry[pair][kind] = {
        name,
        size: content.length,
        expectedSha256Hash: crypto.createHash('sha256').update(content).digest('hex'),
        modelType: pair.startsWith('es') ? 'dev' : 'prod',
      };
      web.routes[`${HOST}${ROOT}${pair}/${name}`] = (_req, send) => send('application/octet-stream', content);
    }
  }
  web.routes[`${HOST}${ROOT}registry.json`] = (_req, send) => send('application/json', JSON.stringify(registry));
  return {
    registry,
    // adresse d'un fichier, à utiliser comme clé de web.routes
    key: (pair, kind = 'model') => `${HOST}${ROOT}${pair}/${kind}.${pair}.bin`,
    // modèles demandés jusqu'ici
    downloaded: () => [...new Set(web.requests.filter((r) => r.host === HOST && r.path.endsWith('.bin')).map((r) => r.path.split('/').at(-2)))],
  };
}

module.exports = { serveModels, HOST, REGISTRY: `${HOST}${ROOT}registry.json` };
