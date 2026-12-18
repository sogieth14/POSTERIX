// Run: node tests/ai.test.mjs
// Checks the built-in AI routes against a local stand-in for the Claude API.
import http from 'node:http';
import assert from 'node:assert/strict';
import { handleApi } from '../lib/api.js';

const calls = [];
let reply = { stop_reason: 'end_turn', text: 'Hey Dana! Quick idea for your launch?' };
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    calls.push({ path: req.url, headers: req.headers, body: JSON.parse(body || '{}') });
    if (reply.status) { res.writeHead(reply.status, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'x', message: 'x' } })); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
      content: reply.text ? [{ type: 'text', text: reply.text }] : [],
      stop_reason: reply.stop_reason, usage: { input_tokens: 10, output_tokens: 10 }
    }));
  });
});
await new Promise((r) => mock.listen(0, r));
const base = 'http://127.0.0.1:' + mock.address().port;

const mem = new Map();
const store = { get: async (k) => (mem.has(k) ? mem.get(k) : null), put: async (k, v) => { mem.set(k, v); } };
const env = { ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: base, POSTERIX_AI_DAILY_CAP: '3' };
const call = async (path, body, e) => {
  const res = await handleApi(new Request('http://x' + path, body ? { method: 'POST', body: JSON.stringify(body) } : {}), store, e || env);
  return { status: res.status, body: await res.json() };
};

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok - ' + name); };

await test('status says off when no key is set', async () => {
  const r = await call('/api/ai/status?key=ws1', null, {});
  assert.equal(r.body.configured, false);
  const run = await call('/api/ai/run?key=ws1', { task: 'opener', input: { name: 'Dana' } }, {});
  assert.equal(run.status, 503);
  assert.equal(run.body.code, 'NOT_CONFIGURED');
});

await test('opener runs on the default model with the key kept server-side', async () => {
  const r = await call('/api/ai/run?key=ws1', { task: 'opener', input: { name: 'Dana', signal: 'opening a 2nd studio', offer: '5 free clips' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.text, 'Hey Dana! Quick idea for your launch?');
  const last = calls.at(-1);
  assert.equal(last.path, '/v1/messages');
  assert.ok(last.headers['x-api-key'] === 'test-key' || last.headers.authorization === 'Bearer test-key');
  assert.equal(last.body.model, 'claude-haiku-5-5');
  assert.match(last.body.messages[0].content, /Their timing signal: opening a 2nd studio/);
  assert.match(last.body.system, /under 60 words/);
});

await test('unknown tasks and empty input are refused without calling the AI', async () => {
  const before = calls.length;
  assert.equal((await call('/api/ai/run?key=ws1', { task: 'anything', input: { x: 'y' } })).status, 400);
  assert.equal((await call('/api/ai/run?key=ws1', { task: 'reply', input: {} })).status, 400);
  assert.equal(calls.length, before);
});

await test('a refusal comes back as a clear message', async () => {
  reply = { stop_reason: 'refusal', text: '' };
  const r = await call('/api/ai/run?key=ws1', { task: 'caption', input: { title: 'clip' } });
  assert.equal(r.status, 422);
  assert.equal(r.body.code, 'REFUSED');
});

await test('the daily cap per workspace is enforced', async () => {
  reply = { stop_reason: 'end_turn', text: 'ok' };
  assert.equal((await call('/api/ai/run?key=ws1', { task: 'brief', input: { campaign: 'X' } })).status, 200);
  const r = await call('/api/ai/run?key=ws1', { task: 'brief', input: { campaign: 'X' } });
  assert.equal(r.status, 429);
  assert.equal(r.body.code, 'DAILY_CAP');
  const other = await call('/api/ai/run?key=ws2', { task: 'brief', input: { campaign: 'X' } });
  assert.equal(other.status, 200);
  const status = await call('/api/ai/status?key=ws1');
  assert.equal(status.body.usedToday, 3);
  assert.equal(status.body.dailyCap, 3);
});

await test('an upstream error is reported without leaking details', async () => {
  reply = { status: 401 };
  const r = await call('/api/ai/run?key=ws3', { task: 'opener', input: { name: 'A' } }, { ...env, POSTERIX_AI_DAILY_CAP: '50' });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /ANTHROPIC_API_KEY/);
});

mock.close();
console.log(`\n${passed} tests passed`);
