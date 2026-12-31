/**
 * Posterix sync API, shared by every host (Cloudflare worker, local Node
 * server, Vercel function). No dependencies.
 *
 *   handleApi(request, store) -> Promise<Response>
 *
 * `request` is a standard Web Request. `store` is any key/value storage:
 *   { get(key) -> Promise<string|null>, put(key, text) -> Promise<void> }
 *
 * Routes:
 *   GET  /api/health
 *   GET  /api/data?key=WORKSPACE_KEY
 *   PUT  /api/data?key=WORKSPACE_KEY          { data: {...} }  -> merges, returns { ok, data }
 *   GET  /api/send-queue?key=WORKSPACE_KEY
 *   POST /api/outbox/update?key=WORKSPACE_KEY { id, status, sendError? }
 *   Gmail routes (/api/google/*, /api/email/*): see lib/gmail.js.
 *   AI routes (/api/ai/status, /api/ai/run): see lib/ai.js.
 *   Clear your day, prepared ahead by AI (/api/prepare/*): see lib/prepare.js.
 *   Posting + stats routes (/api/social/*): see lib/posting.js.
 *   Client link routes (/api/client/*): see lib/client-link.js.
 *   Results dashboard (/api/results/*): see lib/results.js.
 *   AI apps such as Claude and ChatGPT: /api/mcp (lib/mcp.js), connected through /api/oauth-* (lib/oauth.js).
 *   Sign-in and workspace membership (/api/auth/*, /api/workspaces/*): see lib/auth.js.
 *   Once sign-in is set up, every workspace route needs a signed-in member.
 *
 * Nothing sends automatically. Email goes out through Gmail only when a person
 * presses Send on a message they already approved.
 */
import { handleGmailRoute, handleGoogleCallback, GMAIL_PATHS } from './gmail.js';
import { handleAiRoute, AI_PATHS } from './ai.js';
import { handlePrepareRoute, runScheduledPrepare, PREPARE_PATHS } from './prepare.js';
import { AUTH_PATHS, WORKSPACE_PATHS, publicBase, authConfig, authorizeWorkspace, handleAuthRoute, handleWorkspaceRoute, isSignInState, handleSignInCallback } from './auth.js';
import { handleClientTeamRoute, handleClientPublicRoute, CLIENT_TEAM_PATHS, CLIENT_PUBLIC_PATHS } from './client-link.js';
import { handleSocialRoute, handleSocialCallback, SOCIAL_PATHS } from './posting.js';
import { handleResultsRoute, RESULTS_PATHS } from './results.js';
import { handleOauthRoute, OAUTH_PATHS, OAUTH_WELL_KNOWN } from './oauth.js';
import { handleMcp } from './mcp.js';

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,PUT,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Accept',
  'Access-Control-Max-Age': '86400'
};

const ALLOWED_STATUSES = ['draft', 'approved', 'sending', 'sent', 'failed'];
const MAX_BODY_CHARS = 5 * 1024 * 1024;

  // BEGIN POSTERIX MERGE (keep identical in posterix.html, app.js, _worker.js and server.js)
  // Merges two copies of a workspace item by item, so edits from different
  // people and devices are combined instead of one copy replacing the other.
  // The newest version of each item wins (by updatedAt). Deleted items are
  // remembered in `deleted` (id -> deletedAt) so they do not come back.
  var MERGE_COLLECTIONS = ['clients', 'leads', 'drafts', 'accounts', 'outbox', 'templates', 'campaigns', 'campaignItems', 'leadLists', 'postStats', 'reports', 'approvals', 'clientResults', 'clientMessages', 'goals', 'onboarding'];
  var TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

  function mergeTime(value) {
    var t = Date.parse(value || '');
    return Number.isNaN(t) ? 0 : t;
  }

  function mergeWorkspaces(local, remote) {
    var a = local && typeof local === 'object' && !Array.isArray(local) ? local : {};
    var b = remote && typeof remote === 'object' && !Array.isArray(remote) ? remote : {};
    var merged = Object.assign({}, b, a);

    var deleted = {};
    [a.deleted, b.deleted].forEach(function (map) {
      if (!map || typeof map !== 'object') return;
      Object.keys(map).forEach(function (id) {
        if (typeof map[id] !== 'string') return;
        if (!deleted[id] || mergeTime(map[id]) > mergeTime(deleted[id])) deleted[id] = map[id];
      });
    });
    var cutoff = Date.now() - TOMBSTONE_TTL_MS;
    Object.keys(deleted).forEach(function (id) {
      if (mergeTime(deleted[id]) < cutoff) delete deleted[id];
    });
    merged.deleted = deleted;

    MERGE_COLLECTIONS.forEach(function (name) {
      var byId = {};
      var order = [];
      [a[name], b[name]].forEach(function (list) {
        if (!Array.isArray(list)) return;
        list.forEach(function (item) {
          if (!item || typeof item !== 'object' || typeof item.id !== 'string') return;
          var existing = byId[item.id];
          if (!existing) {
            byId[item.id] = item;
            order.push(item.id);
          } else if (mergeTime(item.updatedAt) > mergeTime(existing.updatedAt)) {
            byId[item.id] = item;
          }
        });
      });
      var items = order.map(function (id) { return byId[id]; }).filter(function (item) {
        var gone = deleted[item.id];
        return !gone || mergeTime(item.updatedAt) > mergeTime(gone);
      });
      if (name === 'drafts' || name === 'outbox') {
        // Newest first, keeping the original order inside a batch.
        items = items.map(function (item, i) { return { item: item, i: i }; })
          .sort(function (x, y) { return (mergeTime(y.item.createdAt) - mergeTime(x.item.createdAt)) || (x.i - y.i); })
          .map(function (x) { return x.item; });
      } else {
        // Oldest first, so every device lists things in the same order.
        items = items.map(function (item, i) { return { item: item, i: i }; })
          .sort(function (x, y) { return (mergeTime(x.item.createdAt) - mergeTime(y.item.createdAt)) || (x.i - y.i); })
          .map(function (x) { return x.item; });
      }
      merged[name] = items;
    });

    if (mergeTime(b.promptNotesUpdatedAt) > mergeTime(a.promptNotesUpdatedAt)) {
      merged.promptNotes = b.promptNotes;
      merged.promptNotesUpdatedAt = b.promptNotesUpdatedAt;
    }
    merged.updatedAt = mergeTime(b.updatedAt) > mergeTime(a.updatedAt) ? b.updatedAt : a.updatedAt;
    merged.syncRevision = Math.max(Number(a.syncRevision) || 0, Number(b.syncRevision) || 0);
    return merged;
  }

  // Same content, ignoring the order of items, per-device fields and timestamps of the whole workspace.
  function workspaceSignature(ws) {
    var w = ws || {};
    var out = { deleted: w.deleted || {}, promptNotes: w.promptNotes || '' };
    MERGE_COLLECTIONS.forEach(function (name) {
      out[name] = (Array.isArray(w[name]) ? w[name] : []).map(function (item) {
        return item && item.id + '@' + item.updatedAt;
      }).sort();
    });
    out.deleted = Object.keys(out.deleted).sort().map(function (id) { return id + '@' + w.deleted[id]; });
    return JSON.stringify(out);
  }
  // END POSTERIX MERGE

export { mergeWorkspaces, workspaceSignature };

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS
    }
  });
}

export function normalizeKey(raw) {
  const key = String(raw == null ? '' : raw).trim();
  if (key.length < 3 || key.length > 80) return '';
  if (!/^[A-Za-z0-9._-]+$/.test(key)) return '';
  return key;
}

export function storageKey(key) {
  return 'workspace:' + key;
}

async function readWorkspace(store, key) {
  const text = await store.get(storageKey(key));
  if (!text) return null;
  try {
    const value = typeof text === 'string' ? JSON.parse(text) : text;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch (err) {
    return null;
  }
}

async function writeWorkspace(store, key, value) {
  const text = JSON.stringify(value);
  if (text.length > MAX_BODY_CHARS) throw new Error('Workspace data is too large.');
  await store.put(storageKey(key), text);
}

async function readJsonBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) throw new Error('Request body is too large.');
  if (!text) return {};
  return JSON.parse(text);
}

export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin || origin === 'null') {
    // No Origin header: only same-site navigations and non-browser tools get here.
    const site = request.headers.get('sec-fetch-site');
    return !site || site === 'same-origin' || site === 'none';
  }
  try {
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || new URL(request.url).host;
    return new URL(origin).host === host;
  } catch (e) {
    return false;
  }
}

export async function handleApi(request, store, env) {
  if (!env) env = typeof process !== 'undefined' && process.env ? process.env : {};
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (path === '/api/health') {
    return json(200, { ok: true, app: 'posterix', storage: !!store, merge: true, version: 3, auth: authConfig(env) });
  }

  // Claude, ChatGPT and other AI apps. They call from their own servers with a
  // token, not a cookie; the pages a person uses check the origin themselves.
  const oauthPath = OAUTH_WELL_KNOWN.find((p) => path === p || path.startsWith(p + '/')) || path;
  if (path === '/api/mcp' || OAUTH_PATHS.indexOf(oauthPath) !== -1 || OAUTH_WELL_KNOWN.indexOf(oauthPath) !== -1) {
    if (!store) return json(503, { ok: false, code: 'NO_STORAGE', error: 'Posterix storage is not configured on this host.' });
    try {
      return path === '/api/mcp'
        ? await handleMcp(request, store, env, { json, readWorkspace, writeWorkspace })
        : await handleOauthRoute(oauthPath, request, store, env, { json, sameOrigin });
    } catch (err) {
      return json(500, { ok: false, error: 'Something went wrong on our side. Try again in a moment.' });
    }
  }

  // Cookies sign people in, so refuse changes sent from other websites.
  if (request.method !== 'GET' && request.method !== 'HEAD' && authConfig(env).required && !sameOrigin(request)) {
    return json(403, { ok: false, code: 'CROSS_SITE', error: 'Requests from other websites are not allowed.' });
  }

  if (path === '/api/google/callback') {
    if (!store) return json(503, { ok: false, code: 'NO_STORAGE', error: 'Posterix storage is not configured on this host.' });
    // One Google redirect address serves both sign-in and Gmail connections.
    if (await isSignInState(store, url.searchParams.get('state'))) return handleSignInCallback(request, store, env);
    return handleGoogleCallback(request, store, env, json);
  }

  if (path === '/api/social/callback') {
    if (!store) return json(503, { ok: false, code: 'NO_STORAGE', error: 'Posterix storage is not configured on this host.' });
    return handleSocialCallback(request, store, env, json);
  }

  // A client opening their private link has no account: the link's secret is checked instead.
  if (CLIENT_PUBLIC_PATHS.indexOf(path) !== -1) {
    if (!store) return json(503, { ok: false, code: 'NO_STORAGE', error: 'Posterix storage is not configured on this host.' });
    try {
      return await handleClientPublicRoute(path, request, store, env, { json, readWorkspace, writeWorkspace });
    } catch (err) {
      return json(500, { ok: false, error: 'Something went wrong on our side. Try again in a moment.' });
    }
  }

  const isAuthPath = AUTH_PATHS.indexOf(path) !== -1;
  const isWorkspacePath = WORKSPACE_PATHS.indexOf(path) !== -1;
  if (!isAuthPath && !isWorkspacePath && path !== '/api/data' && path !== '/api/send-queue' && path !== '/api/outbox/update' && GMAIL_PATHS.indexOf(path) === -1 && AI_PATHS.indexOf(path) === -1 && SOCIAL_PATHS.indexOf(path) === -1 && PREPARE_PATHS.indexOf(path) === -1 && RESULTS_PATHS.indexOf(path) === -1 && CLIENT_TEAM_PATHS.indexOf(path) === -1) {
    return json(404, { ok: false, error: 'Unknown API route.' });
  }

  if (!store) {
    return json(503, { ok: false, code: 'NO_STORAGE', error: 'Posterix storage is not configured on this host.' });
  }

  // The nightly timer has no user or workspace of its own.
  if (path === '/api/prepare/cron') {
    return runScheduledPrepare(request, store, env, { json, readWorkspace, writeWorkspace, mergeWorkspaces });
  }

  if (isAuthPath || isWorkspacePath) {
    try {
      return isAuthPath
        ? await handleAuthRoute(path, request, store, env, json, { normalizeKey })
        : await handleWorkspaceRoute(path, request, store, env, json, { normalizeKey, readWorkspace, writeWorkspace, mergeWorkspaces });
    } catch (err) {
      return json(500, { ok: false, error: 'Posterix server error: ' + (err && err.message ? err.message : 'unknown') });
    }
  }

  const key = normalizeKey(url.searchParams.get('key'));
  if (!key) {
    return json(400, {
      ok: false,
      code: 'BAD_KEY',
      error: 'Workspace key must be 3-80 characters using letters, numbers, dots, dashes or underscores.'
    });
  }

  const denied = await authorizeWorkspace(request, store, env, key, json);
  if (denied) return denied;

  try {
    if (AI_PATHS.indexOf(path) !== -1) {
      return await handleAiRoute(path, request, store, env, key, json);
    }

    if (PREPARE_PATHS.indexOf(path) !== -1) {
      return await handlePrepareRoute(path, request, store, env, key, { json, readWorkspace, writeWorkspace, mergeWorkspaces });
    }

    if (CLIENT_TEAM_PATHS.indexOf(path) !== -1) {
      return await handleClientTeamRoute(path, request, store, env, key, { json, readWorkspace, publicBase });
    }

    if (SOCIAL_PATHS.indexOf(path) !== -1) {
      return await handleSocialRoute(path, request, store, env, key, { json, readWorkspace, writeWorkspace });
    }

    if (RESULTS_PATHS.indexOf(path) !== -1) {
      return await handleResultsRoute(path, request, store, env, key, { json });
    }

    if (GMAIL_PATHS.indexOf(path) !== -1) {
      return await handleGmailRoute(path, request, store, env, key, { json, readWorkspace, writeWorkspace });
    }

    if (path === '/api/data') {
      if (request.method === 'GET') {
        return json(200, { ok: true, data: await readWorkspace(store, key) });
      }
      if (request.method === 'PUT' || request.method === 'POST') {
        let parsed;
        try {
          parsed = await readJsonBody(request);
        } catch (err) {
          return json(400, { ok: false, error: err && err.message ? err.message : 'Invalid JSON.' });
        }
        const incoming = parsed && parsed.data !== undefined ? parsed.data : parsed;
        if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
          return json(400, { ok: false, error: 'Invalid data. Expected a JSON object.' });
        }
        const existing = await readWorkspace(store, key);
        // Never replace the shared copy wholesale: combine it with what was sent.
        const merged = existing ? mergeWorkspaces(incoming, existing) : mergeWorkspaces(incoming, {});
        await writeWorkspace(store, key, merged);
        return json(200, { ok: true, data: merged });
      }
      return json(405, { ok: false, error: 'Method not allowed.' });
    }

    if (path === '/api/send-queue') {
      if (request.method !== 'GET') return json(405, { ok: false, error: 'Method not allowed.' });
      const data = (await readWorkspace(store, key)) || {};
      const outbox = Array.isArray(data.outbox) ? data.outbox : [];
      const accounts = Array.isArray(data.accounts) ? data.accounts : [];
      const items = outbox
        .filter((m) => m && ['approved', 'sending', 'failed'].includes(m.status))
        .map((m) => ({ ...m, account: accounts.find((a) => a.id === m.accountId) || null }));
      return json(200, { ok: true, items, count: items.length });
    }

    // /api/outbox/update
    if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });
    let payload;
    try {
      payload = await readJsonBody(request);
    } catch (err) {
      return json(400, { ok: false, error: 'Invalid request.' });
    }
    const data = await readWorkspace(store, key);
    if (!data) return json(404, { ok: false, error: 'No data found for this workspace key yet.' });
    const outbox = Array.isArray(data.outbox) ? data.outbox : [];
    const item = outbox.find((m) => m && m.id === payload.id);
    if (!item) return json(404, { ok: false, error: 'Message not found.' });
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
    await writeWorkspace(store, key, data);
    return json(200, { ok: true, item });
  } catch (err) {
    return json(500, { ok: false, error: 'Posterix server error: ' + (err && err.message ? err.message : 'unknown') });
  }
}
