// Run: node tests/guide.test.mjs
// Checks the Guide's reading of goals and its next steps, which come from the
// real state of the workspace rather than from AI.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { handleApi, mergeWorkspaces } from '../lib/api.js';

const html = fs.readFileSync(new URL('../posterix.html', import.meta.url), 'utf8');
const a = html.indexOf('// BEGIN POSTERIX GUIDE LOGIC');
const b = html.indexOf('// END POSTERIX GUIDE LOGIC');
assert.ok(a >= 0 && b > a, 'guide logic block not found');
const { normalizeGoal, readGoalText, readGuideReply, goalPlan, splitSubject, isGuideQuestion, guideLocalAnswer, readGuideAnswer, namesIn, GUIDE_PLACES, GUIDE_HERE } = new Function(html.slice(a, b) + '\nreturn { normalizeGoal, readGoalText, readGuideReply, goalPlan, splitSubject, isGuideQuestion, guideLocalAnswer, readGuideAnswer, namesIn, GUIDE_PLACES, GUIDE_HERE };')();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok - ' + name); };
const DAY = 86400000;
const NOW = Date.parse('2026-12-21T12:00:00Z');
const iso = (days) => new Date(NOW + days * DAY).toISOString();

await test('the sentence alone picks the right path', () => {
  const kinds = {
    'I want to book a call with Dana Okafor': 'meeting', 'set up a meeting with Kemi at Glow Studio': 'meeting',
    'get in touch with someone in Lagos by email': 'contact', 'DM @tunde on Instagram': 'contact', 'Follow up with Ada': 'contact',
    'I want to post about our new studio': 'post', 'message 200 founders': 'list', 'I want to message my list of people': 'list',
    'I want to upload my X analytics': 'stats', 'sort out my life': ''
  };
  Object.entries(kinds).forEach(([t, k]) => assert.equal(readGoalText(t).kind, k, t));
});

await test('names, places and addresses are read from the sentence', () => {
  const r = readGoalText('Book a call with Dana Okafor at Glow Studio in Lagos on Instagram about running her socials');
  assert.deepEqual([r.person, r.company, r.place, r.platform, r.about], ['Dana Okafor', 'Glow Studio', 'Lagos', 'Instagram', 'running her socials']);
  assert.equal(readGoalText('email jane@co.com').email, 'jane@co.com');
  assert.equal(readGoalText('email jane@co.com').handle, '');
  assert.equal(readGoalText('message someone on LinkedIn').person, '');
});

await test('an AI answer cannot add a contact the person never typed', () => {
  const said = 'book a call with Dana about pricing';
  const r = readGuideReply('```json\n{"kind":"meeting","title":"Book a call with Dana","person":"Dana","email":"dana@glow.com","handle":"@dana","company":"Glow","platform":"Fax","about":"pricing"}\n```', said);
  assert.deepEqual([r.kind, r.person, r.email, r.handle, r.company, r.platform, r.about], ['meeting', 'Dana', '', '', '', '', 'pricing']);
  assert.equal(readGuideReply('sorry, no', said).kind, 'meeting');
  assert.equal(readGuideReply('{"kind":"hack"}', said).kind, 'meeting');
});

await test('questions are talked about, jobs are started', () => {
  ['what do I do here?', 'how do I connect Gmail', "I'm stuck", 'who hasn\'t replied?', 'where are my drafts'].forEach((t) => assert.equal(isGuideQuestion(t), true, t));
  ['book a call with Dana', 'Can you book a call with Dana Okafor?', 'help me write a post about pricing', 'DM @tunde'].forEach((t) => assert.equal(isGuideQuestion(t), false, t));
});

await test('every place the guide can point to is really in the app', () => {
  Object.entries(GUIDE_PLACES).forEach(([id, p]) => {
    assert.ok(html.includes(`data-tab="${p.tab}"`), id);
    p.sel.split(', ').forEach((s) => assert.ok(html.includes(`id="${s.slice(1)}"`), id + ' ' + s));
  });
  Object.values(GUIDE_HERE).forEach((id) => assert.ok(GUIDE_PLACES[id], id));
});

await test('the built-in answers work with AI off', () => {
  const at = (q, here) => guideLocalAnswer(q, { tab: 'today', stage: '', step: '', quiet: [], ...here });
  assert.equal(at('how do I connect Gmail?').go, 'connect-gmail');
  assert.equal(at('what do I do here?', { tab: 'campaigns' }).go, 'new-campaign');
  assert.equal(at('how do I invite my team?').go, 'team');
  assert.match(at("who hasn't replied?", { quiet: ['Dana'] }).reply, /Dana/);
  assert.match(at('what do I do here?', { stage: 'who', step: 'Find who to contact' }).reply, /Find who to contact/);
  assert.equal(at("she said she's busy, what now?", { stage: 'wait', step: 'Hear back' }).go, 'they-replied');
  assert.ok(at('asdf').reply);
});

await test('a bad AI answer never reaches the person', () => {
  const here = { tab: 'today', stage: '', step: '', quiet: [] };
  const read = (r, q = 'how do I add a client?', h = here, given = '') => readGuideAnswer(r, q, h, given);
  const local = guideLocalAnswer('how do I add a client?', here);
  ['', 'I sent it!', '{"reply":', '{"reply":5}', 'null', '[]', '{"reply":"Write to x@fake.com"}', '{"reply":"Go to https://evil.example"}', '{"reply":"DM @madeup"}'].forEach((r) => assert.deepEqual(read(r), local, r));
  assert.deepEqual(read('```json\n{"reply":"**Press** New client","go":"new-client"}\n```'), { reply: 'Press New client', go: 'new-client', goal: '' });
  assert.equal(read('{"reply":"ok","go":"admin"}').go, '');
  assert.equal(read('{"reply":"ok","go":"constructor"}').go, '');
  assert.equal(read('{"reply":"ok","go":"they-replied"}').go, '');
  assert.equal(read('{"reply":"ok","go":"they-replied"}', 'x', { ...here, stage: 'wait' }).go, 'they-replied');
  assert.equal(read('{"reply":"DM @dana."}', 'x', here, 'Dana, @dana').reply, 'DM @dana.');
});

await test('Posty knows the people and clients a question names, with AI off too', () => {
  const people = [{ name: 'Dana Okafor', line: 'Dana Okafor: replied 2d ago.' }, { name: 'Ada Obi', line: 'Ada Obi: no message sent yet.' }, { name: 'Ada Lee', line: 'x' }];
  assert.deepEqual(namesIn('has dana replied?', people).map((p) => p.name), ['Dana Okafor']);
  assert.deepEqual(namesIn('what about Ada?', people), [], 'two people share the first name');
  assert.deepEqual(namesIn("How's Ada Obi's DM", people).map((p) => p.name), ['Ada Obi']);
  const here = { tab: 'today', stage: '', step: '', quiet: [], people, clients: [{ name: 'Bloom Coffee', line: 'Bloom Coffee: 2 to review.' }], counts: { clients: 1, drafts: 4, leads: 3, replies: 1 } };
  assert.equal(guideLocalAnswer('Has Dana replied?', here).reply, 'Dana Okafor: replied 2d ago.');
  assert.equal(guideLocalAnswer('what is happening with Bloom Coffee?', here).reply, 'Bloom Coffee: 2 to review.');
  assert.equal(guideLocalAnswer('how many clients do I have?', here).reply, 'You have 1 client.');
  assert.equal(guideLocalAnswer('how many drafts are there', here).go, 'saved-drafts');
});

await test('every Posty pose has its picture, saved for offline use', () => {
  const poses = JSON.parse(/const POSTY_POSES = (\[[^\]]*\]);/.exec(html)[1].replace(/'/g, '"'));
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  poses.concat('face').forEach((pose) => {
    assert.ok(fs.existsSync(new URL(`../posty/${pose}.webp`, import.meta.url)), pose);
    assert.ok(sw.includes(`./posty/${pose}.webp`), pose);
  });
  [...html.matchAll(/posty\('(\w+)'/g)].forEach((m) => assert.ok(poses.includes(m[1]), m[1]));
});

await test('AI steps keep only known screens and at most six', () => {
  const steps = Array.from({ length: 9 }, (_, i) => ({ title: 'Step ' + i, detail: 'd', screen: i ? 'admin' : 'clients' }));
  const r = readGuideReply(JSON.stringify({ kind: 'other', title: 'Onboard', steps }), 'onboard a client');
  assert.equal(r.steps.length, 6);
  assert.deepEqual([r.steps[0].screen, r.steps[1].screen], ['clients', '']);
});

const lead = { id: 'l1', name: 'Dana', handle: '@dana', email: '', platform: 'Instagram' };
const msg = (o) => ({ id: 'm1', leadId: 'l1', channel: 'Instagram DM', status: 'draft', createdAt: iso(-5), sentAt: '', followUpDays: 3, repliedAt: '', followUpClosedAt: '', bouncedAt: '', ...o });
const goal = (o) => normalizeGoal({ id: 'g1', kind: 'meeting', leadId: 'l1', createdAt: iso(-6), ...o });
const at = (g, ...m) => goalPlan(g, { leads: [lead], outbox: m }, NOW);

await test('a call goes from who, to message, to send, to waiting', () => {
  assert.equal(at(goal({ leadId: '' })).stage, 'who');
  assert.equal(at(goal()).stage, 'write');
  assert.equal(at(goal({ pickWay: true })).stage, 'who');
  assert.equal(at(goal({ who: { platform: 'Email' } })).stage, 'who', 'no email address yet');
  assert.equal(at(goal(), msg()).stage, 'approve');
  assert.equal(at(goal(), msg({ status: 'approved' })).stage, 'send');
  const wait = at(goal(), msg({ status: 'sent', sentAt: iso(-1) }));
  assert.deepEqual([wait.stage, wait.waiting, wait.dueAt], ['wait', true, NOW + 2 * DAY]);
});

await test('silence brings the goal back, a reply moves it on', () => {
  const chase = at(goal(), msg({ status: 'sent', sentAt: iso(-4) }));
  assert.deepEqual([chase.stage, chase.waiting], ['chase', false]);
  const next = msg({ id: 'm2', createdAt: iso(-1) });
  assert.equal(at(goal(), next, msg({ status: 'sent', sentAt: iso(-4), followUpClosedAt: iso(-1) })).stage, 'approve');
  assert.equal(at(goal(), msg({ status: 'sent', sentAt: iso(-4), followUpDays: 0 })).stage, 'stalled');
  assert.equal(at(goal(), msg({ status: 'sent', sentAt: iso(-4), bouncedAt: iso(-3) })).stage, 'bounced');
  const heard = msg({ status: 'sent', sentAt: iso(-4), repliedAt: iso(-1) });
  assert.deepEqual([at(goal(), heard).stage, at(goal(), heard).index], ['answer', 4]);
  assert.deepEqual([at(goal(), next, heard).stage, at(goal(), next, heard).index], ['approve', 4]);
});

await test('messages from before the goal are left out', () => {
  assert.equal(at(goal({ since: iso(-2) }), msg({ status: 'sent', sentAt: iso(-5) })).stage, 'write');
});

await test('a booked call waits, then asks how it went', () => {
  assert.deepEqual([at(goal({ meetingAt: iso(1) })).stage, at(goal({ meetingAt: iso(1) })).waiting], ['booked', true]);
  assert.equal(at(goal({ meetingAt: iso(-1) })).stage, 'after');
  assert.equal(at(goal({ status: 'done' })).finished, true);
});

await test('posts, lists and X numbers follow what is in the workspace', () => {
  const post = goal({ kind: 'post', draftIds: ['d1'] });
  const d = (o) => ({ drafts: [{ id: 'd1', status: 'review', posts: [], ...o }] });
  assert.equal(goalPlan(post, { drafts: [] }, NOW).stage, 'idea');
  assert.equal(goalPlan(post, d(), NOW).stage, 'pick');
  assert.equal(goalPlan(post, d({ status: 'keep' }), NOW).stage, 'publish');
  assert.equal(goalPlan(post, d({ status: 'keep', publishedAt: iso(0) }), NOW).stage, 'posted');
  assert.equal(goalPlan(post, d({ status: 'skip' }), NOW).stage, 'idea');
  assert.equal(goalPlan(goal({ kind: 'stats' }), {}, NOW).stage, 'upload');
  const list = goal({ kind: 'list', listId: 'L' });
  const ws = (offer, queue, outbox) => ({ leads: [{ ...lead, listId: 'L' }], leadLists: [{ id: 'L', offer }], outbox: outbox || [], queueFor: () => ({ queue, waiting: queue.length }) });
  assert.equal(goalPlan(list, { leads: [], leadLists: [] }, NOW).stage, 'upload');
  assert.equal(goalPlan(list, ws('', []), NOW).stage, 'offer');
  assert.equal(goalPlan(list, ws('clips', [lead]), NOW).stage, 'queue');
  assert.equal(goalPlan(list, ws('clips', [], [msg({ status: 'sent', sentAt: iso(-4) })]), NOW).stage, 'listchase');
  assert.equal(goalPlan(list, ws('clips', []), NOW).waiting, true);
});

await test('goals sync item by item between people', () => {
  const m = mergeWorkspaces({ goals: [{ id: 'g1', title: 'old', updatedAt: iso(-2) }] }, { goals: [{ id: 'g1', title: 'new', updatedAt: iso(-1) }, { id: 'g2', updatedAt: iso(-1) }] });
  assert.deepEqual(m.goals.map((g) => g.id + (g.title || '')), ['g1new', 'g2']);
});

await test('the subject line is split off an email', () => {
  assert.deepEqual(splitSubject('Subject: Quick idea\n\nHi Dana'), { subject: 'Quick idea', message: 'Hi Dana' });
  assert.equal(splitSubject('Hi Dana').message, 'Hi Dana');
});

await test('the guide tasks run on the server and send only what they are given', async () => {
  const mem = new Map();
  const store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => { mem.set(k, v); } };
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, o) => { seen.push(JSON.parse(o.body)); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })); };
  try {
    for (const [task, input] of [['guide', { goal: 'book a call' }], ['guide_message', { goal: 'Book a short call', name: 'Dana', secret: 'no' }], ['guide_posts', { idea: 'new studio' }], ['guide_chat', { question: 'who is quiet?', clients: 'Bloom: 1 waiting', drafts: 'To review', outreach: 'Dana: replied', emails: 'no@no.com' }]]) {
      const r = await handleApi(new Request('http://x/api/ai/run?key=guide1', { method: 'POST', body: JSON.stringify({ task, input }) }), store, { GEMINI_API_KEY: 'k' });
      assert.equal(r.status, 200, task);
    }
  } finally { globalThis.fetch = real; }
  assert.equal(seen[0].contents[0].parts[0].text, 'What they want to do: book a call');
  assert.ok(!JSON.stringify(seen[1]).includes('secret'));
  const chat = seen[3].contents[0].parts[0].text;
  assert.match(chat, /Clients: Bloom[\s\S]*Outreach: Dana/);
  assert.ok(!chat.includes('no@no.com'));
});

console.log(`\n${passed} guide tests passed`);
