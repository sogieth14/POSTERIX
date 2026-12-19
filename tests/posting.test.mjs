// Run: node tests/posting.test.mjs
// Checks real posting (Bluesky direct + Zernio) and stats against stand-in servers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { handleApi } from '../lib/api.js';
import { xLength, bskyFacets, estimateCost } from '../lib/posting.js';

const require = createRequire(import.meta.url);
const { start } = require('./mock-social.cjs');
const PORT = 9300 + Math.floor(Math.random() * 500);
const { server, state } = await start(PORT);
const MOCK = 'http://localhost:' + PORT;
const SITE = 'http://posterix.test';
const KEY = 'post-test-ws';

const mem = new Map();
const store = { async get(k) { return mem.has(k) ? mem.get(k) : null; }, async put(k, v) { mem.set(k, v); } };
const baseEnv = { POSTERIX_ZERNIO_MOCK_BASE: MOCK, POSTERIX_BSKY_MOCK_BASE: MOCK, ZERNIO_API_KEY: 'zk_test' };

async function call(method, route, body, env) {
  const url = route.startsWith('http') ? route : SITE + route + (route.includes('?') ? '&' : '?') + 'key=' + KEY;
  const res = await handleApi(new Request(url, { method, body: body ? JSON.stringify(body) : undefined }), store, env || baseEnv);
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* redirect */ }
  return { status: res.status, json, location: res.headers.get('Location') };
}
const workspace = async () => JSON.parse(mem.get('workspace:' + KEY));
async function putDraft(d) {
  const now = new Date().toISOString();
  return call('PUT', '/api/data', { data: { drafts: [{ status: 'review', createdAt: now, updatedAt: now, ...d }] } });
}

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok - ' + name); };

try {
  await test('helpers: X length counts links as 23, facets use byte offsets, cost estimate', () => {
    assert.equal(xLength('hi https://example.com/a/very/long/path'), 3 + 23);
    const f = bskyFacets('ünï https://a.co/x.');
    assert.equal(f[0].features[0].uri, 'https://a.co/x');
    assert.equal(f[0].index.byteStart, Buffer.byteLength('ünï '));
    assert.deepEqual(estimateCost([{ platform: 'twitter' }, { platform: 'bluesky' }], 'see https://a.co'), { xPosts: 1, usd: 0.2, hasLink: true });
  });

  await test('status works with no Zernio key: Bluesky only, X off', async () => {
    const r = await call('GET', '/api/social/status', null, { POSTERIX_BSKY_MOCK_BASE: MOCK });
    assert.equal(r.json.ok, true);
    assert.equal(r.json.providers.zernio, false);
    assert.equal(r.json.providers.bluesky, true);
    assert.equal(r.json.x.posting, false);
    assert.equal(r.json.x.stats, false);
  });

  await test('Bluesky refuses a main password and wrong app passwords', async () => {
    let r = await call('POST', '/api/social/bluesky', { identifier: 'me.bsky.social', appPassword: 'hunter2' });
    assert.equal(r.json.code, 'NOT_APP_PASSWORD');
    r = await call('POST', '/api/social/bluesky', { identifier: 'me.bsky.social', appPassword: 'aaaa-bbbb-cccc-dddd' });
    assert.equal(r.status, 401);
  });

  let bsky;
  await test('Bluesky connects with an app password, which is never returned', async () => {
    const r = await call('POST', '/api/social/bluesky', { identifier: '@me.bsky.social', appPassword: 'abcd-efgh-ijkl-mnop' });
    assert.equal(r.json.ok, true);
    bsky = r.json.account;
    const s = await call('GET', '/api/social/status');
    assert.equal(s.json.accounts.length, 1);
    assert.ok(!JSON.stringify(s.json).includes('abcd-efgh'));
  });

  await test('X connect is blocked while X is off', async () => {
    const r = await call('GET', '/api/social/connect?platform=twitter&return=' + encodeURIComponent(SITE + '/posterix.html'));
    assert.equal(r.status, 302);
    assert.match(r.location, /social=x-off/);
    assert.ok(!state.calls.some((c) => c.path === '/api/v1/connect/twitter'));
  });

  await test('X connect with X on but no card: clear message, nothing connected', async () => {
    const r = await call('GET', '/api/social/connect?platform=twitter', null, { ...baseEnv, POSTERIX_X_POSTING: 'on' });
    assert.match(r.location, /social=x-needs-card/);
    const c = state.calls.find((x) => x.path === '/api/v1/connect/twitter');
    assert.equal(c.query.scopes, 'posting', 'asks X for posting only while paid stats are off');
  });

  let threads;
  await test('Threads connects through Zernio; workspace key never sent to Zernio', async () => {
    const r = await call('GET', '/api/social/connect?platform=threads&return=' + encodeURIComponent(SITE + '/posterix.html'));
    assert.equal(r.status, 302);
    const consent = await fetch(r.location, { redirect: 'manual' });
    const cb = consent.headers.get('location');
    assert.ok(cb.startsWith(SITE + '/api/social/callback?state='));
    const back = await call('GET', cb);
    assert.match(back.location, /social=connected/);
    const s = await call('GET', '/api/social/status');
    threads = s.json.accounts.find((a) => a.platform === 'threads');
    assert.equal(threads.username, 'threads_user');
    assert.ok(!JSON.stringify(state.calls).includes(KEY));
  });

  await test('a reused or forged callback state is refused', async () => {
    const r = await call('GET', SITE + '/api/social/callback?state=' + 'a'.repeat(36) + '&connected=threads');
    assert.match(r.location, /social=expired/);
  });

  await test('the third Zernio account hits the free limit with a plain message', async () => {
    await call('GET', '/api/social/connect?platform=linkedin').then((r) => fetch(r.location, { redirect: 'manual' })).then((c) => call('GET', c.headers.get('location')));
    const r = await call('GET', '/api/social/connect?platform=facebook');
    assert.match(r.location, /social=needs-card/);
  });

  await test('publishing posts to Bluesky and Threads and records links on the draft', async () => {
    await putDraft({ id: 'd1', content: 'Launch day 🚀 details at https://posterix.app/launch' });
    const r = await call('POST', '/api/social/publish', { draftId: 'd1', accountIds: [bsky.id, threads.id] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const ws = await workspace();
    const d = ws.drafts.find((x) => x.id === 'd1');
    assert.equal(d.posts.length, 2);
    assert.ok(d.posts.every((p) => p.status === 'published' && p.url));
    assert.equal(d.status, 'keep');
    assert.ok(d.publishedAt);
    assert.equal(state.bskyPosts[0].record.facets[0].features[0].uri, 'https://posterix.app/launch');
    assert.deepEqual(state.posts[0].body.platforms.map((p) => p.platform), ['threads']);
    assert.equal(state.posts[0].body.publishNow, true);
  });

  await test('too-long posts and skipped drafts are refused before anything is sent', async () => {
    await putDraft({ id: 'd2', content: 'x'.repeat(301) });
    let r = await call('POST', '/api/social/publish', { draftId: 'd2', accountIds: [bsky.id] });
    assert.equal(r.json.code, 'TOO_LONG');
    await putDraft({ id: 'd3', content: 'nope', status: 'skip' });
    r = await call('POST', '/api/social/publish', { draftId: 'd3', accountIds: [bsky.id] });
    assert.equal(r.json.code, 'SKIPPED');
  });

  await test('scheduling goes to Zernio; Bluesky cannot be scheduled yet', async () => {
    await putDraft({ id: 'd4', content: 'Later post' });
    const when = new Date(Date.now() + 3600e3).toISOString();
    let r = await call('POST', '/api/social/publish', { draftId: 'd4', accountIds: [bsky.id], scheduledFor: when });
    assert.equal(r.json.code, 'NO_SCHEDULE');
    r = await call('POST', '/api/social/publish', { draftId: 'd4', accountIds: [threads.id], scheduledFor: when });
    assert.equal(r.json.results[0].status, 'scheduled');
    assert.equal(state.posts[state.posts.length - 1].body.scheduledFor, when);
  });

  await test('X posts need X switched on and an explicit cost confirmation', async () => {
    // Pretend an X account exists (as if the owner added a card and switched X on).
    const conn = JSON.parse(mem.get('social:' + KEY));
    conn.accounts.push({ id: 'z_x1', provider: 'zernio', platform: 'twitter', zernioAccountId: 'x1', username: 'agency' });
    mem.set('social:' + KEY, JSON.stringify(conn));
    state.accounts.push({ _id: 'x1', platform: 'twitter', profileId: conn.zernioProfileId, username: 'agency', isActive: true });
    await putDraft({ id: 'd5', content: 'Read this https://a.co' });
    let r = await call('POST', '/api/social/publish', { draftId: 'd5', accountIds: ['z_x1'] });
    assert.equal(r.json.code, 'X_OFF');
    const xEnv = { ...baseEnv, POSTERIX_X_POSTING: 'on' };
    const before = state.posts.length;
    r = await call('POST', '/api/social/publish', { draftId: 'd5', accountIds: ['z_x1'] }, xEnv);
    assert.equal(r.json.code, 'CONFIRM_COST');
    assert.equal(r.json.cost.usd, 0.2);
    assert.equal(state.posts.length, before, 'nothing sent without confirmation');
    r = await call('POST', '/api/social/publish', { draftId: 'd5', accountIds: ['z_x1'], confirmCost: true }, xEnv);
    assert.equal(r.status, 200);
  });

  await test('stats: Bluesky and Threads are read for free, X is skipped unless paid stats are on', async () => {
    let r = await call('POST', '/api/social/stats', { draftId: 'd1' });
    assert.equal(r.json.updated, 2);
    const d = (await workspace()).drafts.find((x) => x.id === 'd1');
    const b = d.posts.find((p) => p.platform === 'bluesky');
    assert.deepEqual([b.stats.likes, b.stats.shares, b.stats.comments], [12, 3, 4]);
    assert.equal(d.posts.find((p) => p.platform === 'threads').stats.impressions, 1200);
    const reads = state.calls.filter((c) => c.path === '/api/v1/analytics').length;
    r = await call('POST', '/api/social/stats', { draftId: 'd5' });
    assert.deepEqual(r.json.skipped, ['x']);
    assert.equal(state.calls.filter((c) => c.path === '/api/v1/analytics').length, reads, 'no paid X read');
    r = await call('POST', '/api/social/stats', { draftId: 'd1' });
    assert.equal(r.json.updated, 0, 'refreshes at most every 30 minutes');
  });

  await test('daily cap stops posting', async () => {
    await putDraft({ id: 'd6', content: 'cap test' });
    const r = await call('POST', '/api/social/publish', { draftId: 'd6', accountIds: [bsky.id] }, { ...baseEnv, POSTERIX_DAILY_POST_CAP: '2' });
    assert.equal(r.json.code, 'DAILY_CAP');
  });

  await test('a teammate\'s edit made during posting is kept', async () => {
    await putDraft({ id: 'd7', content: 'race test' });
    const origPut = store.put;
    let injected = false;
    store.put = async (k, v) => {
      if (k.startsWith('postcount:') && !injected) {
        injected = true;
        const ws = JSON.parse(mem.get('workspace:' + KEY));
        ws.leads = [{ id: 'L1', name: 'Added meanwhile', updatedAt: new Date().toISOString() }];
        mem.set('workspace:' + KEY, JSON.stringify(ws));
      }
      return origPut(k, v);
    };
    await call('POST', '/api/social/publish', { draftId: 'd7', accountIds: [bsky.id] });
    store.put = origPut;
    assert.equal((await workspace()).leads[0].name, 'Added meanwhile');
  });

  await test('disconnect removes the account on Zernio too, freeing the slot', async () => {
    const r = await call('POST', '/api/social/disconnect', { accountId: threads.id });
    assert.equal(r.json.ok, true);
    assert.ok(state.calls.some((c) => c.method === 'DELETE' && c.path.endsWith(threads.id.slice(2))));
    const s = await call('GET', '/api/social/status');
    assert.ok(!s.json.accounts.some((a) => a.id === threads.id));
  });


  // ---- With real logins switched on ----
  const AUTH = { ...baseEnv, POSTERIX_EMAIL_LINK_DEV: '1' };
  const LOCAL = 'http://localhost:8080';
  async function req(path, { method, body, cookie, origin, form } = {}) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    let payload;
    if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const m = method || (payload !== undefined ? 'POST' : 'GET');
    if (m !== 'GET') headers.origin = origin || LOCAL;
    const res = await handleApi(new Request(LOCAL + path, { method: m, headers, body: payload, redirect: 'manual' }), store, AUTH);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* not json */ }
    return { status: res.status, json, headers: res.headers };
  }
  async function signIn(email) {
    const start = await req('/api/auth/email', { body: { email } });
    const token = new URL(start.json.devLink).searchParams.get('token');
    const done = await req('/api/auth/verify', { form: { token } });
    return (done.headers.get('set-cookie') || '').split(';')[0];
  }

  await test('with logins on, only signed-in members of the workspace can post', async () => {
    const owner = await signIn('owner@agency.test');
    const claim = await req('/api/workspaces/claim', { body: { key: KEY, name: 'Agency', kind: 'team' }, cookie: owner });
    assert.equal(claim.status, 200, JSON.stringify(claim.json));
    assert.equal((await req('/api/social/status?key=' + KEY)).status, 401);
    const stranger = await signIn('stranger@else.test');
    assert.equal((await req('/api/social/status?key=' + KEY, { cookie: stranger })).status, 403);
    let r = await req('/api/social/publish?key=' + KEY, { body: { draftId: 'd7', accountIds: [bsky.id] }, cookie: stranger });
    assert.equal(r.status, 403);
    const s = await req('/api/social/status?key=' + KEY, { cookie: owner });
    assert.equal(s.status, 200);
    assert.ok(s.json.accounts.some((a) => a.id === bsky.id), 'accounts connected before logins are kept');
    await putDraft({ id: 'd8', content: 'Posted by a signed-in owner' });
    r = await req('/api/social/publish?key=' + KEY, { body: { draftId: 'd8', accountIds: [bsky.id] }, cookie: owner });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  });

  await test('with logins on, posting from another website is refused', async () => {
    const owner = await signIn('owner@agency.test');
    const r = await req('/api/social/publish?key=' + KEY, { body: { draftId: 'd8', accountIds: [bsky.id] }, cookie: owner, origin: 'https://evil.example' });
    assert.equal(r.json.code, 'CROSS_SITE');
  });

  await test('with logins on, connecting through Zernio still returns to the app', async () => {
    const owner = await signIn('owner@agency.test');
    state.accounts = state.accounts.filter((a) => a.platform === 'twitter');
    const r = await req('/api/social/connect?key=' + KEY + '&platform=threads&return=' + encodeURIComponent(LOCAL + '/posterix.html'), { cookie: owner });
    assert.equal(r.status, 302);
    const consent = await fetch(r.headers.get('location'), { redirect: 'manual' });
    const back = await req(consent.headers.get('location').replace(LOCAL, ''));
    assert.match(back.headers.get('location'), /social=connected/);
  });

  console.log(`\n${passed} tests passed`);
} finally {
  server.close();
}
