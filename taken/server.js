// Takenlijst sync-server: serveert de web-app en bewaart de taken in een JSON-bestand.
// Geen externe packages nodig (alleen Node.js).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Instellingen: omgevingsvariabelen (Docker/Synology) of /data/options.json (Home Assistant-add-on)
let opts = {};
try { opts = JSON.parse(fs.readFileSync('/data/options.json', 'utf8')); } catch (e) {}
const PORT = Number(process.env.PORT || 8080);
const TOKEN = process.env.TOKEN || opts.token || '';
const DATA_DIR = process.env.DATA_DIR || opts.data_dir || path.join(__dirname, 'data');
const FILE = path.join(DATA_DIR, 'todos.json');
const WEB = path.join(__dirname, 'web');
const TOMBSTONE_DAYS = 30;

if (!TOKEN || TOKEN.length < 8) {
  console.error('Stel een TOKEN in (minimaal 8 tekens) via de omgevingsvariabele TOKEN.');
  process.exit(1);
}

fs.mkdirSync(DATA_DIR, { recursive: true });
let db = { rev: 0, todos: {} };
try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { /* nieuw bestand */ }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, FILE);
  }, 200);
}

function purge() {
  const limit = Date.now() - TOMBSTONE_DAYS * 864e5;
  for (const [id, t] of Object.entries(db.todos)) {
    if (t.deleted && t.updatedAt < limit) delete db.todos[id];
  }
  save();
}
purge();
setInterval(purge, 864e5);

// Live-updates via Server-Sent Events
const clients = new Set();
function broadcast() {
  for (const res of clients) res.write(`event: change\ndata: ${db.rev}\n\n`);
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000);

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function authorized(req, url) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('token');
  return t && safeEqual(t, TOKEN);
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const FIELDS = ['text', 'done', 'important', 'due', 'createdAt', 'updatedAt', 'deleted', 'doneAt'];
function clean(item) {
  if (!item || typeof item.id !== 'string' || item.id.length > 64) return null;
  const out = { id: item.id };
  for (const f of FIELDS) if (f in item) out[f] = item[f];
  out.text = String(out.text || '').slice(0, 2000);
  out.updatedAt = Number(out.updatedAt) || Date.now();
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 2e6) { reject(new Error('te groot')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/ping') return json(res, 200, { ok: true });
    if (!authorized(req, url)) return json(res, 401, { error: 'Ongeldige code' });

    if (url.pathname === '/api/sync' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req) || '{}');
        const since = Number(body.since) || 0;
        let changed = false;
        for (const raw of Array.isArray(body.changes) ? body.changes : []) {
          const item = clean(raw); if (!item) continue;
          const cur = db.todos[item.id];
          if (!cur || item.updatedAt >= cur.updatedAt) {
            item.rev = ++db.rev;
            db.todos[item.id] = item;
            changed = true;
          }
        }
        if (changed) { save(); broadcast(); }
        const items = Object.values(db.todos).filter(t => t.rev > since);
        return json(res, 200, { rev: db.rev, items });
      } catch (e) {
        return json(res, 400, { error: 'Ongeldig verzoek' });
      }
    }

    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`event: change\ndata: ${db.rev}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    return json(res, 404, { error: 'Niet gevonden' });
  }

  // Statische bestanden van de web-app
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(WEB, p));
  if (!file.startsWith(WEB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Niet gevonden'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

server.listen(PORT, () => console.log(`Takenlijst draait op poort ${PORT}`));
