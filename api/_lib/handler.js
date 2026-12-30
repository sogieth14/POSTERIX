// Vercel Functions entry for the Posterix API. The API logic itself lives in
// lib/api.js (shared with the Cloudflare worker and server.js); this file only
// plugs in Redis storage and a write lock.
import { handleApi } from '../../lib/api.js';
import { createStore, withLock } from './redis-store.js';
import waitlistLib from '../../waitlist/lib/subscribe.js';

const store = createStore();

// Waitlist signups. The waitlist page is also served from GitHub Pages, which has no
// server, so it posts here (cross-site, no cookies). Same logic and Redis set
// (waitlist:emails) as the waitlist's own Vercel project.
const WAITLIST_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store'
};

export async function handleWaitlist(request, env = process.env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: WAITLIST_CORS });
  const reply = (status, body) =>
    new Response(JSON.stringify(body), { status, headers: { ...WAITLIST_CORS, 'Content-Type': 'application/json' } });
  if (request.method !== 'POST') return reply(405, { ok: false, error: 'Use POST.' });
  let body = {};
  try { body = JSON.parse((await request.text()).slice(0, 4000)); } catch (e) { body = {}; }
  const ip = String(request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  const out = await waitlistLib.handleSubscribe({
    body,
    ip,
    env: {
      ...env,
      MOCK_EMAIL: '',
      KV_REST_API_URL: env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || '',
      KV_REST_API_TOKEN: env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || ''
    }
  });
  return reply(out.status, out.body);
}

async function handle(request) {
  const url = new URL(request.url);
  if (url.pathname.replace(/\/+$/, '') === '/api/waitlist') return handleWaitlist(request);
  const writes = request.method === 'PUT' || request.method === 'POST';
  const workspace = url.searchParams.get('key');
  // Preparing the day waits on the AI for minutes, so it locks around each save itself.
  const locksItself = url.pathname.startsWith('/api/prepare/');
  if (writes && store && workspace && !locksItself) {
    // Results live under their own keys, so reading the networks never holds up a sync.
    const scope = url.pathname.startsWith('/api/results/') ? 'results:' : 'workspace:';
    return withLock(scope + workspace, () => handleApi(request, store));
  }
  return handleApi(request, store);
}

export const GET = handle;
export const PUT = handle;
export const POST = handle;
export const OPTIONS = handle;
