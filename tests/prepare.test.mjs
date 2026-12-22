// Run: node tests/prepare.test.mjs
// Checks that the AI prepares the day ahead (lib/prepare.js) against a stand-in Gemini, and never sends or approves.
import http from 'node:http';
import assert from 'node:assert/strict';
import { handleApi } from '../lib/api.js';
import { followUpsToWrite, clientsToDraftFor, weekFacts, lastWeek, numbersMatch, splitPosts } from '../lib/prepare.js';

const calls = [];
let onCall = null;
let reportText = 'We published 1 post, and it has 1,200 views so far.\n\nNext week 1 post is ready to go.';
let status = 200;
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', async () => {
    const parsed = JSON.parse(body || '{}');
    const system = parsed.systemInstruction.parts[0].text;
    calls.push({ system, prompt: parsed.contents[0].parts[0].text });
    if (onCall) await onCall();
    if (status !== 200) { res.writeHead(status); return res.end('{}'); }
    const text = /follow-up to a message/.test(system) ? 'Still happy to cut those 5 clips. Want to see one first?'
      : /weekly update/.test(system) ? reportText
        : 'Post 1: Pricing is a story you tell yourself.\n---\n"Nobody buys the drill, they buy the shelf."\n---\nOne too many posts here.';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }));
  });
});
await new Promise((r) => mock.listen(0, r));

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
const now = Date.now();
const week = lastWeek(now);
const seed = () => ({
  clients: [
    { id: 'c1', name: 'Glow', goal: 'More bookings', voiceProfile: 'Short. Dry. Honest.', updatedAt: iso(now - DAY) },
    { id: 'c2', name: 'Empty', goal: '', voiceProfile: '', updatedAt: iso(now - DAY) }
  ],
  leads: [
    { id: 'l1', name: 'Dana Okafor', stage: 'warm', updatedAt: iso(now - DAY) },
    { id: 'l2', name: 'Won One', stage: 'won', updatedAt: iso(now - DAY) }
  ],
  outbox: [
    { id: 'm1', leadId: 'l1', recipient: '@dana', channel: 'Instagram DM', message: 'Want 5 free clips?', status: 'sent', sentAt: iso(now - 4 * DAY), followUpDays: 3, updatedAt: iso(now - 4 * DAY), createdAt: iso(now - 4 * DAY) },
    { id: 'm2', leadId: 'l2', recipient: '@won', channel: 'X DM', message: 'Hi', status: 'sent', sentAt: iso(now - 4 * DAY), followUpDays: 3, updatedAt: iso(now - 4 * DAY), createdAt: iso(now - 4 * DAY) },
    { id: 'm3', recipient: '@r', channel: 'X DM', message: 'Hi', status: 'sent', sentAt: iso(now - 4 * DAY), followUpDays: 3, repliedAt: iso(now - DAY), updatedAt: iso(now - DAY), createdAt: iso(now - 4 * DAY) },
    { id: 'm4', recipient: '@new', channel: 'X DM', message: 'Hi', status: 'sent', sentAt: iso(now - 1000), followUpDays: 3, updatedAt: iso(now), createdAt: iso(now) }
  ],
  drafts: [
    { id: 'd1', clientId: 'c1', content: 'An older post', status: 'keep', publishedAt: iso(week.from + DAY), posts: [{ stats: { views: 1200 } }], createdAt: iso(week.from), updatedAt: iso(week.from + DAY) },
    { id: 'd2', clientId: 'c1', content: 'A ready post', status: 'keep', createdAt: iso(week.from), updatedAt: iso(week.from) },
    { id: 'd3', clientId: 'c1', content: 'A turned down idea', status: 'skip', createdAt: iso(week.from), updatedAt: iso(week.from) }
  ]
});

const mem = new Map();
const store = { get: async (k) => (mem.has(k) ? mem.get(k) : null), put: async (k, v) => { if (v) mem.set(k, v); else mem.delete(k); } };
const env = { GEMINI_API_KEY: 'g', GEMINI_BASE_URL: 'http://127.0.0.1:' + mock.address().port, POSTERIX_AI_PACE_MS: '0' };
const call = async (path, body, e, headers) => {
  const res = await handleApi(new Request('http://x' + path, body ? { method: 'POST', body: JSON.stringify(body), headers } : { headers }), store, e || env);
  return { status: res.status, body: await res.json() };
};
const read = (ws) => JSON.parse(mem.get('workspace:' + ws));
const fill = (ws, data) => mem.set('workspace:' + ws, JSON.stringify(data));

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok - ' + name); };

await test('picks only follow-ups that are due and still open', () => {
  assert.deepEqual(followUpsToWrite(seed(), now).map((m) => m.id), ['m1']);
  const d = seed(); d.deleted = { ai_fu_m1: iso(now) };
  assert.deepEqual(followUpsToWrite(d, now), []);
});

await test('drafts for clients it knows something about, until their pile is full', () => {
  assert.deepEqual(clientsToDraftFor(seed(), now).map((c) => c.id), ['c1']);
  const d = seed(); d.drafts.forEach((x) => { x.status = 'review'; });
  assert.deepEqual(clientsToDraftFor(d, now), []);
});

await test('week facts are counted, and an empty week has none', () => {
  const d = seed();
  assert.deepEqual(weekFacts(d, d.clients[0], week), ['1 post published', '1200 views on those posts so far', '1 post approved and ready for next week']);
  assert.deepEqual(weekFacts(d, d.clients[1], week), []);
  assert.equal(new Date(week.from).getUTCDay(), 1);
});

await test('numbers are checked against the facts', () => {
  assert.ok(numbersMatch('It has 1,200 views.', '1200 views'));
  assert.ok(!numbersMatch('Up 30% to 1,200.', '1200 views'));
  assert.deepEqual(splitPosts('Post 1: Hello there friend\n\n---\n"Quoted words here"\n---', 5), ['Hello there friend', 'Quoted words here']);
});

await test('it does nothing until someone turns it on', async () => {
  fill('ws1', seed());
  assert.equal((await call('/api/prepare/run?key=ws1', {})).body.ran, false);
  await call('/api/prepare/cron');
  assert.equal(calls.length, 0);
  assert.equal((await call('/api/prepare/status?key=ws1')).body.on, false);
});

await test('a run leaves drafts waiting for a yes, and approves or sends nothing', async () => {
  await call('/api/prepare/settings?key=ws1', { on: true });
  const r = await call('/api/prepare/run?key=ws1', {});
  assert.deepEqual(r.body.made, { followups: 1, posts: 2, reports: 1 });
  const d = read('ws1');
  const fu = d.outbox.find((m) => m.id === 'ai_fu_m1');
  assert.equal(fu.status, 'draft');
  assert.equal(fu.followUpOf, 'm1');
  assert.equal(fu.preparedBy, 'ai');
  const posts = d.drafts.filter((x) => x.preparedBy === 'ai');
  assert.deepEqual(posts.map((p) => p.status), ['review', 'review']);
  assert.ok(posts.some((p) => p.content === 'Pricing is a story you tell yourself.'));
  assert.equal(d.reports[0].status, 'review');
  assert.equal(d.outbox.filter((m) => m.status === 'approved' || m.status === 'sending').length, 0);
  assert.equal(d.outbox.filter((m) => m.status === 'sent').length, 4);
  assert.match(calls.find((c) => /posts for a client/.test(c.system)).prompt, /turned down: - A turned down idea/);
});

await test('the same day is never prepared twice', async () => {
  const before = calls.length;
  assert.equal((await call('/api/prepare/run?key=ws1', {})).body.ran, false);
  await call('/api/prepare/cron');
  assert.equal(calls.length, before);
  await call('/api/prepare/run?key=ws1', { again: true });
  assert.equal(calls.length, before);
  assert.equal(read('ws1').drafts.length, 5);
});

await test('the nightly timer covers every workspace that turned it on, and respects CRON_SECRET', async () => {
  fill('ws2', seed());
  await call('/api/prepare/settings?key=ws2', { on: true });
  const locked = { ...env, CRON_SECRET: 's3' };
  assert.equal((await call('/api/prepare/cron', null, locked)).status, 401);
  const r = await call('/api/prepare/cron', null, locked, { authorization: 'Bearer s3' });
  assert.deepEqual(r.body, { ok: true });
  assert.ok(read('ws2').outbox.some((m) => m.id === 'ai_fu_m1'));
});

await test('workspaces nobody opens drop out after two weeks', async () => {
  fill('ws3', seed());
  await call('/api/prepare/settings?key=ws3', { on: true });
  mem.set('prepare:ws3', JSON.stringify({ on: true, seenDay: iso(now - 20 * DAY).slice(0, 10) }));
  await call('/api/prepare/cron');
  assert.equal(read('ws3').drafts.length, 3);
  assert.ok(!JSON.parse(mem.get('prepare:index')).includes('ws3'));
});

await test('edits made while the AI is writing are kept, and a late reply cancels the follow-up', async () => {
  fill('ws4', seed());
  await call('/api/prepare/settings?key=ws4', { on: true });
  onCall = async () => {
    onCall = null;
    const d = read('ws4');
    Object.assign(d.outbox.find((m) => m.id === 'm1'), { repliedAt: iso(Date.now()), updatedAt: iso(Date.now()) });
    d.clients.push({ id: 'c9', name: 'Added meanwhile', updatedAt: iso(Date.now()) });
    fill('ws4', d);
  };
  await call('/api/prepare/run?key=ws4', {});
  const d = read('ws4');
  assert.ok(!d.outbox.some((m) => m.id === 'ai_fu_m1'));
  assert.ok(d.outbox.find((m) => m.id === 'm1').repliedAt);
  assert.ok(d.clients.some((c) => c.id === 'c9'));
});

await test('a report with an invented number is replaced by the plain facts', async () => {
  reportText = 'Views went up 340% this week!';
  fill('ws5', seed());
  await call('/api/prepare/settings?key=ws5', { on: true });
  await call('/api/prepare/run?key=ws5', {});
  assert.match(read('ws5').reports[0].text, /^Last week:\n- 1 post published/);
});

await test('when the free limit is hit the run stops, says so, and can be tried again', async () => {
  status = 429;
  fill('ws6', seed());
  await call('/api/prepare/settings?key=ws6', { on: true });
  const before = calls.length;
  const r = await call('/api/prepare/run?key=ws6', {});
  assert.equal(r.body.note, 'limit');
  assert.equal(calls.length, before + 1);
  status = 200;
  assert.equal((await call('/api/prepare/run?key=ws6', { again: true })).body.made.posts, 2);
});

await test('turned off or without a key, it stays quiet', async () => {
  fill('ws7', seed());
  await call('/api/prepare/settings?key=ws7', { on: true });
  await call('/api/prepare/settings?key=ws7', { on: false });
  await call('/api/prepare/cron');
  assert.equal(read('ws7').drafts.length, 3);
  assert.equal((await call('/api/prepare/run?key=ws7', {}, {})).status, 503);
});

mock.close();
console.log('\n' + passed + ' tests passed');
