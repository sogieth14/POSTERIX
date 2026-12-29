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
  clientMessages: [
    { id: 'm1', clientId: 'c2', kind: 'request', from: 'client', text: 'PRIVATE-OTHER-REQUEST', ...at },
    { id: 'm2', clientId: 'c2', kind: 'comment', from: 'client', draftId: 'd1', text: 'PRIVATE-OTHER-COMMENT', ...at }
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
  assert.deepEqual(Object.keys(r.json).sort(), ['accounts', 'agency', 'answered', 'client', 'ok', 'outreach', 'published', 'reports', 'requests', 'results', 'uploads', 'waiting']);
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

const send = (token, body, o) => call('/api/client/send', { body: { token, ...body }, ...o });
const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('not really a photo').toString('base64');

await test('a comment joins its post, reaches the team, and stays when a new version is sent', async () => {
  seed();
  for (const id of ['p2', 'p5', 'zzz']) assert.equal((await send(token, { kind: 'comment', approvalId: id, text: 'Hi' })).status, 409, id);
  assert.equal((await send(token, { kind: 'comment', approvalId: 'p1', text: '  ' })).status, 400);
  const r = await send(token, { kind: 'comment', approvalId: 'p1', text: 'Love this', by: 'Dana' });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.waiting[0].comments.map((c) => [c.from, c.by, c.text]), [['client', 'Dana', 'Love this']]);
  const m = saved().clientMessages.at(-1);
  assert.equal(m.draftId, 'd1');
  assert.equal(m.handledAt, '');
  const ws = saved();
  ws.approvals[0].state = 'withdrawn';
  ws.approvals.push(appr('p9', 'c1', 'd1', 'Post one'));
  mem.set('workspace:' + KEY, JSON.stringify(ws));
  assert.equal((await view(token)).json.waiting[0].comments.length, 1);
});

await test('a request carries a link, a day and the client\'s own files, and shows how far it got', async () => {
  seed();
  assert.equal((await send(token, { kind: 'request' })).status, 400);
  assert.equal((await send(token, { kind: 'request', text: 'x', link: 'javascript:alert(1)' })).status, 400);
  const up = await call('/api/client/upload', { body: { token, name: '../../Team <b>.jpg', data: PHOTO } });
  assert.equal(up.status, 200, up.text);
  assert.ok(!/[<>/]/.test(up.json.file.name));
  const r = await send(token, { kind: 'request', text: 'Launch post', link: 'drive.google.com/x', wantedBy: '2026-12-30', files: [up.json.file.id, 'made-up'] });
  assert.equal(r.status, 200, r.text);
  const mine = r.json.requests[0];
  assert.deepEqual([mine.state, mine.link, mine.wantedBy, mine.files.length], ['sent', 'https://drive.google.com/x', '2026-12-30', 1]);
  const ws = saved();
  const item = ws.clientMessages.at(-1);
  item.draftId = 'd2';
  ws.clientMessages.push({ id: 'm9', clientId: 'c1', kind: 'reply', parentId: item.id, from: 'team', by: 'North', text: 'On it', ...at });
  mem.set('workspace:' + KEY, JSON.stringify(ws));
  const later = (await view(token));
  assert.equal(later.json.requests[0].state, 'making');
  assert.equal(later.json.requests[0].replies[0].text, 'On it');
  assert.doesNotMatch(later.text, /PRIVATE/, 'the draft made from it stays private');
  assert.equal((await send(token, { kind: 'reply', parentId: 'm1', text: 'x' })).status, 409, 'not on another client\'s request');
  // The file opens for this team only, and never for another client's request.
  const file = await handleApi(new Request(BASE + '/api/client/file?key=' + KEY + '&id=' + up.json.file.id), store, OFF);
  assert.equal(file.headers.get('content-type'), 'image/jpeg');
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await file.text(), 'not really a photo');
  assert.equal((await call('/api/client/file?key=another-team&id=' + up.json.file.id)).status, 404);
  const other = tokenOf(await team('create', { clientId: 'c2' }));
  assert.equal((await send(other, { kind: 'request', text: 'x', files: [up.json.file.id] })).json.requests[0].files.length, 0);
});

await test('without file storage only photos are taken, and there is a daily limit', async () => {
  assert.equal((await view(token)).json.uploads.kinds, 'photos');
  for (const data of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', '', null]) {
    assert.equal((await call('/api/client/upload', { body: { token, name: 'x.jpg', data } })).status, 400);
  }
  assert.equal((await call('/api/client/upload', { body: { token: 'nope', name: 'x.jpg', data: PHOTO } })).status, 404);
  let last;
  for (let i = 0; i < 60; i += 1) last = await send(token, { kind: 'comment', approvalId: 'p1', text: 'n' + i });
  assert.equal(last.status, 429);
  mem.delete('clientsent:' + KEY + ':c1');
});

await test('with file storage on, the client gets a one-file upload address and the team a short-lived one', async () => {
  const asked = [];
  const sentBy = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    const ask = JSON.parse(o.body);
    asked.push(ask);
    sentBy.push(new Headers(o.headers).get('authorization'));
    return new Response(JSON.stringify({ delegationToken: Buffer.from(JSON.stringify({ storeId: 'store1', ...ask })).toString('base64url') + '.sig', clientSigningToken: 'k', validUntil: Date.now() + 3600000 }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const env = { BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_store1_secret' };
    assert.equal((await view(token, { env })).json.uploads.kinds, 'all');
    const up = (body) => call('/api/client/upload', { body: { token, ...body }, env });
    assert.equal((await up({ name: 'page.html', size: 10 })).status, 400);
    assert.equal((await up({ name: 'clip.mp4', size: 201 * 1024 * 1024 })).status, 400);
    const ok = await up({ name: 'clip.mp4', size: 150 * 1024 * 1024 });
    assert.equal(ok.status, 200, ok.text);
    assert.ok(!ok.text.includes('vercel_blob_rw_store1_secret') && !ok.text.includes(KEY));
    const to = new URL(ok.json.uploadUrl);
    assert.equal(to.searchParams.get('pathname'), 'client/' + ok.json.file.id + '.mp4');
    assert.deepEqual([asked[0].operations, asked[0].maximumSizeInBytes], [['put'], 150 * 1024 * 1024]);
    const open = await handleApi(new Request(BASE + '/api/client/file?key=' + KEY + '&id=' + ok.json.file.id), store, env);
    assert.equal(open.status, 302);
    assert.match(open.headers.get('location'), /private\.blob\.vercel-storage\.com\/client\//);
    assert.equal((await call('/api/client/file?key=another-team&id=' + ok.json.file.id, { env })).status, 404);
    // A client can't fill the shared free space.
    assert.equal((await up({ name: 'b.mp4', size: 190 * 1024 * 1024 })).status, 200);
    assert.equal((await up({ name: 'c.mp4', size: 190 * 1024 * 1024 })).status, 400);

    // Connected the way Vercel's dashboard does it: a store id and Vercel's own short-lived pass, no fixed token.
    const id = ok.json.file.id;
    const openFile = (e) => handleApi(new Request(BASE + '/api/client/file?key=' + KEY + '&id=' + id), store, e);
    const byId = { BLOB_STORE_ID: 'store_abc' };
    const pass = ['h', Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600 })).toString('base64url'), 's'].join('.');
    process.env.VERCEL_OIDC_TOKEN = pass;
    try {
      assert.equal((await view(token, { env: byId })).json.uploads.kinds, 'all');
      assert.equal((await openFile(byId)).status, 302);
      assert.equal(sentBy.at(-1), 'Bearer ' + pass);
    } finally { delete process.env.VERCEL_OIDC_TOKEN; }

    // The month's free downloads and uploads both stop before Vercel would close the store.
    const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    mem.set('clientfiles:out', JSON.stringify({ [day(2)]: 8100 * 1024 * 1024 }));
    assert.equal((await openFile(env)).status, 429);
    assert.equal((await openFile({ ...env, POSTERIX_FILES_LIMIT_MB: '5000' })).status, 302, 'a paid plan has no monthly stop');
    mem.set('clientfiles:out', JSON.stringify({ [day(35)]: 8100 * 1024 * 1024 }));
    assert.equal((await openFile(env)).status, 302, 'last month no longer counts');
    const sent = (n, daysAgo) => Array.from({ length: n }, (_, i) => ({ id: 'f' + i, key: 'k', clientId: 'x', size: 1, until: new Date(Date.now() + (60 - daysAgo) * 864e5).toISOString() }));
    mem.set('clientfiles:blob', JSON.stringify(sent(900, 3)));
    assert.equal((await up({ name: 'd.mp4', size: 10 })).status, 400);
    mem.set('clientfiles:blob', JSON.stringify(sent(900, 40)));
    assert.equal((await up({ name: 'd.mp4', size: 10 })).status, 200);
  } finally { globalThis.fetch = real; }
});

await test('the client sees their own accounts, never competitors', async () => {
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  mem.set('results:' + KEY + ':c1', JSON.stringify({
    profiles: [{ id: 'x1', kind: 'own', platform: 'linkedin', handle: 'acme' }, { id: 'x2', kind: 'competitor', platform: 'linkedin', handle: 'PRIVATE-RIVAL' }],
    followers: { x1: { [day(20)]: 1000, [day(1)]: 1100 }, x2: { [day(1)]: 5 } }, topics: 'PRIVATE-TOPICS',
    posts: { x2: [{ id: 'saved:1', at: new Date(Date.now() - 864e5).toISOString(), text: 'PRIVATE-SAVED', likes: 9 }] },
    read: { days: 30, summary: 'PRIVATE-READ' }, rivalRead: { days: 30, summary: 'PRIVATE-RIVAL-READ' }
  }));
  const r = await view(token);
  assert.doesNotMatch(r.text, /PRIVATE/);
  assert.equal(r.json.accounts.length, 1);
  assert.equal(r.json.accounts[0].platform, 'LinkedIn');
  assert.equal(r.json.accounts[0].ranges[30].followers, 1100);
  assert.equal(r.json.accounts[0].ranges[30].lines.followers.length, 2);
});

await test('a busy account says from when its posts are known', async () => {
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const key = 'results:' + KEY + ':c1', before = mem.get(key);
  mem.set(key, JSON.stringify({
    profiles: [{ id: 'x1', kind: 'own', platform: 'linkedin', handle: 'acme' }],
    followers: { x1: { [day(1)]: 1100 } }, cover: { x1: { from: day(9), to: day(0) } },
    posts: { x1: [{ id: 'p', at: new Date(Date.now() - 2 * 864e5).toISOString(), text: 'Hi', likes: 4 }] }
  }));
  const [a] = (await view(token)).json.accounts;
  mem.set(key, before);
  assert.equal(a.ranges[30].partialFrom, day(9));
  assert.equal(a.ranges[7].partialFrom, '');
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
  for (const action of ['links', 'preview', 'file', 'create', 'revoke', 'brand', 'outreach']) {
    const body = ['links', 'preview', 'file'].includes(action) ? undefined : { clientId: 'c1' };
    assert.equal((await team(action, body, on)).status, 401, action);
    assert.equal((await team(action, body, { ...on, cookie: stranger })).status, 403, action);
  }
  assert.equal((await team('links', undefined, { ...on, cookie: owner })).status, 200);
  assert.equal((await view(token, on)).status, 200);
  assert.equal((await answer(token, { approvalId: 'p1', state: 'approved' }, on)).status, 200);
  assert.equal((await answer(token, { approvalId: 'p1', state: 'approved' }, { ...on, origin: 'https://evil.test' })).status, 403);
  assert.equal((await call('/api/data?key=' + KEY, on)).status, 401, 'a client link never opens the workspace itself');
});

// ---------- outreach on the client's page ----------
const OUT_KEY = 'team-secret-outreach';
const NOW = Date.now();
const ago = (days) => new Date(NOW - days * 864e5).toISOString();
const dm = (id, leadId, status, message, more) => ({ id, leadId, status, message, channel: 'X DM', recipient: 'PRIVATE-HANDLE', accountId: '', subject: 'PRIVATE-SUBJECT', sentAt: status === 'sent' ? ago(2) : '', repliedAt: '', bouncedAt: '', ...at, ...more });
const outreachWorkspace = () => ({
  ...workspace(),
  leadLists: [
    { id: 'g1', name: 'PRIVATE-LIST', signal: 'PRIVATE-SIGNAL', offer: 'PRIVATE-OFFER', opener: 'PRIVATE-OPENER', ...at },
    { id: 'g2', name: 'PRIVATE-AGENCY-LIST', ...at },
    { id: 'g3', name: 'PRIVATE-OTHER-LIST', ...at }
  ],
  leads: [
    { id: 'l1', listId: 'g1', name: 'Ada Bell', company: 'Bell Bikes', role: 'Founder', platform: 'X (Twitter)', handle: 'PRIVATE-HANDLE', email: 'PRIVATE@mail.test', website: 'PRIVATE-SITE', signal: 'PRIVATE-SIG', detail: 'PRIVATE-DETAIL', notes: 'PRIVATE-NOTE', dmDraft: 'PRIVATE-DMDRAFT', stage: 'replied', ...at },
    { id: 'l2', listId: 'g1', name: 'Cal Dow', company: '', platform: 'LinkedIn', stage: 'warm', ...at },
    { id: 'l3', listId: 'g1', name: 'PRIVATE-NOT-CONTACTED', stage: 'new', dmDraft: 'PRIVATE-READY', ...at },
    { id: 'l4', listId: 'g1', name: 'PRIVATE.PERSON@mail.test', platform: 'Email', stage: 'won', ...at },
    { id: 'l5', listId: 'g1', name: 'PRIVATE-BOUNCED', stage: 'new', ...at },
    { id: 'l6', listId: 'g2', name: 'PRIVATE-AGENCY-LEAD', stage: 'replied', ...at },
    { id: 'l7', listId: 'g3', name: 'PRIVATE-OTHER-CLIENTS-LEAD', stage: 'won', ...at },
    { id: 'l8', listId: '', name: 'PRIVATE-NO-LIST', stage: 'won', ...at }
  ],
  outbox: [
    dm('o1', 'l1', 'sent', 'Hi Ada, loved the shop.', { repliedAt: ago(1), sentAt: ago(40), sentFrom: 'PRIVATE-FROM', gmailThreadId: 'PRIVATE-THREAD' }),
    dm('o2', 'l1', 'sent', 'Following up, Ada.', { followUpOf: 'o1' }),
    dm('o3', 'l1', 'draft', 'PRIVATE-UNSENT-DM'),
    dm('o4', 'l1', 'approved', 'PRIVATE-APPROVED-DM'),
    dm('o5', 'l1', 'failed', 'PRIVATE-FAILED-DM'),
    dm('o6', 'l1', 'sending', 'PRIVATE-SENDING-DM'),
    dm('o7', 'l4', 'sent', 'Hello there.', { channel: 'Email' }),
    dm('o8', 'l5', 'sent', 'PRIVATE-BOUNCED-DM', { bouncedAt: T }),
    dm('o9', 'l6', 'sent', 'PRIVATE-AGENCY-DM'),
    dm('o10', 'l7', 'sent', 'PRIVATE-OTHER-DM'),
    dm('o11', 'l8', 'sent', 'PRIVATE-NOLIST-DM'),
    dm('o12', '', 'sent', 'PRIVATE-NOBODY-DM', { clientId: 'c1' }),
    dm('o13', 'gone', 'sent', 'PRIVATE-DELETED-LEAD-DM')
  ]
});
const FULL = { show: 'full', lists: ['g1'] };
const TOTALS = { people: 3, sent: 3, replied: 2, won: 1, sentRecent: 2, repliedRecent: 1 };

await test('Outreach is off until someone turns it on', () => {
  const ws = outreachWorkspace();
  [undefined, null, {}, { show: 'off', lists: ['g1'] }, { show: 'FULL', lists: ['g1'] }, { show: true, lists: ['g1'] }, { lists: ['g1'] }].forEach((o) => {
    const v = clientView(ws, 'c1', o);
    assert.equal(v.outreach, null);
    assert.ok(!/PRIVATE|Ada|Bell/.test(JSON.stringify(v)));
  });
});
await test('Outreach with no list chosen shows nothing', () => {
  [[], ['deleted-list'], ['']].forEach((lists) => assert.equal(clientView(outreachWorkspace(), 'c1', { show: 'full', lists }).outreach, null));
});
await test('Totals only: numbers, and not one name or message', () => {
  const v = clientView(outreachWorkspace(), 'c1', { show: 'totals', lists: ['g1'] });
  assert.deepEqual(v.outreach, { totals: TOTALS });
  assert.ok(!/Ada|Bell|Cal|Hello|loved|PRIVATE/.test(JSON.stringify(v)));
});
await test('The outreach itself: people contacted and messages sent, nothing private', () => {
  const v = clientView(outreachWorkspace(), 'c1', FULL);
  assert.deepEqual(v.outreach.totals, TOTALS);
  assert.deepEqual(v.outreach.people.map((p) => [p.name, p.company, p.platform, p.state]), [
    ['Ada Bell', 'Bell Bikes', 'X (Twitter)', 'replied'], ['', '', 'Email', 'won'], ['Cal Dow', '', 'LinkedIn', 'contacted']
  ]);
  assert.deepEqual(v.outreach.people[0].messages.map((m) => m.text), ['Hi Ada, loved the shop.', 'Following up, Ada.']);
  assert.deepEqual(Object.keys(v.outreach.people[0]).sort(), ['at', 'company', 'messages', 'name', 'platform', 'state']);
  assert.deepEqual(Object.keys(v.outreach.people[0].messages[0]).sort(), ['at', 'text']);
  assert.ok(!/PRIVATE/.test(JSON.stringify(v)), JSON.stringify(v).match(/.{30}PRIVATE.{20}/));
});
await test('A long list is cut to the latest people, and the totals still count everyone', () => {
  const ws = outreachWorkspace();
  ws.leads = Array.from({ length: 150 }, (_, i) => ({ id: 'n' + i, listId: 'g1', name: 'P' + i, stage: 'warm', ...at }));
  ws.outbox = ws.leads.map((l, i) => dm('m' + i, l.id, 'sent', 'Hi', { sentAt: ago(i / 10) }));
  const o = clientView(ws, 'c1', FULL).outreach;
  assert.equal(o.people.length, 100);
  assert.equal(o.people[0].name, 'P0');
  assert.equal(o.totals.people, 150);
});

await call('/api/data?key=' + OUT_KEY, { method: 'PUT', body: { data: outreachWorkspace() } });
const setOutreach = (body, key = OUT_KEY, o = {}) => call('/api/client/outreach?key=' + key, { body, ...o });
const linkOf = async (clientId) => (await call('/api/client/create?key=' + OUT_KEY, { body: { clientId } })).json.link.url.split('#')[1];
const see = async (token) => (await call('/api/client/view', { body: { token } })).json;
const c1 = await linkOf('c1');
const c2 = await linkOf('c2');

await test('A new link shows no outreach', async () => {
  assert.equal((await see(c1)).outreach, null);
  assert.deepEqual((await call('/api/client/links?key=' + OUT_KEY)).json.outreach, {});
});
await test('The team switches it, and the open page follows straight away', async () => {
  const r = await setOutreach({ clientId: 'c1', show: 'totals', lists: ['g1', 'made-up'] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.outreach, { show: 'totals', lists: ['g1'] });
  assert.deepEqual((await see(c1)).outreach, { totals: TOTALS });
  await setOutreach({ clientId: 'c1', show: 'full', lists: ['g1'] });
  assert.equal((await see(c1)).outreach.people.length, 3);
  assert.equal((await call('/api/client/preview?clientId=c1&key=' + OUT_KEY)).json.outreach.people.length, 3);
  assert.deepEqual((await call('/api/client/links?key=' + OUT_KEY)).json.outreach, { c1: { show: 'full', lists: ['g1'] } });
  await setOutreach({ clientId: 'c1', show: 'off', lists: ['g1'] });
  assert.ok(!/Ada|loved/.test(JSON.stringify(await see(c1))));
});
await test("Another client's page never changes", async () => {
  await setOutreach({ clientId: 'c1', show: 'full', lists: ['g1'] });
  assert.equal((await see(c2)).outreach, null);
});
await test('A list belongs to one client only', async () => {
  const r = await setOutreach({ clientId: 'c2', show: 'full', lists: ['g1'] });
  assert.equal(r.status, 409);
  assert.equal((await see(c2)).outreach, null);
  assert.equal((await setOutreach({ clientId: 'c2', show: 'full', lists: ['g3'] })).status, 200);
  assert.ok(!/AGENCY|Ada|loved/.test(JSON.stringify(await see(c2))));
});
await test('Changing the link or the agency name keeps the choice', async () => {
  await call('/api/client/brand?key=' + OUT_KEY, { body: { name: 'Studio', logo: '' } });
  assert.equal((await see(c1)).outreach.people.length, 3);
});
await test('Answering as the client returns the page with the current choice', async () => {
  const r = await call('/api/client/send', { body: { token: c1, kind: 'request', text: 'Hello', by: 'Sam' } });
  assert.equal(r.json.outreach.people.length, 3);
});
await test('Bad outreach requests are refused', async () => {
  assert.equal((await setOutreach({ clientId: 'nobody', show: 'full', lists: ['g1'] })).status, 404);
  assert.equal((await setOutreach({ clientId: 'c1', show: 'everything', lists: ['g1'] })).status, 400);
  assert.equal((await setOutreach({ clientId: 'c1', show: 'full' })).status, 400);
  assert.equal((await call('/api/client/outreach?key=' + OUT_KEY)).status, 405);
  assert.equal((await setOutreach({ clientId: 'c1', show: 'full', lists: ['g1'], token: c1 }, '')).status >= 400, true);
  assert.equal((await setOutreach({ clientId: 'c1', show: 'off', lists: [] }, OUT_KEY, { env: LOGINS })).status, 401);
  assert.equal((await see(c1)).outreach.people.length, 3);
});
await test('Team changes to links wait their turn, so none is lost', async () => {
  locks.length = 0;
  await setOutreach({ clientId: 'c1', show: 'off', lists: ['g1'] });
  assert.ok(locks.includes('clientlinks:' + OUT_KEY));
  locks.length = 0;
  await call('/api/client/brand?key=' + OUT_KEY, { body: { name: 'Studio', logo: '' } });
  assert.ok(locks.includes('clientlinks:' + OUT_KEY));
});

console.log('\n' + passed + ' tests passed');
