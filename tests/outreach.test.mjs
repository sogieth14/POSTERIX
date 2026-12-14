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

const { parseLeadRows, buildDailyQueue, leadProfileUrl, channelForLead } = new Function(block('app.js') + '\nreturn { parseLeadRows, buildDailyQueue, leadProfileUrl, channelForLead };')();

test('pasted CSV with a header maps known and alias columns', () => {
  const rows = parseLeadRows('Full Name,Instagram,Platform,Company,Trigger,Hook\nDana Okafor,@dana,Instagram,"Glow, Ltd",opened 2nd location,loved the pricing reel\n\n');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { name: 'Dana Okafor', handle: '@dana', platform: 'Instagram', company: 'Glow, Ltd', signal: 'opened 2nd location', detail: 'loved the pricing reel' });
});

test('rows without a header use the default column order; tabs work', () => {
  const rows = parseLeadRows('Ade\t@ade\tX\tade@x.co');
  assert.deepEqual(rows[0], { name: 'Ade', handle: '@ade', platform: 'X', email: 'ade@x.co' });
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
