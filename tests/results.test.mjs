// Run: node tests/results.test.mjs
// Checks the results dashboard: reading networks, the arithmetic, and what the AI may say.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { handleApi } from '../lib/api.js';
import { summarise, buildFacts, checkRead, numbersCheckOut, cleanHandle, direction, clientResultsSummary, refreshClientResults } from '../lib/results.js';

const require = createRequire(import.meta.url);
const base = 9900 + Math.floor(Math.random() * 500);
const social = await require('./mock-social.cjs').start(base);
const other = await require('./mock-results.cjs').start(base + 1);
const S = 'http://localhost:' + base, R = 'http://localhost:' + (base + 1);
const KEY = 'results-ws', CLIENT = 'client1';
const mem = new Map();
const store = { async get(k) { return mem.has(k) ? mem.get(k) : null; }, async put(k, v) { mem.set(k, v); } };
const env = { POSTERIX_ZERNIO_MOCK_BASE: S, POSTERIX_BSKY_MOCK_BASE: S, POSTERIX_YOUTUBE_MOCK_BASE: R, POSTERIX_NEWS_MOCK_BASE: R, GEMINI_BASE_URL: R, ZERNIO_API_KEY: 'zk_test', YOUTUBE_API_KEY: 'yt', GEMINI_API_KEY: 'g' };
async function call(action, body, e) {
  const get = action === 'get';
  const res = await handleApi(new Request('http://p.test/api/results/' + action + '?key=' + KEY + (get ? '&client=' + (body.clientId || CLIENT) + '&days=' + (body.days || 30) : ''), get ? {} : { method: 'POST', body: JSON.stringify({ clientId: CLIENT, days: 30, ...body }) }), store, e || env);
  return { status: res.status, ...(await res.json()) };
}
const add = (profile, e) => call('profile', { profile }, e);
const by = (r, platform, kind = 'own') => r.profiles.find((p) => p.platform === platform && p.kind === kind);
const NOW = Date.now();
const day = (n) => new Date(NOW - n * 864e5).toISOString().slice(0, 10);
const blank = () => ({ profiles: [], followers: {}, typed: {}, posts: {}, cover: {}, topics: '' });

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok - ' + name); };

try {
  await test('handles are read from links and @names', () => {
    assert.equal(cleanHandle('linkedin', 'https://www.linkedin.com/company/acme-labs/posts'), 'acme-labs');
    assert.equal(cleanHandle('coinmarketcap', 'https://coinmarketcap.com/community/profile/Acme/'), 'Acme');
    assert.equal(cleanHandle('twitter', '@acme'), 'acme');
    assert.equal(cleanHandle('bluesky', 'acme'), 'acme.bsky.social');
  });

  await test('Bluesky fills in on its own; other people\'s reposts are left out', async () => {
    const r = await add({ kind: 'own', platform: 'bluesky', handle: '@acme' });
    const p = by(r, 'bluesky');
    assert.equal(p.source, 'bluesky');
    assert.equal(p.error, '');
    assert.equal(p.summary.followers, 840);
    assert.equal(p.summary.posts, 10); // every third day
    assert.equal(p.summary.perPost, 11); // 8 likes + 2 replies + 1 repost
    assert.equal(p.summary.perPostPrev, 17);
    assert.equal(p.summary.direction, 'down');
    assert.equal(p.summary.views, null);
  });

  await test('a connected account brings its history; X is not read unless paid stats are on', async () => {
    mem.set('social:' + KEY, JSON.stringify({ accounts: [
      { id: 'z_li', provider: 'zernio', platform: 'linkedin', zernioAccountId: 'li1', username: 'acme' },
      { id: 'z_x', provider: 'zernio', platform: 'twitter', zernioAccountId: 'x1', username: 'acme' }] }));
    let r = await add({ kind: 'own', platform: 'linkedin', accountId: 'z_li' });
    const p = by(r, 'linkedin');
    assert.equal(p.source, 'connected');
    assert.equal(p.summary.followers, 2400);
    assert.equal(p.summary.followersStart, 2280);
    assert.equal(p.summary.best.interactions, 205);
    assert.ok(p.summary.best.times > 5);
    assert.equal(p.summary.direction, 'up');
    social.state.calls.length = 0;
    r = await add({ kind: 'own', platform: 'twitter', accountId: 'z_x' });
    assert.equal(by(r, 'twitter').source, 'typed');
    assert.ok(!social.state.calls.some((c) => (c.query.accountId || c.query.accountIds) === 'x1'), 'X was read');
    assert.equal((await add({ kind: 'own', platform: 'facebook', accountId: 'nope' })).status, 400);
  });

  await test('YouTube reads with a key and falls back to typing without one', async () => {
    const r = await add({ kind: 'own', platform: 'youtube', handle: '@acmetv' });
    assert.equal(by(r, 'youtube').summary.followers, 1500);
    assert.equal(by(r, 'youtube').summary.views, 1000);
    const off = await call('get', {}, { ...env, YOUTUBE_API_KEY: '' });
    assert.equal(by(off, 'youtube').source, 'typed');
  });

  await test('typed numbers work for CoinMarketCap and compare like with like', async () => {
    let r = await add({ kind: 'own', platform: 'coinmarketcap', handle: 'Acme' });
    const id = by(r, 'coinmarketcap').id;
    assert.equal(by(r, 'coinmarketcap').summary.hasData, false);
    await call('numbers', { profileId: id, date: day(8), covers: 7, followers: '1,000', posts: 5, interactions: 100 });
    r = await call('numbers', { profileId: id, date: day(1), covers: 7, followers: 1100, posts: 5, interactions: 200, days: 7 });
    const s = by(r, 'coinmarketcap').summary;
    assert.equal(s.followers, 1100);
    assert.equal(Math.round(s.followersPct), 10);
    assert.equal(s.interactions, 200);
    assert.equal(s.interactionsPrev, 100);
    assert.equal(s.perPostPct, 100);
    assert.equal((await call('numbers', { profileId: id, date: day(1), followers: 'lots' })).status, 400);
    assert.equal((await call('numbers', { profileId: id, date: day(1) })).status, 400);
  });

  await test('typed periods that overlap are not counted twice', () => {
    const st = blank();
    const p = { id: 'a', kind: 'own', platform: 'facebook', handle: 'a' };
    st.typed.a = [{ date: day(1), days: 7, interactions: 70, posts: 7 }, { date: day(3), days: 7, interactions: 70, posts: 7 }, { date: day(8), days: 7, interactions: 50, posts: 5 }];
    assert.equal(summarise(st, p, 30, NOW).interactions, 120);
  });

  await test('no false drop: missing history and old imports are never compared', () => {
    const st = blank();
    const p = { id: 'a', kind: 'own', platform: 'twitter', handle: 'a' };
    st.posts.a = [2, 4, 6, 8].map((n) => ({ id: 'p' + n, at: new Date(NOW - n * 864e5).toISOString(), text: 't', likes: 10 }));
    st.cover.a = { from: day(20), to: day(0) };
    let s = summarise(st, p, 30, NOW);
    assert.equal(s.perPostPct, null);
    assert.equal(s.partialFrom, day(20));
    st.profiles = [p];
    const facts = buildFacts(st, 30, NOW).map((f) => f.text).join(' ');
    assert.match(facts, /4 posts in the time since/);
    assert.doesNotMatch(facts, /in the last 30 days/);
    st.cover.a = { from: day(200), to: day(15) };
    s = summarise(st, p, 7, NOW);
    assert.equal(s.interactionsPrev, null);
    assert.equal(s.stale, day(15));
    assert.equal(direction(null, null), 'unknown');
    assert.equal(direction(3, -40), 'mixed');
  });

  await test('X analytics export fills an X account for free', async () => {
    const id = by(await call('get', {}), 'twitter').id;
    const r = await call('import', { profileId: id, rows: [1, 2, 3].map((n) => ({ postId: String(n), date: day(n), text: 'x' + n, impressions: 100, likes: 5, replies: 1, reposts: 1 })) });
    assert.equal(r.imported, 3);
    assert.equal(by(r, 'twitter').summary.views, 300);
    assert.equal(by(r, 'twitter').summary.perPost, 7);
  });

  await test('competitors are kept apart from the client\'s own accounts', async () => {
    const r = await add({ kind: 'competitor', platform: 'bluesky', handle: 'rival.bsky.social' });
    const p = by(r, 'bluesky', 'competitor');
    assert.equal(p.name, 'Rival Labs');
    assert.equal(p.summary.mediaShare, 1);
    const shared = await clientResultsSummary(store, KEY, CLIENT, 30);
    assert.ok(shared.accounts.length >= 4);
    assert.ok(!JSON.stringify(shared).includes('rival'));
    assert.equal((await add({ kind: 'competitor', platform: 'bluesky', handle: 'rival.bsky.social' })).status, 409);
  });

  await test('a competitor is one brand across platforms, and comparisons are worked out in code', async () => {
    let r = await add({ kind: 'competitor', platform: 'twitter', handle: 'rivallabs', name: 'Rival Labs' });
    assert.equal(r.profiles.filter((p) => p.kind === 'competitor' && p.name === 'Rival Labs').length, 2);
    r = await add({ kind: 'competitor', platform: 'telegram', handle: 'nameless' });
    const nameless = by(r, 'telegram', 'competitor');
    assert.equal(nameless.name, 'nameless');
    await call('remove', { profileId: nameless.id });
    const s = by(r, 'bluesky', 'competitor').summary;
    assert.equal(s.perPost, 63);
    assert.equal(Math.round(s.perThousand * 10), 69); // 63 for 9,100 followers
    assert.equal(Math.round(s.postsPerWeek), 7);
    const facts = buildFacts(JSON.parse(mem.get('results:' + KEY + ':' + CLIENT)), 30, Date.now()).map((f) => f.text);
    assert.ok(facts.some((f) => /Side by side on Bluesky, interactions per post: Competitor Rival Labs 63, ours 11, 5\.7 times ours \(they are ahead\)/.test(f)), facts.join('\n'));
    assert.ok(facts.some((f) => /for every 1,000 followers: Competitor Rival Labs 6\.9, ours 13\.1, 1\.9 times theirs \(we are ahead\)/.test(f)));
  });

  await test('posts can be saved by hand where a network cannot be read', async () => {
    let r = await call('get', {});
    const x = by(r, 'twitter', 'competitor'), live = by(r, 'bluesky', 'competitor');
    assert.equal((await call('post', { profileId: live.id, text: 'hello there', date: day(1) })).status, 400);
    assert.equal((await call('post', { profileId: by(r, 'twitter').id, text: 'hello there', date: day(1) })).status, 404);
    assert.equal((await call('post', { profileId: x.id, text: 'hello there', interactions: 'lots', date: day(1) })).status, 400);
    r = await call('post', { profileId: x.id, text: 'Thread: how we cut fees in half', interactions: '1,240', date: day(2), url: 'javascript:alert(1)' });
    const saved = by(r, 'twitter', 'competitor').topPosts[0];
    assert.equal(saved.interactions, 1240);
    assert.equal(saved.url, '');
    assert.equal(by(r, 'twitter', 'competitor').summary.posts, null); // one saved post is not a post count
    const facts = buildFacts(JSON.parse(mem.get('results:' + KEY + ':' + CLIENT)), 30, Date.now()).map((f) => f.text).join('\n');
    assert.match(facts, /X \(Twitter\): another post, .*1,240 interactions: "Thread: how we cut fees/);
    r = await call('post', { profileId: x.id, removeId: saved.id });
    assert.equal(by(r, 'twitter', 'competitor').topPosts.length, 0);
  });

  await test('one account failing does not hide the others', async () => {
    const r = await add({ kind: 'competitor', platform: 'bluesky', handle: 'missing.example' });
    const p = r.profiles.find((x) => x.handle === 'missing.example');
    assert.match(p.error, /Profile not found/);
    assert.equal(by(r, 'bluesky').summary.followers, 840);
    await call('remove', { profileId: p.id });
  });

  await test('news is searched only for chosen topics, and an outage is harmless', async () => {
    assert.ok(!other.state.calls.some((c) => c.startsWith('/api/v2')));
    let r = await call('topics', { topics: 'stablecoin, "bitcoin ETF" (x)' });
    assert.equal(r.news.length, 1); // the copy is dropped
    assert.match(decodeURIComponent(other.state.calls.find((c) => c.startsWith('/api/v2')).replace(/\+/g, ' ')), /\(stablecoin OR "bitcoin ETF x"\)/);
    other.state.newsDown = true;
    r = await call('topics', { topics: 'something else' });
    assert.equal(r.status, 200);
    assert.equal(r.news.length, 0);
    assert.equal(r.newsFailed, true);
    const tries = other.state.calls.length;
    await call('refresh', { force: true });
    assert.equal(other.state.calls.filter((c) => c.startsWith('/api/v2')).length, other.state.calls.slice(0, tries).filter((c) => c.startsWith('/api/v2')).length);
    other.state.newsDown = false;
    await call('topics', { topics: 'stablecoin' });
  });

  await test('the AI read shows the facts behind each claim', async () => {
    const r = await call('read', {});
    assert.equal(r.status, 200, r.error);
    assert.equal(r.read.findings.length, 3);
    assert.ok(r.read.findings.every((f) => f.facts.every((id) => r.read.facts.some((x) => x.id === id))));
    assert.match(other.state.prompts.at(-1), /News, .*Stablecoin rules/);
    const c = await call('read', { focus: 'competitors' });
    assert.match(c.rivalRead.headline, /Rival Labs/);
    assert.equal(c.rivalRead.findings.length, 2);
    assert.match(c.read.headline, /LinkedIn/); // the two reads are kept apart
    const a = await call('ask', { question: 'What are they doing differently?' });
    assert.match(a.answer, /post more often/);
    assert.equal(a.facts.length, 2);
    assert.equal(a.unchecked, false);
  });

  await test('claims with made-up numbers or no evidence are thrown away', () => {
    const facts = [{ id: 'F1', text: 'LinkedIn @a: 2,400 followers, from 2,280 on 21 Nov (+5.3%).' }, { id: 'F2', text: 'LinkedIn @a: 15 posts.' }];
    const read = checkRead(JSON.stringify({ headline: 'Up 400%', findings: [
      { what: 'LinkedIn grew to 2,400 (F1).', why: 'Steady posting.', confidence: 'likely', facts: ['F1'] },
      { what: 'Reach tripled to 90,000.', why: 'x', confidence: 'likely', facts: ['F1'] },
      { what: 'Something changed.', why: 'x', confidence: 'likely', facts: ['F9'] }], next: [] }), facts);
    assert.equal(read.findings.length, 1);
    assert.equal(read.findings[0].what, 'LinkedIn grew to 2,400.');
    assert.equal(read.findings[0].confidence, 'possible'); // one fact is not enough for "likely"
    assert.equal(read.headline, 'LinkedIn grew to 2,400.');
    assert.equal(checkRead('not json', facts), null);
    assert.equal(numbersCheckOut('about 5.3% on 15 posts', facts), true);
    assert.equal(numbersCheckOut('about 53%', facts), false);
  });

  await test('an unusable AI answer is an error, not a blank card', async () => {
    other.state.reply = 'Sorry, no.';
    assert.equal((await call('read', {})).status, 502);
    assert.equal((await call('ask', { question: 'Why is that?' })).status, 502);
    other.state.reply = null;
    assert.equal((await call('read', {}, { ...env, GEMINI_API_KEY: '' })).status, 503);
  });

  await test('the nightly run refreshes a client, and bad input is refused', async () => {
    assert.equal(await refreshClientResults(env, store, KEY, CLIENT), true);
    assert.equal(await refreshClientResults(env, store, KEY, 'empty'), false);
    assert.equal(await refreshClientResults(env, store, KEY, '../x'), false);
    assert.equal((await call('get', { clientId: 'a:b' })).status, 400);
    assert.equal((await call('read', { clientId: 'empty' })).status, 400);
    assert.equal(buildFacts(blank(), 30, NOW).length, 0);
  });
  console.log('\n' + passed + ' tests passed');
} finally { social.server.close(); other.server.close(); }
