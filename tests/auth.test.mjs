// Run: node tests/auth.test.mjs
// Checks sign-in (email link + Google), sessions and workspace membership.
import http from 'node:http';
import assert from 'node:assert/strict';
import { handleApi } from '../lib/api.js';

// Stand-in for Google's sign-in.
const b64url = (s) => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let googleEmail = 'owner@agency.test';
const google = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const form = new URLSearchParams(body);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (form.get('code') !== 'good-code') return res.end(JSON.stringify({ error: 'invalid_grant' }));
    res.end(JSON.stringify({ access_token: 'at', id_token: b64url('{}') + '.' + b64url(JSON.stringify({ email: googleEmail, email_verified: true, name: 'Ada Owner' })) + '.sig' }));
  });
});
await new Promise((r) => google.listen(0, r));
const MOCK = 'http://127.0.0.1:' + google.address().port;

const mem = new Map();
const store = {
  get: async (k) => (mem.has(k) ? mem.get(k) : null),
  put: async (k, v) => { if (v === '') mem.delete(k); else mem.set(k, v); }
};
const BASE = 'http://localhost:8080';
const ON = { POSTERIX_EMAIL_LINK_DEV: '1' };
const GOOGLE = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', POSTERIX_GOOGLE_MOCK_BASE: MOCK };

async function call(path, { method, body, cookie, env, origin, form } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (origin !== null) headers.origin = origin || BASE;
  let payload;
  if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const m = method || (payload !== undefined ? 'POST' : 'GET');
  if (m === 'GET') delete headers.origin;
  const res = await handleApi(new Request(BASE + path, { method: m, headers, body: payload, redirect: 'manual' }), store, env || ON);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* html or empty */ }
  return { status: res.status, json, text, headers: res.headers };
}

const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];

async function signInByEmail(email) {
  const start = await call('/api/auth/email', { body: { email } });
  assert.equal(start.status, 200, JSON.stringify(start.json));
  const token = new URL(start.json.devLink).searchParams.get('token');
  const page = await call('/api/auth/verify?token=' + token);
  assert.match(page.text, /<form method="POST"/);
  const done = await call('/api/auth/verify', { form: { token } });
  assert.equal(done.status, 303);
  assert.match(done.headers.get('location'), /signin=ok/);
  return { cookie: cookieOf(done), token };
}

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok - ' + name); };

await test('without a sign-in method, the old invite-code mode keeps working', async () => {
  const r = await call('/api/data?key=legacy-1', { method: 'PUT', body: { data: { clients: [] } }, env: {} });
  assert.equal(r.status, 200);
  const me = await call('/api/auth/me', { env: {} });
  assert.equal(me.json.auth.required, false);
  assert.equal(me.json.user, null);
});

await test('POSTERIX_AUTH=off keeps logins off even with keys set', async () => {
  const r = await call('/api/data?key=legacy-1', { env: { ...GOOGLE, POSTERIX_AUTH: 'off' } });
  assert.equal(r.status, 200);
});

await test('once sign-in is set up, workspace data needs a signed-in member', async () => {
  const r = await call('/api/data?key=legacy-1');
  assert.equal(r.status, 401);
  assert.equal(r.json.code, 'AUTH_REQUIRED');
  for (const p of ['/api/send-queue?key=legacy-1', '/api/google/status?key=legacy-1', '/api/ai/status?key=legacy-1']) {
    assert.equal((await call(p)).status, 401, p);
  }
});

let owner, member;
await test('email link signs in once, and the cookie is HttpOnly', async () => {
  owner = await signInByEmail('Owner@Agency.test');
  const again = await call('/api/auth/verify', { form: { token: owner.token } });
  assert.equal(again.status, 400, 'a link cannot be used twice');
  const me = await call('/api/auth/me', { cookie: owner.cookie });
  assert.equal(me.json.user.email, 'owner@agency.test');
  assert.equal(me.json.auth.required, true);
});

await test('the session cookie is HttpOnly and SameSite', async () => {
  const start = await call('/api/auth/email', { body: { email: 'x@agency.test' } });
  const token = new URL(start.json.devLink).searchParams.get('token');
  const done = await call('/api/auth/verify', { form: { token } });
  assert.match(done.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
});

await test('a workspace made before logins is claimed by the first person who signs in with it', async () => {
  const c = await call('/api/workspaces/claim', { body: { key: 'legacy-1', name: 'My workspace', kind: 'solo' }, cookie: owner.cookie });
  assert.equal(c.status, 200);
  assert.equal(c.json.workspace.role, 'owner');
  const d = await call('/api/data?key=legacy-1', { cookie: owner.cookie });
  assert.equal(d.status, 200);
  assert.ok(d.json.data, 'the old data is still there');
});

await test('someone else cannot claim or open that workspace', async () => {
  member = await signInByEmail('member@agency.test');
  const c = await call('/api/workspaces/claim', { body: { key: 'legacy-1' }, cookie: member.cookie });
  assert.equal(c.status, 403);
  assert.equal(c.json.code, 'OWNED');
  assert.equal((await call('/api/data?key=legacy-1', { cookie: member.cookie })).status, 403);
});

await test('private workspaces have no invite link', async () => {
  const r = await call('/api/workspaces/invite?key=legacy-1', { body: {}, cookie: owner.cookie });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, 'SOLO');
});

let teamKey, inviteCode;
await test('team workspace: create, invite link, join, then both can sync', async () => {
  const t = await call('/api/workspaces/create', { body: { name: 'Studio', kind: 'team' }, cookie: owner.cookie });
  teamKey = t.json.workspace.key;
  assert.match(teamKey, /^team-/);
  const inv = await call('/api/workspaces/invite?key=' + teamKey, { body: {}, cookie: owner.cookie });
  inviteCode = inv.json.code;
  assert.match(inv.json.link, /\/posterix\.html\?join=[a-f0-9]{24}$/);
  assert.equal((await call('/api/data?key=' + teamKey, { cookie: member.cookie })).status, 403, 'not before joining');
  const j = await call('/api/workspaces/join', { body: { code: inviteCode }, cookie: member.cookie });
  assert.equal(j.status, 200);
  assert.equal(j.json.workspace.role, 'member');
  const put = await call('/api/data?key=' + teamKey, { method: 'PUT', body: { data: { clients: [{ id: 'c1', name: 'Acme', updatedAt: new Date().toISOString() }] } }, cookie: member.cookie });
  assert.equal(put.status, 200);
  const get = await call('/api/data?key=' + teamKey, { cookie: owner.cookie });
  assert.equal(get.json.data.clients[0].name, 'Acme');
  const list = await call('/api/workspaces/list', { cookie: member.cookie });
  assert.deepEqual(list.json.workspaces.map((w) => w.key), [teamKey]);
});

await test('members list, and only the owner manages people', async () => {
  const m = await call('/api/workspaces/members?key=' + teamKey, { cookie: member.cookie });
  assert.equal(m.json.members.length, 2);
  assert.equal(m.json.members[0].role, 'owner');
  assert.equal(m.json.canManage, false);
  const ownerId = m.json.members[0].id;
  assert.equal((await call('/api/workspaces/remove?key=' + teamKey, { body: { userId: ownerId }, cookie: member.cookie })).status, 403);
  assert.equal((await call('/api/workspaces/invite?key=' + teamKey, { body: { reset: true }, cookie: member.cookie })).status, 403);
  assert.equal((await call('/api/workspaces/rename?key=' + teamKey, { body: { name: 'X' }, cookie: member.cookie })).status, 403);
});

await test('resetting the invite link stops the old one', async () => {
  const r = await call('/api/workspaces/invite?key=' + teamKey, { body: { reset: true }, cookie: owner.cookie });
  assert.notEqual(r.json.code, inviteCode);
  const late = await signInByEmail('late@agency.test');
  assert.equal((await call('/api/workspaces/join', { body: { code: inviteCode }, cookie: late.cookie })).status, 404);
});

await test('owner removes a member and they lose access straight away', async () => {
  const m = await call('/api/workspaces/members?key=' + teamKey, { cookie: owner.cookie });
  const memberId = m.json.members.find((x) => !x.you).id;
  assert.equal((await call('/api/workspaces/remove?key=' + teamKey, { body: { userId: memberId }, cookie: owner.cookie })).status, 200);
  assert.equal((await call('/api/data?key=' + teamKey, { cookie: member.cookie })).status, 403);
  const list = await call('/api/workspaces/list', { cookie: member.cookie });
  assert.equal(list.json.workspaces.length, 0);
});

await test('changes from other websites are refused', async () => {
  const r = await call('/api/data?key=' + teamKey, { method: 'PUT', body: { data: {} }, cookie: owner.cookie, origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'CROSS_SITE');
});

await test('bad and forged cookies are ignored', async () => {
  assert.equal((await call('/api/data?key=' + teamKey, { cookie: 'px_session=' + 'a'.repeat(64) })).status, 401);
  assert.equal((await call('/api/data?key=' + teamKey, { cookie: 'px_session=../../etc' })).status, 401);
});

await test('sign-in emails are rate limited', async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await call('/api/auth/email', { body: { email: 'spam@agency.test' } });
  assert.equal(last.status, 429);
  assert.equal((await call('/api/auth/email', { body: { email: 'not an email' } })).status, 400);
});

await test('the dev link is never handed out on a real host', async () => {
  const res = await handleApi(new Request('https://posterix.example/api/auth/email', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://posterix.example' }, body: JSON.stringify({ email: 'a@b.co' })
  }), store, { ...ON, RESEND_API_KEY: 'k', POSTERIX_RESEND_BASE: MOCK });
  const body = await res.json();
  assert.equal(body.devLink, undefined);
});

await test('logout ends the session', async () => {
  const r = await call('/api/auth/logout', { body: {}, cookie: owner.cookie });
  assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
  const me = await call('/api/auth/me', { cookie: owner.cookie });
  assert.equal(me.json.user, null);
});

await test('Google sign-in lands on the same account as the email link', async () => {
  const env = { ...GOOGLE };
  const start = await call('/api/auth/google?return=/posterix.html%3Fjoin%3Dabc', { env });
  assert.equal(start.status, 302);
  const to = new URL(start.headers.get('location'));
  assert.equal(to.searchParams.get('scope'), 'openid email profile');
  assert.equal(to.searchParams.get('redirect_uri'), BASE + '/api/google/callback');
  const state = to.searchParams.get('state');
  const back = await call('/api/google/callback?code=good-code&state=' + state, { env });
  assert.equal(back.status, 302);
  assert.equal(back.headers.get('location'), BASE + '/posterix.html?join=abc&signin=ok');
  const me = await call('/api/auth/me', { cookie: cookieOf(back), env });
  assert.equal(me.json.user.email, 'owner@agency.test');
  assert.equal(me.json.user.name, 'Ada Owner');
  assert.ok(me.json.workspaces.find((w) => w.key === 'legacy-1'), 'sees the workspaces from before');
});

await test('Google sign-in refuses a reused state and foreign return addresses', async () => {
  const env = { ...GOOGLE };
  const start = await call('/api/auth/google?return=https://evil.example/x', { env });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const back = await call('/api/google/callback?code=good-code&state=' + state, { env });
  assert.match(back.headers.get('location'), /^http:\/\/localhost:8080\/posterix\.html/);
  const reuse = await call('/api/google/callback?code=good-code&state=' + state, { env });
  assert.ok(!reuse.headers.get('set-cookie'), 'no session from a used state');
});

await test('Gmail connections still use the same callback', async () => {
  const env = { ...GOOGLE };
  const owner2 = cookieOf(await call('/api/google/callback?code=good-code&state=' +
    new URL((await call('/api/auth/google', { env })).headers.get('location')).searchParams.get('state'), { env }));
  const c = await call('/api/google/connect?key=legacy-1', { env, cookie: owner2 });
  assert.equal(c.status, 302);
  const to = new URL(c.headers.get('location'));
  assert.match(to.searchParams.get('scope'), /gmail\.send/);
  const back = await call('/api/google/callback?code=bad&state=' + to.searchParams.get('state'), { env });
  assert.match(back.headers.get('location'), /gmail=error/, 'handled by the Gmail flow, not sign-in');
});

await test('every device is told to open the same workspace', async () => {
  const laptop = await signInByEmail('two@devices.test');
  const phone = await signInByEmail('two@devices.test');
  for (const [key, clients] of [['old-phone', 1], ['old-laptop', 3]]) {
    await call('/api/workspaces/claim', { cookie: laptop.cookie, body: { key, name: 'My workspace', kind: 'solo' } });
    const list = Array.from({ length: clients }, (_, i) => ({ id: key + i, name: key + i, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }));
    await call('/api/data?key=' + key, { method: 'PUT', cookie: laptop.cookie, body: { data: { clients: list, deleted: {} } } });
  }
  let me = (await call('/api/auth/me', { cookie: phone.cookie })).json;
  assert.equal(me.current, 'old-laptop', 'starts with the one holding the most work');
  assert.equal(me.currentChosen, false);
  assert.deepEqual(me.workspaces.map((w) => w.name), ['My workspace', 'My workspace 2']);
  await call('/api/workspaces/open?key=old-phone', { cookie: laptop.cookie, body: {} });
  me = (await call('/api/auth/me', { cookie: phone.cookie })).json;
  assert.equal(me.current, 'old-phone', 'then follows the last one opened, on any device');
  assert.equal(me.currentChosen, true);

  const other = await signInByEmail('stranger@devices.test');
  assert.equal((await call('/api/workspaces/open?key=old-phone', { cookie: other.cookie, body: {} })).status, 403);
  await call('/api/workspaces/claim', { cookie: other.cookie, body: { key: 'strangers', name: 'Mine', kind: 'solo' } });
  assert.equal((await call('/api/workspaces/combine?key=strangers', { cookie: other.cookie, body: { from: 'old-laptop' } })).status, 403, 'nobody can copy a workspace they are not in');

  const r = await call('/api/workspaces/combine?key=old-phone', { cookie: phone.cookie, body: { from: 'old-laptop' } });
  assert.equal(r.json.added, 3);
  assert.equal((await call('/api/data?key=old-phone', { cookie: phone.cookie })).json.data.clients.length, 4);
  assert.equal((await call('/api/data?key=old-laptop', { cookie: phone.cookie })).json.data.clients.length, 3, 'the other one is left as it was');
});

await test('a workspace removed from the account is not brought back by another device', async () => {
  const me = await signInByEmail('leaver@devices.test');
  for (const key of ['keep-me', 'leave-me']) await call('/api/workspaces/claim', { cookie: me.cookie, body: { key, name: key, kind: 'solo' } });
  await call('/api/workspaces/leave?key=leave-me', { cookie: me.cookie, body: {} });
  const again = await call('/api/workspaces/claim', { cookie: me.cookie, body: { key: 'leave-me', name: 'x', kind: 'solo' } });
  assert.equal(again.json.code, 'LEFT');
  assert.deepEqual((await call('/api/auth/me', { cookie: me.cookie })).json.workspaces.map((w) => w.key), ['keep-me']);
});

console.log(passed + ' tests passed');
google.close();
