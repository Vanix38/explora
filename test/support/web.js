// Faux internet : un serveur local répond à la place de tous les sites. Chaque
// adresse donne une page dont le titre est « hôte + chemin », sauf celles de
// `routes` (clé « hôte/chemin »). Les requêtes reçues sont gardées.
const http = require('http');
const https = require('https');
const selfsigned = require('selfsigned');

const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${body}`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function startWeb() {
  const web = { requests: [], routes: {}, suggestions: [] };
  const handler = (req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, `https://${req.headers.host}`);
      const entry = { host: url.hostname, path: url.pathname, search: url.search, method: req.method, headers: req.headers, body };
      web.requests.push(entry);
      const send = (type, content, status = 200, headers = {}) => res.writeHead(status, { 'content-type': type, ...headers }).end(content);
      const route = web.routes[url.hostname + url.pathname];
      if (route) return route(entry, send);
      if (/favicon|\.png$/.test(url.pathname)) return send('image/png', PNG);
      if (url.pathname === '/complete/search') return send('application/json', JSON.stringify([url.searchParams.get('q'), web.suggestions]));
      return send('text/html', page(url.hostname + url.pathname, `<h1>${url.hostname}</h1>`));
    });
  };
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'test' }]);
  const servers = [http.createServer(handler), https.createServer({ key: pems.private, cert: pems.cert }, handler)];
  [web.httpPort, web.httpsPort] = await Promise.all(servers.map(listen));
  web.html = (key, title, body) => { web.routes[key] = (_req, send) => send('text/html', page(title, body)); };
  web.reset = () => { web.requests = []; web.routes = {}; web.suggestions = []; };
  web.close = () => servers.forEach((s) => { s.close(); s.closeAllConnections(); });
  return web;
}

module.exports = { startWeb, listen };
