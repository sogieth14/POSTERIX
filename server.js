/**
 * Posterix local server (sync + sender queue). Needs Node 18 or newer.
 * No dependencies. Run: node server.js
 * Then open: http://localhost:8080/posterix.html
 *
 * Provides:
 * - Static file serving for the Posterix app
 * - Sync API: GET/PUT /api/data?key=YOUR_KEY
 * - Sign-in and team membership (/api/auth/*, /api/workspaces/*), turned on
 *   by GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET or RESEND_API_KEY (see LOGINS-SETUP.md)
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
  '.webp': 'image/webp',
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

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/posterix.html' : pathname;
  const safe = path.normalize(rel).replace(/^([.][.][/\\])+/, '');
  const filePath = path.join(ROOT, safe);
  if (!filePath.startsWith(ROOT)) return send(res, 403, 'Forbidden');

  // Never serve saved workspace files over HTTP.
  if (path.basename(filePath).startsWith('posterix-data-') || /^(server|_worker)\.js$/.test(path.basename(filePath)) || safe.replace(/\\/g, '/').startsWith('/lib/')) {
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

// The API lives in lib/api.js (shared with the Cloudflare worker and Vercel).
// Here it is backed by one JSON file per workspace next to this script.
// Other keys (Gmail connection, send counters) get their own "~" file names,
// which a workspace key can never produce.
function fileForStorageKey(storageKey) {
  if (/^workspace:/.test(storageKey)) return keyFileFor(storageKey.replace(/^workspace:/, ''));
  return path.join(ROOT, 'posterix-data-~' + String(storageKey).replace(/[^a-zA-Z0-9_-]/g, '_') + '.json');
}
const fileStore = {
  get: async (storageKey) => {
    const file = fileForStorageKey(storageKey);
    try { return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null; } catch (e) { return null; }
  },
  put: async (storageKey, text) => {
    // Expiry (third argument) is not enforced here; records carry their own expiresAt.
    const file = fileForStorageKey(storageKey);
    if (text === '' || text == null) { try { fs.unlinkSync(file); } catch (e) { /* already gone */ } return; }
    fs.writeFileSync(file, text, 'utf8');
  }
};
const apiModule = import('./lib/api.js');

async function handleApiRequest(req, res, url) {
  const { handleApi } = await apiModule;
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
  // Pass on what sign-in needs: cookies, where the request came from, and the form type.
  const fwd = { 'Content-Type': req.headers['content-type'] || 'application/json', 'X-Forwarded-Host': req.headers.host || url.host };
  ['cookie', 'origin', 'sec-fetch-site', 'authorization', 'accept', 'mcp-protocol-version', 'mcp-method', 'mcp-name'].forEach((name) => { if (req.headers[name]) fwd[name] = req.headers[name]; });
  const request = new Request(url.toString(), { method: req.method, headers: fwd, body, redirect: 'manual' });
  const response = await handleApi(request, fileStore, process.env);
  const headers = {};
  response.headers.forEach((value, name) => { if (name !== 'set-cookie') headers[name] = value; });
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  if (cookies.length) headers['Set-Cookie'] = cookies;
  send(res, response.status, Buffer.from(await response.arrayBuffer()), headers);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/.well-known/oauth-')) {
    try {
      return await handleApiRequest(req, res, url);
    } catch (e) {
      return send(res, 500, JSON.stringify({ ok: false, error: 'Posterix server error.' }), { 'Content-Type': 'application/json; charset=utf-8' });
    }
  }

  return serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`Posterix running at http://localhost:${PORT}/posterix.html`);
  console.log(`Sender queue:  http://localhost:${PORT}/sender.html?key=YOUR_KEY`);
  console.log(`Sync API:      http://localhost:${PORT}/api/data?key=YOUR_KEY`);
});
