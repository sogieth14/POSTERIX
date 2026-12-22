// Vercel Functions entry for the Posterix API. The API logic itself lives in
// lib/api.js (shared with the Cloudflare worker and server.js); this file only
// plugs in Redis storage and a write lock.
import { handleApi } from '../../lib/api.js';
import { createStore, withLock } from './redis-store.js';

const store = createStore();

async function handle(request) {
  const url = new URL(request.url);
  const writes = request.method === 'PUT' || request.method === 'POST';
  const workspace = url.searchParams.get('key');
  if (writes && store && workspace) {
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
