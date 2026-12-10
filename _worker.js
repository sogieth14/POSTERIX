/**
 * Posterix hosted backend - Cloudflare Pages (advanced mode).
 *
 * This file is picked up automatically by Cloudflare Pages when it sits in the
 * root of the uploaded folder/zip. It serves the same API as server.js:
 *
 *   GET  /api/health
 *   GET  /api/data?key=WORKSPACE_KEY
 *   PUT  /api/data?key=WORKSPACE_KEY          { data: {...} }
 *   GET  /api/send-queue?key=WORKSPACE_KEY
 *   POST /api/outbox/update?key=WORKSPACE_KEY { id, status, sendError? }
 *
 * Setup (one time):
 *   1. Create a KV namespace in Cloudflare (Storage & Databases > KV).
 *   2. Bind it to the Pages project with the variable name POSTERIX_KV.
 *   3. Upload the folder/zip again if Cloudflare asks for a new deployment.
 *
 * Nothing sends automatically. This backend only stores data and the queue.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,PUT,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Accept',
  'Access-Control-Max-Age': '86400'
};

const ALLOWED_STATUSES = ['draft', 'approved', 'sending', 'sent', 'failed'];
const MAX_BODY_CHARS = 5 * 1024 * 1024;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS
    }
  });
}

function normalizeKey(raw) {
  const key = String(raw == null ? '' : raw).trim();
  if (key.length < 3 || key.length > 80) return '';
  if (!/^[A-Za-z0-9._-]+$/.test(key)) return '';
  return key;
}

function storageKey(key) {
  return 'workspace:' + key;
}

async function readWorkspace(env, key) {
  const value = await env.POSTERIX_KV.get(storageKey(key), { type: 'json' });
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

async function writeWorkspace(env, key, value) {
  const text = JSON.stringify(value);
  if (text.length > MAX_BODY_CHARS) throw new Error('Workspace data is too large.');
  await env.POSTERIX_KV.put(storageKey(key), text);
}

async function readJsonBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) throw new Error('Request body is too large.');
  if (!text) return {};
  return JSON.parse(text);
}

async function handleApi(request, env, url) {
  const path = url.pathname;

  if (path === '/api/health') {
    return json(200, {
      ok: true,
      app: 'posterix',
      storage: !!env.POSTERIX_KV,
      version: 1
    });
  }

  if (path !== '/api/data' && path !== '/api/send-queue' && path !== '/api/outbox/update') {
    return json(404, { ok: false, error: 'Unknown API route.' });
  }

  if (!env.POSTERIX_KV) {
    return json(503, {
      ok: false,
      code: 'NO_STORAGE',
      error: 'Posterix storage is not configured. Bind a KV namespace named POSTERIX_KV in the Cloudflare Pages project.'
    });
  }

  const key = normalizeKey(url.searchParams.get('key'));
  if (!key) {
    return json(400, {
      ok: false,
      code: 'BAD_KEY',
      error: 'Workspace key must be 3-80 characters using letters, numbers, dots, dashes or underscores.'
    });
  }

  if (path === '/api/data') {
    if (request.method === 'GET') {
      const data = await readWorkspace(env, key);
      return json(200, { ok: true, data });
    }

    if (request.method === 'PUT' || request.method === 'POST') {
      try {
        const parsed = await readJsonBody(request);
        const data = parsed && parsed.data !== undefined ? parsed.data : parsed;
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          return json(400, { ok: false, error: 'Invalid data. Expected a JSON object.' });
        }
        await writeWorkspace(env, key, data);
        return json(200, { ok: true });
      } catch (err) {
        return json(400, { ok: false, error: err && err.message ? err.message : 'Invalid JSON.' });
      }
    }

    return json(405, { ok: false, error: 'Method not allowed.' });
  }

  if (path === '/api/send-queue') {
    if (request.method !== 'GET') {
      return json(405, { ok: false, error: 'Method not allowed.' });
    }
    const data = (await readWorkspace(env, key)) || {};
    const outbox = Array.isArray(data.outbox) ? data.outbox : [];
    const accounts = Array.isArray(data.accounts) ? data.accounts : [];
    const items = outbox
      .filter((m) => m && ALLOWED_STATUSES.includes(m.status) && m.status !== 'draft' && m.status !== 'sent')
      .map((m) => {
        const account = accounts.find((a) => a.id === m.accountId) || null;
        return { ...m, account };
      });
    return json(200, { ok: true, items, count: items.length });
  }

  // /api/outbox/update
  if (request.method !== 'POST') {
    return json(405, { ok: false, error: 'Method not allowed.' });
  }

  try {
    const payload = await readJsonBody(request);
    const data = await readWorkspace(env, key);
    if (!data) {
      return json(404, { ok: false, error: 'No data found for this workspace key yet.' });
    }

    const outbox = Array.isArray(data.outbox) ? data.outbox : [];
    const item = outbox.find((m) => m && m.id === payload.id);
    if (!item) {
      return json(404, { ok: false, error: 'Message not found.' });
    }

    if (payload.status && !ALLOWED_STATUSES.includes(payload.status)) {
      return json(400, { ok: false, error: 'Invalid status.' });
    }

    const now = new Date().toISOString();
    if (payload.status) item.status = payload.status;
    if (payload.sendError !== undefined) item.sendError = String(payload.sendError || '');
    if (item.status === 'sending' || item.status === 'sent') item.sendError = '';
    item.updatedAt = now;
    if (item.status === 'sent') item.sentAt = now;
    if (item.status === 'approved') item.approvedAt = now;
    if (item.status === 'sending') item.sendRequestedAt = now;
    if (item.status === 'draft') {
      item.approvedAt = '';
      item.sendRequestedAt = '';
    }

    data.outbox = outbox;
    data.syncRevision = (Number(data.syncRevision) || 0) + 1;
    data.updatedAt = now;
    await writeWorkspace(env, key, data);

    return json(200, { ok: true, item });
  } catch (err) {
    return json(400, { ok: false, error: err && err.message ? err.message : 'Invalid request.' });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        return json(500, {
          ok: false,
          error: 'Posterix server error: ' + (err && err.message ? err.message : 'unknown')
        });
      }
    }

    // Never serve the worker source as a file.
    if (url.pathname === '/_worker.js' || url.pathname.endsWith('/_worker.js')) {
      return new Response('Not found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }

    // Make the site root open the app directly.
    if (url.pathname === '/') {
      if (env.ASSETS) {
        const assetUrl = new URL('/posterix.html', url);
        return env.ASSETS.fetch(new Request(assetUrl.toString(), request));
      }
      return Response.redirect(new URL('/posterix.html', url).toString(), 302);
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
};
