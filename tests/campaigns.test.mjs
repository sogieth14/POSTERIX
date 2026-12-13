// Run: node tests/campaigns.test.mjs
// Checks the campaign money math (clipping, UGC, paid ads) and that
// campaigns sync item by item like the rest of the workspace.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { mergeWorkspaces } from '../lib/api.js';

const root = new URL('..', import.meta.url);
const block = (file) => {
  const s = fs.readFileSync(new URL(file, root), 'utf8');
  const a = s.indexOf('// BEGIN POSTERIX CAMPAIGN MATH');
  const b = s.indexOf('// END POSTERIX CAMPAIGN MATH');
  assert.ok(a >= 0 && b > a, file + ' has no campaign math block');
  return s.slice(a, b);
};
let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log('ok - ' + name); };

test('campaign math is identical in posterix.html and app.js', () => {
  assert.equal(block('posterix.html'), block('app.js'));
});

const { campaignItemValue, campaignSummary } = new Function(block('app.js') + '\nreturn { campaignItemValue, campaignSummary };')();

test('clipping pays per 1,000 views and respects the per-clip cap', () => {
  const c = { id: 'c', type: 'clipping', rate: 1.5, capPerItem: 100 };
  assert.equal(campaignItemValue(c, { views: 20000 }), 30);
  assert.equal(campaignItemValue(c, { views: 1000000 }), 100);
  assert.equal(campaignItemValue(c, { views: -5 }), 0);
});

test('clipping summary splits expected, approved, paid and owed', () => {
  const c = { id: 'c', type: 'clipping', rate: 2, budget: 500, rules: 'tag @brand' };
  const items = [
    { campaignId: 'c', views: 10000, status: 'submitted' },
    { campaignId: 'c', views: 50000, status: 'approved', rulesOk: true },
    { campaignId: 'c', views: 25000, status: 'paid' },
    { campaignId: 'c', views: 90000, status: 'rejected' },
    { campaignId: 'other', views: 99999, status: 'approved' }
  ];
  const s = campaignSummary(c, items);
  assert.equal(s.items, 4);
  assert.equal(s.expected, 170);
  assert.equal(s.approved, 150);
  assert.equal(s.paid, 50);
  assert.equal(s.owed, 100);
  assert.equal(s.budgetLeft, 350);
  assert.equal(s.rulesMissing, 1);
});

test('UGC uses the item fee, else the campaign flat rate', () => {
  const c = { id: 'u', type: 'ugc', rate: 150 };
  const items = [
    { campaignId: 'u', status: 'approved' },
    { campaignId: 'u', status: 'posted', amount: 300 },
    { campaignId: 'u', status: 'in_review' }
  ];
  const s = campaignSummary(c, items);
  assert.equal(s.expected, 600);
  assert.equal(s.approved, 450);
  assert.equal(s.owed, 450);
});

test('paid ads total spend, cost per result and ROAS', () => {
  const c = { id: 'a', type: 'ads', budget: 1000 };
  const items = [
    { campaignId: 'a', spend: 200, results: 10, revenue: 600 },
    { campaignId: 'a', spend: 100, results: 5, revenue: 300 }
  ];
  const s = campaignSummary(c, items);
  assert.equal(s.spend, 300);
  assert.equal(s.costPerResult, 20);
  assert.equal(s.roas, 3);
  assert.equal(s.budgetLeft, 700);
  assert.equal(s.expected, 0);
});

test('campaigns and their items from two people are both kept when syncing', () => {
  const t = (m) => new Date(Date.UTC(2026, 11, 13, 12, m)).toISOString();
  const m = mergeWorkspaces(
    { campaigns: [{ id: 'c1', name: 'Mine', updatedAt: t(1) }], campaignItems: [{ id: 'i1', campaignId: 'c1', views: 5, updatedAt: t(1) }] },
    { campaigns: [{ id: 'c1', name: 'Theirs, newer', updatedAt: t(2) }], campaignItems: [{ id: 'i2', campaignId: 'c1', views: 9, updatedAt: t(1) }] }
  );
  assert.equal(m.campaigns.length, 1);
  assert.equal(m.campaigns[0].name, 'Theirs, newer');
  assert.deepEqual(m.campaignItems.map((i) => i.id).sort(), ['i1', 'i2']);
});

console.log(`\n${passed} tests passed`);
