/**
 * Posterix local server (Step 3/4 - sync + sender queue)
 * No dependencies. Run: node server.js
 * Then open: http://localhost:8080/posterix.html
 *
 * Provides:
 * - Static file serving for the Posterix app
 * - Sync API: GET/PUT /api/data?key=YOUR_KEY
 * - Sender queue API (for local agent/sender page):
 *    GET  /api/send-queue?key=YOUR_KEY   -> approved messages
 *    POST /api/outbox/update?key=YOUR_KEY { id, status, sendError? } -> update one message
 *
 * This enables phone + laptop sync on the same network.
 * For internet sync, host this behind HTTPS.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = process.env.PORT || 8080;
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon'
};

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(status, { 'Content-Length': buf.length, ...headers });
  res.end(buf);
}

function keyFileFor(key) {
  const safe = String(key || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(ROOT, `posterix-data-${safe}.json`);
}

function readJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    return null;
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/posterix.html' : pathname;
  const safe = path.normalize(rel).replace(/^([.][.][/\\])+/, '');
  const filePath = path.join(ROOT, safe);
  if (!filePath.startsWith(ROOT)) return send(res, 403, 'Forbidden');

  // Never serve saved workspace files over HTTP.
  if (path.basename(filePath).startsWith('posterix-data-')) {
    return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  fs.readFile(filePath, (err, buf) => {
    if (err) {
      return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    send(res, 200, buf, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; if (body.length > 5 * 1024 * 1024) { req.destroy(); reject(new Error('too large')); } });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,PUT,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
  if (req.method === 'OPTIONS') {
    return send(res, 204, '', cors);
  }

  if (pathname === '/api/data') {
    const key = url.searchParams.get('key') || 'default';
    const file = keyFileFor(key);

    if (req.method === 'GET') {
      const data = readJson(file);
      return send(res, 200, JSON.stringify({ ok: true, data }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
    }

    if (req.method === 'PUT' || req.method === 'POST') {
      try {
        const body = await readBody(req);
        const parsed = JSON.parse(body || '{}');
        const data = parsed.data !== undefined ? parsed.data : parsed;
        if (!data || typeof data !== 'object') throw new Error('Invalid data');
        writeJson(file, data);
        return send(res, 200, JSON.stringify({ ok: true }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
      } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Invalid JSON.' }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
      }
    }

    return send(res, 405, JSON.stringify({ ok: false, error: 'Method not allowed' }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
  }

  if (pathname === '/api/send-queue') {
    const key = url.searchParams.get('key') || 'default';
    const file = keyFileFor(key);
    const data = readJson(file) || {};
    const outbox = Array.isArray(data.outbox) ? data.outbox : [];
    const accounts = Array.isArray(data.accounts) ? data.accounts : [];
    const queued = outbox.filter((m) => m && ['approved', 'sending', 'failed'].includes(m.status)).map((m) => {
      const account = accounts.find((a) => a.id === m.accountId) || null;
      return { ...m, account };
    });
    return send(res, 200, JSON.stringify({ ok: true, items: queued, count: queued.length }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
  }

  if (pathname === '/api/outbox/update') {
    if (req.method !== 'POST') {
      return send(res, 405, JSON.stringify({ ok: false, error: 'Method not allowed' }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
    }
    try {
      const key = url.searchParams.get('key') || 'default';
      const file = keyFileFor(key);
      const body = await readBody(req);
      const payload = JSON.parse(body || '{}');
      const data = readJson(file);
      if (!data || typeof data !== 'object') return send(res, 404, JSON.stringify({ ok: false, error: 'No data found for this workspace key.' }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
      const outbox = Array.isArray(data.outbox) ? data.outbox : [];
      const item = outbox.find((m) => m && m.id === payload.id);
      if (!item) return send(res, 404, JSON.stringify({ ok: false, error: 'Message not found.' }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });

      const allowed = ['draft', 'approved', 'sending', 'sent', 'failed'];
      if (payload.status && !allowed.includes(payload.status)) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'Invalid status.' }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
      }

      if (payload.status) item.status = payload.status;
      if (payload.sendError !== undefined) item.sendError = String(payload.sendError || '');
      if (item.status === 'sending' || item.status === 'sent') item.sendError = '';
      item.updatedAt = new Date().toISOString();
      if (item.status === 'sent') item.sentAt = item.updatedAt;
      if (item.status === 'approved') item.approvedAt = item.updatedAt;
      if (item.status === 'sending') item.sendRequestedAt = item.updatedAt;
      if (item.status === 'draft') {
        item.approvedAt = '';
        item.sendRequestedAt = '';
      }
      data.outbox = outbox;
      data.syncRevision = (Number(data.syncRevision) || 0) + 1;
      data.updatedAt = new Date().toISOString();
      writeJson(file, data);
      return send(res, 200, JSON.stringify({ ok: true, item }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
    } catch (e) {
      return send(res, 400, JSON.stringify({ ok: false, error: 'Invalid request.' }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
    }
  }

  if (pathname === '/api/health') {
    return send(res, 200, JSON.stringify({ ok: true, app: 'posterix' }), { 'Content-Type': 'application/json; charset=utf-8', ...cors });
  }

  return serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`Posterix running at http://localhost:${PORT}/posterix.html`);
  console.log(`Sender queue:  http://localhost:${PORT}/sender.html?key=YOUR_KEY`);
  console.log(`Sync API:      http://localhost:${PORT}/api/data?key=YOUR_KEY`);
});
