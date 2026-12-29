/**
 * Posterix hosted backend - Cloudflare Workers / Pages.
 * Thin wrapper: the API itself lives in lib/api.js (shared with server.js
 * and the Vercel functions). Storage is the KV namespace bound as POSTERIX_KV.
 *
 * Nothing sends automatically. This backend only stores data and the queue.
 */
import { handleApi, json } from './lib/api.js';

function kvStore(env) {
  if (!env.POSTERIX_KV) return null;
  return {
    get: (key) => env.POSTERIX_KV.get(key),
    put: (key, text, ttl) => (text === '' || text == null) ? env.POSTERIX_KV.delete(key)
      : (Number(ttl) >= 60 ? env.POSTERIX_KV.put(key, text, { expirationTtl: Math.floor(Number(ttl)) }) : env.POSTERIX_KV.put(key, text))
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/oauth-')) {
      try {
        return await handleApi(request, kvStore(env), env);
      } catch (err) {
        return json(500, { ok: false, error: 'Posterix server error: ' + (err && err.message ? err.message : 'unknown') });
      }
    }

    // Never serve server-side source as a file.
    if (/\/(_worker|server)\.js$/.test(url.pathname) || url.pathname.startsWith('/lib/')) {
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }

    if (url.pathname === '/') {
      if (env.ASSETS) return env.ASSETS.fetch(new Request(new URL('/posterix.html', url).toString(), request));
      return Response.redirect(new URL('/posterix.html', url).toString(), 302);
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
};
