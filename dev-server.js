/* Local test server: node dev-server.js  →  http://localhost:3000
   Serves the game and runs /api/game with an in-memory store (no Redis needed).
   Open two browser windows (one incognito) to play yourself online. */
const http = require('http'), fs = require('fs'), path = require('path');
const api = require('./api/game.js');
const ROOT = __dirname, PORT = process.env.PORT || 3000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

http.createServer((req, res) => {
  if (req.url.startsWith('/api/game')) {
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => { try { req.body = JSON.parse(body || '{}'); } catch (e) { req.body = {}; } api(req, res); });
    return;
  }
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT + path.sep) || file.includes(path.sep + 'api' + path.sep)) { res.statusCode = 404; return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(data);
  });
}).listen(PORT, () => console.log('Kammul Paara running on http://localhost:' + PORT));
