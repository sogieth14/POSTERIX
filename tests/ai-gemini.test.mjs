// Run: node tests/ai-gemini.test.mjs
// Checks the built-in AI routes on the free Gemini provider, against a local stand-in.
import http from 'node:http';
import assert from 'node:assert/strict';
import { handleApi } from '../lib/api.js';

const calls = [];
let reply = { text: 'Hey Dana, quick idea for the new studio?' };
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    calls.push({ path: req.url, headers: req.headers, body: JSON.parse(body || '{}') });
    if (reply.status) {
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { code: reply.status, message: reply.message || 'x', status: reply.statusText || 'X' } }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (reply.blocked) return res.end(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }));
    res.end(JSON.stringify({
      candidates: [{
        content: { role: 'model', parts: [{ text: 'thinking...', thought: true }, { text: reply.text }] },
        finishReason: reply.finish || 'STOP'
      }]
    }));
  });
});
await new Promise((r) => mock.listen(0, r));
const base = 'http://127.0.0.1:' + mock.address().port;

const mem = new Map();
const store = { get: async (k) => (mem.has(k) ? mem.get(k) : null), put: async (k, v) => { mem.set(k, v); } };
const env = { GEMINI_API_KEY: 'g-key', GEMINI_BASE_URL: base };
const call = async (path, body, e) => {
  const res = await handleApi(new Request('http://x' + path, body ? { method: 'POST', body: JSON.stringify(body) } : {}), store, e || env);
  return { status: res.status, body: await res.json() };
};

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok - ' + name); };

await test('status reports Gemini and its default model', async () => {
  const r = await call('/api/ai/status?key=gws1');
  assert.equal(r.body.configured, true);
  assert.equal(r.body.provider, 'gemini');
  assert.match(r.body.model, /^gemini-/);
});

await test('opener runs on Gemini with the key in a header, and thoughts are dropped', async () => {
  const r = await call('/api/ai/run?key=gws1', { task: 'opener', input: { name: 'Dana', signal: 'opening a 2nd studio' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.text, 'Hey Dana, quick idea for the new studio?');
  const last = calls.at(-1);
  assert.match(last.path, /^\/v1beta\/models\/gemini-[a-z0-9.-]+:generateContent$/);
  assert.equal(last.headers['x-goog-api-key'], 'g-key');
  assert.ok(!last.path.includes('g-key'));
  assert.match(last.body.systemInstruction.parts[0].text, /under 60 words/);
  assert.match(last.body.contents[0].parts[0].text, /Their timing signal: opening a 2nd studio/);
});

await test('Gemini wins when both keys are set, unless Anthropic is picked', async () => {
  const both = { ...env, ANTHROPIC_API_KEY: 'a-key' };
  assert.equal((await call('/api/ai/status?key=gws1', null, both)).body.provider, 'gemini');
  assert.equal((await call('/api/ai/status?key=gws1', null, { ...both, POSTERIX_AI_PROVIDER: 'anthropic' })).body.provider, 'anthropic');
  assert.equal((await call('/api/ai/status?key=gws1', null, { ANTHROPIC_API_KEY: 'a-key' })).body.provider, 'anthropic');
});

await test('a model override is used only if it is a Gemini model', async () => {
  await call('/api/ai/run?key=gws1', { task: 'brief', input: { campaign: 'X' } }, { ...env, POSTERIX_AI_MODEL: 'gemini-3.8-flash' });
  assert.match(calls.at(-1).path, /gemini-3\.8-flash:/);
  const s = await call('/api/ai/status?key=gws1', null, { ...env, POSTERIX_AI_MODEL: 'claude-haiku-5-5' });
  assert.match(s.body.model, /^gemini-/);
});

await test('safety blocks come back as a clear refusal', async () => {
  reply = { blocked: true };
  assert.equal((await call('/api/ai/run?key=gws1', { task: 'caption', input: { title: 'clip' } })).body.code, 'REFUSED');
  reply = { text: '', finish: 'SAFETY' };
  assert.equal((await call('/api/ai/run?key=gws1', { task: 'caption', input: { title: 'clip' } })).body.code, 'REFUSED');
});

await test('a bad key, a missing model and the free limit give plain messages without leaking details', async () => {
  reply = { status: 400, message: 'API key not valid. Please pass a valid API key.', statusText: 'INVALID_ARGUMENT' };
  let r = await call('/api/ai/run?key=gws2', { task: 'brief', input: { campaign: 'X' } });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /GEMINI_API_KEY/);
  assert.ok(!JSON.stringify(r.body).includes('Please pass'));
  reply = { status: 404 };
  r = await call('/api/ai/run?key=gws2', { task: 'brief', input: { campaign: 'X' } });
  assert.match(r.body.error, /model was not found/);
  reply = { status: 429 };
  r = await call('/api/ai/run?key=gws2', { task: 'brief', input: { campaign: 'X' } });
  assert.match(r.body.error, /free daily limit/);
});

mock.close();
console.log('\n' + passed + ' tests passed');
