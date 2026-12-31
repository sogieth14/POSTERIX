// Run: node tests/merge.test.mjs
// Checks the sync merge used by the app and the server.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { mergeWorkspaces, workspaceSignature } from '../lib/api.js';

const root = new URL('..', import.meta.url);
const block = (file) => {
  const s = fs.readFileSync(new URL(file, root), 'utf8');
  const a = s.indexOf('// BEGIN POSTERIX MERGE');
  const b = s.indexOf('// END POSTERIX MERGE');
  assert.ok(a >= 0 && b > a, file + ' has no merge block');
  return s.slice(a, b);
};
let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log('ok - ' + name); };

test('merge code is identical in app and server', () => {
  const api = block('lib/api.js');
  assert.equal(block('posterix.html'), api);
  assert.equal(block('app.js'), api);
});

const t = (m) => new Date(Date.UTC(2026, 11, 13, 12, m)).toISOString();
const lead = (id, name, m) => ({ id, name, createdAt: t(0), updatedAt: t(m) });

test('items added on two devices are both kept', () => {
  const m = mergeWorkspaces({ leads: [lead('a', 'A', 1)] }, { leads: [lead('b', 'B', 1)] });
  assert.deepEqual(m.leads.map((l) => l.id).sort(), ['a', 'b']);
});

test('newer edit of the same item wins, from either side', () => {
  const older = lead('a', 'old', 1), newer = lead('a', 'new', 2);
  assert.equal(mergeWorkspaces({ leads: [older] }, { leads: [newer] }).leads[0].name, 'new');
  assert.equal(mergeWorkspaces({ leads: [newer] }, { leads: [older] }).leads[0].name, 'new');
});

test('deleted item stays deleted', () => {
  const m = mergeWorkspaces({ leads: [], deleted: { a: t(5) } }, { leads: [lead('a', 'A', 1)] });
  assert.equal(m.leads.length, 0);
  assert.equal(m.deleted.a, t(5));
});

test('edit made after a delete brings the item back', () => {
  const m = mergeWorkspaces({ leads: [lead('a', 'A', 9)] }, { deleted: { a: t(5) } });
  assert.equal(m.leads.length, 1);
});

test('per-device choices (active client) come from the local copy', () => {
  const m = mergeWorkspaces({ activeClientId: 'mine' }, { activeClientId: 'theirs' });
  assert.equal(m.activeClientId, 'mine');
});

test('merge is order independent for content', () => {
  const x = { leads: [lead('a', 'A', 3), lead('b', 'B', 1)], deleted: { c: t(2) } };
  const y = { leads: [lead('b', 'B2', 4), lead('c', 'C', 1)] };
  assert.equal(workspaceSignature(mergeWorkspaces(x, y)).length, workspaceSignature(mergeWorkspaces(y, x)).length);
  const ids = (w) => w.leads.map((l) => l.id + l.name).sort().join();
  assert.equal(ids(mergeWorkspaces(x, y)), ids(mergeWorkspaces(y, x)));
});

test('drafts are newest first', () => {
  const d = (id, c) => ({ id, createdAt: t(c), updatedAt: t(c) });
  const m = mergeWorkspaces({ drafts: [d('old', 1)] }, { drafts: [d('new', 5)] });
  assert.deepEqual(m.drafts.map((x) => x.id), ['new', 'old']);
});

test('prompt notes: newest wins', () => {
  const m = mergeWorkspaces({ promptNotes: 'a', promptNotesUpdatedAt: t(1) }, { promptNotes: 'b', promptNotesUpdatedAt: t(2) });
  assert.equal(m.promptNotes, 'b');
});

test('templates saved on two devices are both kept, deletes stick', () => {
  const tp = (id, m) => ({ id, name: id, body: 'x', createdAt: t(0), updatedAt: t(m) });
  const m = mergeWorkspaces({ templates: [tp('a', 1)] }, { templates: [tp('b', 1), tp('c', 1)], deleted: { c: t(3) } });
  assert.deepEqual(m.templates.map((x) => x.id).sort(), ['a', 'b']);
});

test('two devices end up with the same order, and stop sending once they match', () => {
  const at = (id, m) => ({ id, name: id, createdAt: t(m), updatedAt: t(m) });
  const a = { leads: [at('x', 1), at('z', 3)] };
  const b = { leads: [at('y', 2)] };
  const ab = mergeWorkspaces(a, b), ba = mergeWorkspaces(b, a);
  assert.deepEqual(ab.leads.map((l) => l.id), ['x', 'y', 'z']);
  assert.deepEqual(ba.leads.map((l) => l.id), ['x', 'y', 'z']);
  const same = [at('p', 5), at('q', 5)];
  assert.equal(workspaceSignature({ leads: same }), workspaceSignature({ leads: same.slice().reverse() }));
});

console.log(`\n${passed} tests passed`);
