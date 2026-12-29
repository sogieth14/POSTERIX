// Run: node tests/outreach.test.mjs
// Checks sniper-list helpers: pasting leads, the daily DM queue, profile links.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { mergeWorkspaces } from '../lib/api.js';

const root = new URL('..', import.meta.url);
const block = (file) => {
  const s = fs.readFileSync(new URL(file, root), 'utf8');
  const a = s.indexOf('// BEGIN POSTERIX OUTREACH QUEUE');
  const b = s.indexOf('// END POSTERIX OUTREACH QUEUE');
  assert.ok(a >= 0 && b > a, file + ' has no outreach queue block');
  return s.slice(a, b);
};
let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log('ok - ' + name); };

test('queue code is identical in posterix.html and app.js', () => {
  assert.equal(block('posterix.html'), block('app.js'));
});

const { readLeadSheet, leadStatusMeans, leadColumnFor, planLeadImport, buildDailyQueue, leadProfileUrl, channelForLead } = new Function(block('app.js') + '\nreturn { readLeadSheet, leadStatusMeans, leadColumnFor, planLeadImport, buildDailyQueue, leadProfileUrl, channelForLead };')();
const readRows = (text) => readLeadSheet(text).people;

test('pasted CSV with a header maps known and alias columns', () => {
  const rows = readRows('Full Name,Instagram,Platform,Company,Trigger,Hook\nDana Okafor,@dana,Instagram,"Glow, Ltd",opened 2nd location,loved the pricing reel\n\n');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { name: 'Dana Okafor', handle: '@dana', platform: 'Instagram', company: 'Glow, Ltd', signal: 'opened 2nd location', detail: 'loved the pricing reel' });
});

test('rows without a header use the default column order; tabs work', () => {
  const rows = readRows('Ade\t@ade\tX\tade@x.co');
  assert.deepEqual(rows[0], { name: 'Ade', handle: '@ade', platform: 'X', email: 'ade@x.co' });
});

test('a status never puts someone already messaged back in the queue', () => {
  const means = {
    todo: ['', 'Draft, not sent', 'DM draft, not sent', 'Email sent Dec 15. Follow-up sent Dec 18. X DM not sent', 'Email sent Dec 20. DM draft, not sent', 'Email sent, DM not sent yet', 'To paste', 'New', 'Not contacted'],
    contacted: ['Email sent Dec 15. Follow-up sent Dec 18', 'DM sent Dec 20', 'Sent', 'DM sent, email not sent', 'DM sent and email not sent', 'DM sent, not opened', 'Email sent Dec 15. Follow-up not sent', 'Email sent. Reply came 14 seconds later, see notes', 'Contacted on X', 'First email bounced Dec 15'],
    skipped: ['Skipped, no contact found', 'Do not contact'], replied: ['Replied, wants prices'], won: ['Won'], lost: ['Lost'], unclear: ['See notes', 'In progress']
  };
  Object.keys(means).forEach((k) => means[k].forEach((s) => assert.equal(leadStatusMeans(s), k, s)));
});

test('headings are matched to fields, and lookalikes are left out', () => {
  const want = { 'X handle': 'handle:X', 'Public email': 'email', 'Where the email is listed': '', 'Email subject': '', 'Email draft': '', 'Follow-up email draft (for about a week later)': '', 'X DM draft': 'dmDraft', 'LinkedIn / other socials': 'socials', Company: 'company', Status: 'status', Notes: 'notes', 'Raise source': '', 'Raise date': '', 'First name': 'name', 'Job title': 'role' };
  Object.keys(want).forEach((h) => assert.equal(leadColumnFor(h), want[h], h));
});

// Made-up companies in the layout of a real outreach sheet.
const SHEET = [
  'Company,X handle,LinkedIn / other socials,Public email,X DM draft,Email subject,Notes,Status',
  'Alpha,@alpha_x,Instagram alphagram,hi@alpha.test,"Hi Alpha,\nline two, ""quoted""",Hello,Check first,Email sent Dec 15. X DM not sent',
  'Beta,None found,"Instagram betagram, TikTok @betatok",None found,Hi Beta,,DM on TikTok,"DM draft, not sent"',
  'Gamma,None found,"LinkedIn, YouTube",info@gamma.test,Hi Gamma,,,"DM draft, not sent"',
  'Delta,None live,None on the site,info@delta.test,Hi Delta,,,"Draft, not sent"',
  'Epsilon,@eps (listed on a profile),,hi@eps.test,Hi Epsilon,,,Email sent Dec 29 (kit offered)',
  'Zeta,@zeta,,hi@zeta.test,,,,"Draft, not sent"',
  'Eta,None found,None found,None found,,,,"Skipped, no contact found"',
  'Alpha,@ALPHA_X,,,Hi again,,,"Draft, not sent"'
].join('\n');

test('a real-shaped sheet is sorted into the right groups', () => {
  const rows = planLeadImport(readLeadSheet(SHEET), [], []);
  assert.deepEqual(rows.map((r) => r.kind), ['send', 'send', 'send', 'nowhere', 'contacted', 'nodm', 'skipped', 'known']);
  assert.equal(rows[0].person.dmDraft, 'Hi Alpha,\nline two, "quoted"');
  assert.equal(rows[0].person.stage, 'new');
  assert.match(rows[0].person.notes, /^Check first\nSheet status: Email sent/);
  assert.deepEqual([rows[1].person.platform, rows[1].person.handle, rows[1].person.email], ['TikTok', '@betatok', undefined]);
  assert.equal(rows[2].person.platform, 'LinkedIn');
  assert.ok(leadProfileUrl(rows[2].person).startsWith('https://www.linkedin.com/search/'));
  assert.deepEqual([rows[4].person.handle, rows[4].person.stage, rows[4].send, rows[4].canSend], ['@eps', 'warm', false, true]);
});

test('importing again adds nobody and can only take people out of the queue', () => {
  const leads = [
    { id: '1', name: 'Alpha', handle: '@alpha_x', platform: 'X', stage: 'warm', listId: 'L' },
    { id: '2', name: 'Epsilon', handle: '@eps', platform: 'X', stage: 'new', listId: 'L' },
    { id: '3', name: 'Beta', handle: '', stage: 'new', listId: '', skippedAt: 'x' },
    { id: '4', name: 'Gamma', handle: '', stage: 'new', listId: '' }
  ];
  const rows = planLeadImport(readLeadSheet(SHEET), leads, []);
  assert.deepEqual([0, 1, 2, 4].map((i) => rows[i].kind), ['known', 'known', 'known', 'known']);
  assert.equal(rows[0].fill.stage, undefined);
  assert.equal(rows[0].joinList, undefined);
  assert.equal(rows[4].fill.stage, 'warm');
  assert.equal(rows[1].joinList, undefined);
  assert.equal(rows[2].joinList, true);
  assert.equal(planLeadImport(readLeadSheet(SHEET), leads, [{ leadId: '4', status: 'sent' }])[2].joinList, undefined);
});

test('a simple list with no DM or status column still goes to the queue', () => {
  const rows = planLeadImport(readLeadSheet('My leads\nName;Email;Role\nAde;ade@x.test;Founder'), [], []);
  assert.deepEqual(rows.map((r) => [r.kind, r.person.name, r.person.role]), [['send', 'Ade', 'Founder']]);
});

test('daily queue skips contacted, skipped and non-new people, and counts today', () => {
  const lead = (id, extra) => ({ id, listId: 'L', stage: 'new', createdAt: '2026-12-0' + id + 'T00:00:00Z', ...extra });
  const leads = [lead('1'), lead('2'), lead('3', { stage: 'warm' }), lead('4', { skippedAt: 'x' }), lead('5'), lead('6', { listId: 'other' }), lead('7')];
  const outbox = [
    { leadId: '2', status: 'sent', sentAt: '2026-12-14T09:00:00Z' },
    { leadId: '2', status: 'sent', sentAt: '2026-12-14T10:00:00Z', followUpOf: 'm' }
  ];
  const q = buildDailyQueue(leads, outbox, 'L', 3, '2026-12-14');
  assert.equal(q.sentToday, 1);
  assert.equal(q.waiting, 3);
  assert.deepEqual(q.queue.map((l) => l.id), ['1', '5']);
});

test('profile links and channels follow the platform', () => {
  assert.equal(leadProfileUrl({ handle: '@dana', platform: 'Instagram' }), 'https://www.instagram.com/dana/');
  assert.equal(leadProfileUrl({ handle: 'ade', platform: 'X' }), 'https://x.com/ade');
  assert.equal(leadProfileUrl({ handle: '@clip', platform: 'TikTok' }), 'https://www.tiktok.com/@clip');
  assert.equal(leadProfileUrl({ handle: 'https://linkedin.com/in/a', platform: 'LinkedIn' }), 'https://linkedin.com/in/a');
  assert.equal(leadProfileUrl({ handle: '', website: 'javascript:alert(1)' }), '');
  assert.equal(channelForLead({ platform: 'Instagram' }), 'Instagram DM');
  assert.equal(channelForLead({ platform: 'Email' }), 'Email');
});

test('lists from two teammates both survive a sync', () => {
  const m = mergeWorkspaces({ leadLists: [{ id: 'a', updatedAt: '2026-12-14T00:00:00Z' }] }, { leadLists: [{ id: 'b', updatedAt: '2026-12-14T00:00:00Z' }] });
  assert.deepEqual(m.leadLists.map((l) => l.id).sort(), ['a', 'b']);
});

console.log(`\n${passed} tests passed`);
