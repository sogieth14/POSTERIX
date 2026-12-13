// A tiny stand-in for Google's sign-in and Gmail APIs, for tests only.
// Run: node tests/mock-google.cjs 9090
const http = require('http');
const PORT = Number(process.argv[2] || 9090);
const sent = [];
const threads = {};
let n = 0;
const b64url = (s) => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const idToken = b64url('{"alg":"none"}') + '.' + b64url(JSON.stringify({ email: 'me@agency.test' })) + '.sig';

function body(req) {
  return new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => resolve(b)); });
}
function send(res, status, obj, headers) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...(headers || {}) });
  res.end(obj === undefined ? '' : JSON.stringify(obj));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  if (p === '/o/oauth2/v2/auth') {
    const to = new URL(url.searchParams.get('redirect_uri'));
    to.searchParams.set('code', 'code-1');
    to.searchParams.set('state', url.searchParams.get('state'));
    res.writeHead(302, { Location: to.toString() });
    return res.end();
  }
  if (p === '/token') {
    const form = new URLSearchParams(await body(req));
    if (form.get('grant_type') === 'authorization_code') {
      if (form.get('code') !== 'code-1') return send(res, 400, { error: 'invalid_grant' });
      return send(res, 200, { access_token: 'at-1', expires_in: 3600, refresh_token: 'rt-1', id_token: idToken,
        scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.metadata' });
    }
    return send(res, 200, { access_token: 'at-2', expires_in: 3600 });
  }
  if (p === '/revoke') return send(res, 200, {});
  if (p === '/gmail/v1/users/me/messages/send') {
    if (!/^Bearer at-/.test(req.headers.authorization || '')) return send(res, 401, { error: { message: 'no auth' } });
    const b = JSON.parse(await body(req));
    n += 1;
    const id = 'm' + n;
    const threadId = b.threadId || 't' + n;
    const raw = Buffer.from(b.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    sent.push({ id, threadId, raw });
    (threads[threadId] = threads[threadId] || []).push({ id, internalDate: String(Date.now()), payload: { headers: [{ name: 'From', value: 'me@agency.test' }] } });
    return send(res, 200, { id, threadId });
  }
  let m = p.match(/^\/gmail\/v1\/users\/me\/messages\/([^/]+)$/);
  if (m) return send(res, 200, { id: m[1], payload: { headers: [{ name: 'Message-ID', value: '<' + m[1] + '@mail.test>' }] } });
  m = p.match(/^\/gmail\/v1\/users\/me\/threads\/([^/]+)$/);
  if (m) return send(res, 200, { id: m[1], messages: threads[m[1]] || [] });
  // Test controls
  if (p === '/_sent') return send(res, 200, sent);
  if (p === '/_reply') {
    const t = url.searchParams.get('thread');
    const from = url.searchParams.get('from') || 'Dana <dana@example.com>';
    (threads[t] = threads[t] || []).push({ id: 'r' + Date.now(), internalDate: String(Date.now() + 1000), payload: { headers: [{ name: 'From', value: from }] } });
    return send(res, 200, { ok: true });
  }
  send(res, 404, { error: { message: 'not found' } });
}).listen(PORT, () => console.log('mock google on ' + PORT));
