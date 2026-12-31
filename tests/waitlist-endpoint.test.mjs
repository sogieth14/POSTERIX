// The waitlist page on GitHub Pages posts signups to the live app at /api/waitlist.
import assert from 'node:assert';
import { handleWaitlist } from '../api/_lib/handler.js';

const calls = [];
globalThis.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  calls.push({ url, body });
  // Upstash pipeline: [INCR, EXPIRE] for the rate limit, then [SADD, HSETNX, HSETNX].
  if (body[0][0] === 'INCR') return { ok: true, json: async () => [{ result: 1 }, { result: 1 }] };
  if (body[0][0] === 'SADD') {
    const fresh = body[0][2] !== 'again@x.com';
    return { ok: true, json: async () => [{ result: fresh ? 1 : 0 }, { result: 1 }, { result: 1 }] };
  }
  return { ok: true, json: async () => ({}) };
};
const env = { UPSTASH_REDIS_REST_URL: 'https://redis.test', UPSTASH_REDIS_REST_TOKEN: 't' };
const post = (body, headers = {}) => new Request('https://posterix.vercel.app/api/waitlist', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://sogieth14.github.io', ...headers }, body: JSON.stringify(body)
});

let res = await handleWaitlist(new Request('https://posterix.vercel.app/api/waitlist', { method: 'OPTIONS' }), env);
assert.equal(res.status, 204);
assert.equal(res.headers.get('access-control-allow-origin'), '*', 'GitHub Pages may post here');

res = await handleWaitlist(post({ email: ' New@Agency.com ', source: 'hero' }, { 'x-forwarded-for': '1.2.3.4' }), env);
assert.equal(res.status, 200);
assert.deepEqual(await res.json(), { ok: true, already: false });
const sadd = calls.find((c) => c.body[0][0] === 'SADD');
assert.equal(sadd.url, 'https://redis.test/pipeline');
assert.deepEqual(sadd.body[0], ['SADD', 'waitlist:emails', 'new@agency.com'], 'saved to the waitlist set');

res = await handleWaitlist(post({ email: 'again@x.com' }), env);
assert.deepEqual(await res.json(), { ok: true, already: true });

res = await handleWaitlist(post({ email: 'nope' }), env);
assert.equal(res.status, 400);

res = await handleWaitlist(new Request('https://posterix.vercel.app/api/waitlist'), env);
assert.equal(res.status, 405);

res = await handleWaitlist(post({ email: 'a@b.com' }), {});
assert.equal(res.status, 503, 'no storage and no Resend -> clear error, not a fake success');

console.log('waitlist endpoint tests passed');
