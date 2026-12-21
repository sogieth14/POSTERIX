// Upstash Redis (Vercel Marketplace) store for Posterix, over the REST API.
// No dependencies. Vercel's Upstash integration sets KV_REST_API_URL / KV_REST_API_TOKEN;
// a direct Upstash setup uses UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';

async function redis(command) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error('Storage error: ' + (body.error || res.status));
  return body.result;
}

export function createStore() {
  if (!URL_ || !TOKEN) return null;
  return {
    // Lets a route that has no workspace key in its address take the same write lock.
    lock: withLock,
    async get(key) {
      const value = await redis(['GET', key]);
      return value == null ? null : String(value);
    },
    // Optional third argument: expire the key after this many seconds.
    // An empty value deletes the key.
    async put(key, text, ttlSeconds) {
      if (text === '' || text == null) { await redis(['DEL', key]); return; }
      const ttl = Math.floor(Number(ttlSeconds) || 0);
      await redis(ttl > 0 ? ['SET', key, text, 'EX', String(ttl)] : ['SET', key, text]);
    },
    // Lets slow jobs (lib/prepare.js) lock only around each save.
    withLock
  };
}

// Short per-workspace lock so two saves at the same moment can't interleave
// their read-merge-write. Best effort: if the lock can't be had in ~4s we go ahead.
export async function withLock(name, fn) {
  if (!URL_ || !TOKEN || !name) return fn();
  const lockKey = 'lock:' + name;
  const token = Math.random().toString(36).slice(2);
  let held = false;
  for (let i = 0; i < 40 && !held; i++) {
    held = (await redis(['SET', lockKey, token, 'NX', 'PX', '8000'])) === 'OK';
    if (!held) await new Promise((r) => setTimeout(r, 100));
  }
  try {
    return await fn();
  } finally {
    if (held) {
      // Release only our own lock.
      await redis(['EVAL',
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        '1', lockKey, token]).catch(() => {});
    }
  }
}
