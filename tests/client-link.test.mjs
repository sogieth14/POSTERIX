// Run: node tests/client-link.test.mjs
// Checks private client links: what a client can see, who can manage links,
// turning links off, and answers landing in the workspace.
import assert from 'node:assert/strict';
import { handleApi } from '../lib/api.js';
import { clientView } from '../lib/client-link.js';

const mem = new Map();
const locks = [];
const store = {
  get: async (k) => (mem.has(k) ? mem.get(k) : null),
  put: async (k, v) => { if (v === '') mem.delete(k); else mem.set(k, v); },
  lock: async (name, fn) => { locks.push(name); return fn(); }
};
const BASE = 'http://localhost:8080';
const OFF = {};
const LOGINS = { POSTERIX_EMAIL_LINK_DEV: '1' };
const KEY = 'team-secret-agency';

async function call(path, { body, cookie, env, method, origin } = {}) {
  const headers = { origin: origin || BASE };
  if (cookie) headers.cookie = cookie;
  const m = method || (body === undefined ? 'GET' : 'POST');
  const res = await handleApi(new Request(BASE + path, { method: m, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' }), store, env || OFF);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not json */ }
  return { status: res.status, json, text, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok - ' + name); };

const T = '2026-12-21T10:00:00.000Z';
const at = { createdAt: T, updatedAt: T };
const appr = (id, clientId, draftId, content, more) => ({ id, clientId, draftId, content, scheduledDate: '', state: 'waiting', note: '', answeredBy: '', sentAt: T, answeredAt: '', handledAt: '', ...at, ...more });
const workspace = () => ({
  clients: [{ id: 'c1', name: 'Acme', voiceProfile: 'PRIVATE-VOICE', goal: 'PRIVATE-GOAL', tone: 'PRIVATE-TONE', ...at }, { id: 'c2', name: 'OTHER-CLIENT', ...at }],
  leads: [{ id: 'l1', name: 'PRIVATE-LEAD', ...at }],
  outbox: [{ id: 'o1', message: 'PRIVATE-DM', clientId: 'c1', status: 'sent', ...at }],
  campaigns: [{ id: 'k1', clientId: 'c1', brief: 'PRIVATE-CAMPAIGN', ...at }],
  accounts: [{ id: 'a1', handle: 'PRIVATE-ACCOUNT', ...at }],
  promptNotes: 'PRIVATE-NOTES',
  drafts: [
    { id: 'd1', clientId: 'c1', content: 'Post one', status: 'keep', ...at },
    { id: 'd2', clientId: 'c1', content: 'PRIVATE-UNSENT', status: 'review', ...at },
    { id: 'd3', clientId: 'c2', content: 'PRIVATE-OTHER-POST', status: 'keep', ...at },
    { id: 'd4', clientId: 'c1', content: 'Live post', status: 'keep', publishedAt: T, posts: [{ status: 'published', platform: 'bluesky', url: 'https://bsky.app/x', at: T, accountId: 'PRIVATE-ACC', zernioPostId: 'PRIVATE-ID', stats: { likes: 3, source: 'PRIVATE-SOURCE' } }, { status: 'failed', platform: 'threads', error: 'PRIVATE-ERROR' }], ...at },
    { id: 'd5', clientId: 'c1', content: 'New wording', status: 'edit', ...at }
  ],
  approvals: [
    appr('p1', 'c1', 'd1', 'Post one', { scheduledDate: '2026-12-24' }),
    appr('p2', 'c2', 'd3', 'PRIVATE-OTHER-POST'),
    appr('p3', 'c1', 'd5', 'PRIVATE-OLD-WORDING'),
    appr('p4', 'c1', 'gone', 'PRIVATE-DELETED-DRAFT'),
    appr('p5', 'c1', 'd2', 'PRIVATE-TAKEN-BACK', { state: 'withdrawn' })
  ],
  clientResults: [
    { id: 'r1', clientId: 'c1', from: '2026-12-01', to: '2026-12-21', note: 'Good month', numbers: [{ label: 'Followers', value: 1200, previous: 1000 }], ...at },
    { id: 'r2', clientId: 'c2', from: '2026-12-01', to: '2026-12-21', note: 'PRIVATE-OTHER-RESULT', numbers: [], ...at }
  ],
  reports: [
    { id: 'w1', clientId: 'c1', from: '2026-12-14', to: '2026-12-20', text: 'A good week', status: 'approved', ...at },
    { id: 'w2', clientId: 'c1', from: '2026-12-14', to: '2026-12-20', text: 'PRIVATE-UNAPPROVED', status: 'review', ...at },
    { id: 'w3', clientId: 'c2', from: '2026-12-14', to: '2026-12-20', text: 'PRIVATE-OTHER-REPORT', status: 'approved', ...at }
  ]
});
const seed = () => mem.set('workspace:' + KEY, JSON.stringify(workspace()));
const saved = () => JSON.parse(mem.get('workspace:' + KEY));
const team = (action, body, o) => call('/api/client/' + action + '?key=' + KEY, { body, ...o });
const view = (token, o) => call('/api/client/view', { body: { token }, ...o });
const answer = (token, body, o) => call('/api/client/answer', { body: { token, ...body }, ...o });
const tokenOf = (r) => r.json.link.url.split('#')[1];

seed();
let token;
await test('a link is long, random and kept out of the requested address', async () => {
  const r = await team('create', { clientId: 'c1' });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.link.url, /^http:\/\/localhost:8080\/client\.html#[a-f0-9]{48}$/);
  token = tokenOf(r);
  assert.equal(tokenOf(await team('create', { clientId: 'c1' })), token, 'asking again keeps the same link');
  assert.equal((await team('create', { clientId: 'nobody' })).status, 404);
  assert.equal((await team('create', { clientId: 'constructor' })).status, 404);
});

await test('the client sees their own shared things and nothing private', async () => {
  const r = await view(token);
  assert.equal(r.status, 200, r.text);
  assert.doesNotMatch(r.text, /PRIVATE|OTHER-CLIENT/);
  assert.ok(!r.text.includes(KEY), 'the workspace key is never sent');
  assert.deepEqual(r.json.waiting.map((w) => w.id), ['p1']);
  assert.equal(r.json.waiting[0].scheduledDate, '2026-12-24');
  assert.deepEqual(r.json.published.map((p) => p.content), ['Live post']);
  assert.deepEqual(r.json.published[0].stats, { likes: 3 });
  assert.equal(r.json.results.length, 1);
  assert.deepEqual(r.json.reports.map((x) => x.text), ['A good week']);
  assert.deepEqual(Object.keys(r.json).sort(), ['agency', 'answered', 'client', 'ok', 'published', 'reports', 'results', 'waiting']);
});

await test('links that are not web addresses are dropped', () => {
  const ws = workspace();
  ws.drafts[3].posts[0].url = 'javascript:alert(1)';
  assert.equal(clientView(ws, 'c1').published[0].url, '');
});

await test('wrong, empty and odd secrets all get the same answer', async () => {
  const replies = [];
  for (const t of ['', 'x', '0'.repeat(48), null, 42, { a: 1 }, KEY, token.slice(1), token.toUpperCase() + ' ']) replies.push(await view(t));
  replies.forEach((r) => { assert.equal(r.status, 404); assert.equal(r.text, replies[0].text); });
  assert.equal((await call('/api/client/view?token=' + token)).status, 405, 'the secret is not accepted in an address');
});

await test('the team can preview the page without a link, and it leaves no trace', async () => {
  const r = await call('/api/client/preview?key=' + KEY + '&clientId=c2');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.client.name, 'OTHER-CLIENT');
  const same = await call('/api/client/preview?key=' + KEY + '&clientId=c1');
  assert.deepEqual(same.json, (await view(token)).json, 'exactly what the client gets');
  assert.equal((await call('/api/client/preview?key=' + KEY + '&clientId=nobody')).status, 404);
  assert.ok(!mem.has('clientseen:' + KEY + ':c2'), 'a preview does not count as the client looking');
});

await test('changes need a note, and only this client\'s open posts can be answered', async () => {
  assert.equal((await answer(token, { approvalId: 'p1', state: 'changes', note: '  ' })).status, 400);
  assert.equal((await answer(token, { approvalId: 'p1', state: 'withdrawn' })).status, 400);
  for (const id of ['p2', 'p3', 'p4', 'p5', 'zzz', undefined]) {
    assert.equal((await answer(token, { approvalId: id, state: 'approved' })).status, 409, String(id));
  }
  assert.equal(saved().approvals.find((a) => a.id === 'p2').state, 'waiting');
});

await test('an answer lands in the workspace, under the same lock as team saves', async () => {
  locks.length = 0;
  const r = await answer(token, { approvalId: 'p1', state: 'approved', by: ' Dana <b>\n ' });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(locks, ['workspace:' + KEY]);
  const a = saved().approvals.find((x) => x.id === 'p1');
  assert.equal(a.state, 'approved');
  assert.equal(a.answeredBy, 'Dana b');
  assert.ok(a.answeredAt && a.updatedAt === a.answeredAt && !a.handledAt);
  assert.equal(r.json.waiting.length, 0);
  assert.equal(r.json.answered[0].id, 'p1');
});

await test('a stale teammate save cannot wipe the answer', async () => {
  const stale = workspace();
  stale.drafts[0].status = 'edit';
  stale.drafts[0].updatedAt = new Date(Date.now() + 1000).toISOString();
  await call('/api/data?key=' + KEY, { method: 'PUT', body: { data: stale } });
  assert.equal(saved().approvals.find((x) => x.id === 'p1').state, 'approved');
  assert.equal(saved().drafts.find((x) => x.id === 'd1').status, 'edit');
});

await test('the client can change their mind until the team has dealt with it', async () => {
  const r = await answer(token, { approvalId: 'p1', state: 'changes', note: 'Shorter\nplease', by: 'Dana' });
  assert.equal(r.status, 200);
  assert.equal(saved().approvals[0].note, 'Shorter\nplease');
  const ws = saved();
  ws.approvals[0].handledAt = ws.approvals[0].updatedAt = new Date().toISOString();
  mem.set('workspace:' + KEY, JSON.stringify(ws));
  assert.equal((await answer(token, { approvalId: 'p1', state: 'approved' })).status, 409);
});

await test('replacing a link closes the old one', async () => {
  const next = tokenOf(await team('create', { clientId: 'c1', reset: true }));
  assert.notEqual(next, token);
  assert.equal((await view(token)).status, 404);
  assert.equal((await answer(token, { approvalId: 'p1', state: 'approved' })).status, 404);
  assert.equal((await view(next)).status, 200);
  token = next;
});

await test('the team sees when the client last looked, and one link opens one client', async () => {
  const other = tokenOf(await team('create', { clientId: 'c2' }));
  assert.equal((await view(other)).json.client.name, 'OTHER-CLIENT');
  const r = await team('links');
  assert.ok(r.json.links.c1.lastSeenAt);
  assert.equal(Object.keys(r.json.links).length, 2);
});

await test('turning a link off closes it, and deleting the client closes theirs', async () => {
  seed();
  await team('revoke', { clientId: 'c1' });
  assert.equal((await view(token)).status, 404);
  assert.deepEqual(Object.keys((await team('links')).json.links), ['c2']);
  const other = tokenOf(await team('create', { clientId: 'c2' }));
  const ws = saved();
  ws.clients = ws.clients.filter((c) => c.id !== 'c2');
  mem.set('workspace:' + KEY, JSON.stringify(ws));
  assert.equal((await view(other)).status, 404);
  assert.equal((await answer(other, { approvalId: 'p2', state: 'approved' })).status, 404);
  seed();
});

await test('agency name and logo show on the page; unsafe logos are refused', async () => {
  const logo = 'data:image/png;base64,iVBORw0KGgo=';
  for (const bad of ['https://evil.test/x.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,"onerror=', 'data:image/png;base64,' + 'A'.repeat(200001)]) {
    assert.equal((await team('brand', { name: 'x', logo: bad })).status, 400);
  }
  assert.equal((await team('brand', { name: 'North Studio', logo })).status, 200);
  token = tokenOf(await team('create', { clientId: 'c1' }));
  assert.deepEqual((await view(token)).json.agency, { name: 'North Studio', logo });
});

await test('with logins on, only members manage links, while the client needs no account', async () => {
  const on = { env: LOGINS };
  const signIn = async (email) => {
    const start = await call('/api/auth/email', { body: { email }, ...on });
    const t = new URL(start.json.devLink).searchParams.get('token');
    return (await call('/api/auth/verify', { body: { token: t }, ...on })).cookie;
  };
  const owner = await signIn('owner@agency.test');
  const stranger = await signIn('stranger@else.test');
  assert.equal((await call('/api/workspaces/claim', { body: { key: KEY, name: 'North', kind: 'team' }, cookie: owner, ...on })).status, 200);
  for (const action of ['links', 'preview', 'create', 'revoke', 'brand']) {
    const body = action === 'links' || action === 'preview' ? undefined : { clientId: 'c1' };
    assert.equal((await team(action, body, on)).status, 401, action);
    assert.equal((await team(action, body, { ...on, cookie: stranger })).status, 403, action);
  }
  assert.equal((await team('links', undefined, { ...on, cookie: owner })).status, 200);
  assert.equal((await view(token, on)).status, 200);
  assert.equal((await answer(token, { approvalId: 'p1', state: 'approved' }, on)).status, 200);
  assert.equal((await answer(token, { approvalId: 'p1', state: 'approved' }, { ...on, origin: 'https://evil.test' })).status, 403);
  assert.equal((await call('/api/data?key=' + KEY, on)).status, 401, 'a client link never opens the workspace itself');
});

console.log('\n' + passed + ' tests passed');
