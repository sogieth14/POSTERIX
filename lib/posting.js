/**
 * Posterix real posting + post stats. No dependencies; runs on the Cloudflare
 * worker, the local Node server and Vercel functions.
 *
 * Two providers sit behind one switch, so either can be replaced later
 * without touching the app:
 *   - bluesky: Bluesky's own API with an app password. Free, no key needed.
 *   - zernio:  Zernio's posting API (zernio.com) for Instagram, Threads,
 *              LinkedIn, Facebook, TikTok, YouTube, Pinterest and X. Needs
 *              ZERNIO_API_KEY. Zernio's first 2 connected accounts are free;
 *              more accounts, and any X account, need a card on Zernio.
 *
 * Money safety (the defaults cost nothing):
 *   - X stays OFF until the owner sets POSTERIX_X_POSTING=on. X charges per
 *     post ($0.015, or $0.20 with a link), passed through by Zernio.
 *   - Paid X stats reads stay OFF until POSTERIX_X_STATS=on. The free way to
 *     get X numbers is uploading X's own analytics export in the app.
 *   - Every X post needs confirmCost: true, so the app always asks first.
 *   - Posterix never adds a card anywhere. When Zernio says a step needs
 *     payment, the route answers PAYMENT_REQUIRED and nothing is created.
 *
 * Routes (handled from lib/api.js):
 *   GET  /api/social/status?key=WS
 *   GET  /api/social/connect?key=WS&platform=instagram[&return=URL] -> redirect
 *   GET  /api/social/callback?state=...                             -> redirect back
 *   POST /api/social/bluesky?key=WS     { identifier, appPassword }
 *   POST /api/social/disconnect?key=WS  { accountId }
 *   POST /api/social/publish?key=WS     { draftId, accountIds, scheduledFor?, confirmCost? }
 *   POST /api/social/stats?key=WS       { draftId }
 *
 * Env: ZERNIO_API_KEY, POSTERIX_X_POSTING, POSTERIX_X_STATS,
 * POSTERIX_DAILY_POST_CAP (default 30 posts per workspace per day),
 * PUBLIC_URL (optional). Tests: POSTERIX_ZERNIO_MOCK_BASE, POSTERIX_BSKY_MOCK_BASE.
 */

export const SOCIAL_PATHS = [
  '/api/social/status', '/api/social/connect', '/api/social/bluesky',
  '/api/social/disconnect', '/api/social/publish', '/api/social/stats'
];

// Zernio platform slug -> label shown in Posterix.
export const ZERNIO_PLATFORMS = {
  instagram: 'Instagram',
  threads: 'Threads',
  linkedin: 'LinkedIn',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  pinterest: 'Pinterest',
  twitter: 'X (Twitter)'
};
// Networks that need a picture or video; text-only drafts cannot go there yet.
const NEEDS_MEDIA = ['instagram', 'tiktok', 'youtube', 'pinterest'];
const TEXT_LIMITS = { twitter: 280, bluesky: 300, threads: 500, linkedin: 3000, facebook: 63206 };
export const X_PRICES = { post: 0.015, linkPost: 0.2, read: 0.005 };

const DEFAULT_DAILY_CAP = 30;
const STATE_TTL_MS = 15 * 60 * 1000;
const STATS_MIN_GAP_MS = 30 * 60 * 1000;
const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;

function hosts(env) {
  const zm = env && env.POSTERIX_ZERNIO_MOCK_BASE;
  const bm = env && env.POSTERIX_BSKY_MOCK_BASE;
  return {
    zernio: zm ? zm + '/api' : 'https://zernio.com/api',
    bsky: bm ? bm + '/xrpc' : 'https://bsky.social/xrpc',
    bskyPublic: bm ? bm + '/xrpc' : 'https://public.api.bsky.app/xrpc'
  };
}

const on = (v) => /^(1|on|true|yes)$/i.test(String(v || '').trim());
export function settingsFrom(env) {
  const cap = Number(env && env.POSTERIX_DAILY_POST_CAP);
  return {
    zernio: !!(env && env.ZERNIO_API_KEY),
    xPosting: on(env && env.POSTERIX_X_POSTING),
    xStats: on(env && env.POSTERIX_X_STATS),
    dailyCap: Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : DEFAULT_DAILY_CAP
  };
}

// ---------- small helpers ----------
function randomId() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function readJson(store, k) {
  const text = await store.get(k);
  if (!text) return null;
  try { return typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return null; }
}
const today = () => new Date().toISOString().slice(0, 10);
const socialKey = (ws) => 'social:' + ws;
const bskyCredKey = (ws, id) => 'bskycred:' + ws + ':' + id;
const stateKey = (id) => 'socialstate:' + id;
const countKey = (ws, day) => 'postcount:' + ws + ':' + day;

function publicBase(env, request) {
  const fixed = env && env.PUBLIC_URL ? String(env.PUBLIC_URL).replace(/\/+$/, '') : '';
  if (fixed) return fixed;
  const url = new URL(request.url);
  const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  const host = request.headers.get('x-forwarded-host') || url.host;
  return proto + '://' + host;
}
function safeReturn(env, request, raw) {
  const base = publicBase(env, request);
  try {
    const u = new URL(raw || '/posterix.html', base);
    if (u.origin !== new URL(base).origin) return base + '/posterix.html';
    return u.origin + u.pathname;
  } catch (e) {
    return base + '/posterix.html';
  }
}
function redirect(location) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

export function findLinks(text) {
  return String(text || '').match(URL_RE) || [];
}

/** Characters as X counts them: every link counts as 23. */
export function xLength(text) {
  const s = String(text || '');
  let n = Array.from(s.replace(URL_RE, '')).length;
  n += findLinks(s).length * 23;
  return n;
}
function graphemes(text) {
  const s = String(text || '');
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    return Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)).length;
  }
  return Array.from(s).length;
}
export function textLength(platform, text) {
  if (platform === 'twitter') return xLength(text);
  if (platform === 'bluesky') return graphemes(text);
  return Array.from(String(text || '')).length;
}

/** What publishing these accounts would cost in X fees (other networks are free to post). */
export function estimateCost(accounts, text) {
  const xCount = accounts.filter((a) => a.platform === 'twitter').length;
  const each = findLinks(text).length ? X_PRICES.linkPost : X_PRICES.post;
  return { xPosts: xCount, usd: Math.round(xCount * each * 1000) / 1000, hasLink: findLinks(text).length > 0 };
}

// ---------- connection record ----------
export async function readConn(store, ws) {
  const c = (await readJson(store, socialKey(ws))) || {};
  if (!Array.isArray(c.accounts)) c.accounts = [];
  return c;
}
async function writeConn(store, ws, conn) {
  await store.put(socialKey(ws), JSON.stringify(conn));
}
function publicAccount(a) {
  return {
    id: a.id,
    provider: a.provider,
    platform: a.platform,
    label: a.platform === 'bluesky' ? 'Bluesky' : (ZERNIO_PLATFORMS[a.platform] || a.platform),
    username: a.username || '',
    displayName: a.displayName || '',
    needsReconnect: !!a.needsReconnect,
    connectedAt: a.connectedAt || ''
  };
}

// ---------- Zernio ----------
class ProviderError extends Error {
  constructor(message, status, code, extra) {
    super(message);
    this.status = status || 502;
    this.code = code || 'PROVIDER';
    Object.assign(this, extra || {});
  }
}

export async function zernio(env, method, path, body, headers) {
  const res = await fetch(hosts(env).zernio + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + env.ZERNIO_API_KEY,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const payload = await res.json().catch(() => ({}));
  if (res.status === 402 || payload.code === 'PAYMENT_REQUIRED') {
    throw new ProviderError(paymentMessage(payload.reason), 402, 'PAYMENT_REQUIRED', { reason: payload.reason || '' });
  }
  if (!res.ok && res.status !== 207) {
    throw new ProviderError('Zernio: ' + (payload.error || payload.message || ('error ' + res.status)), res.status >= 500 ? 502 : res.status, payload.code || 'PROVIDER');
  }
  return { status: res.status, payload };
}

function paymentMessage(reason) {
  if (reason === 'twitter_passthrough') return 'Connecting X needs a card or prepaid balance on Zernio, because X charges for every post. Nothing was connected or charged.';
  if (reason === 'free_tier_exceeded') return 'Zernio\'s 2 free accounts are already used. A third account needs a card on Zernio. Nothing was connected or charged.';
  return 'This step needs a payment method on Zernio. Nothing was connected or charged.';
}

async function zernioProfileId(env, store, ws, conn) {
  if (conn.zernioProfileId) return conn.zernioProfileId;
  // The workspace key never leaves Posterix: Zernio only sees a hash of it.
  const externalId = 'posterix-' + (await sha256Hex('posterix:' + ws)).slice(0, 32);
  const found = await zernio(env, 'GET', '/v1/profiles?externalId=' + encodeURIComponent(externalId));
  let profile = (found.payload.profiles || [])[0];
  if (!profile) {
    const made = await zernio(env, 'POST', '/v1/profiles', { name: 'Posterix workspace', externalId }, { 'Idempotency-Key': externalId });
    profile = made.payload.profile;
  }
  if (!profile || !profile._id) throw new ProviderError('Zernio did not return a profile.', 502);
  conn.zernioProfileId = profile._id;
  await writeConn(store, ws, conn);
  return profile._id;
}

/** Re-reads this workspace's Zernio accounts, which are the source of truth. */
async function syncZernioAccounts(env, store, ws, conn) {
  if (!conn.zernioProfileId) return conn;
  const r = await zernio(env, 'GET', '/v1/accounts?profileId=' + encodeURIComponent(conn.zernioProfileId));
  const list = (r.payload.accounts || []).filter((a) => a && ZERNIO_PLATFORMS[a.platform]);
  const others = conn.accounts.filter((a) => a.provider !== 'zernio');
  const prev = {};
  conn.accounts.forEach((a) => { if (a.provider === 'zernio') prev[a.zernioAccountId] = a; });
  conn.accounts = others.concat(list.map((a) => ({
    id: 'z_' + a._id,
    provider: 'zernio',
    platform: a.platform,
    zernioAccountId: a._id,
    username: a.username || '',
    displayName: a.displayName || '',
    needsReconnect: !!a.needsReconnection || a.isActive === false,
    connectedAt: (prev[a._id] && prev[a._id].connectedAt) || new Date().toISOString()
  })));
  await writeConn(store, ws, conn);
  return conn;
}

// ---------- Bluesky (direct, free) ----------
export async function bskyCall(env, method, nsid, body, token, isPublic) {
  const base = isPublic ? hosts(env).bskyPublic : hosts(env).bsky;
  const res = await fetch(base + '/' + nsid + (method === 'GET' && body ? '?' + body : ''), {
    method,
    headers: {
      Accept: 'application/json',
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    },
    body: method === 'POST' ? JSON.stringify(body || {}) : undefined
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = payload.message || payload.error || ('error ' + res.status);
    throw new ProviderError('Bluesky: ' + msg, res.status === 401 ? 401 : 502, res.status === 401 ? 'BLUESKY_AUTH' : 'PROVIDER');
  }
  return payload;
}

async function bskySession(env, cred) {
  return bskyCall(env, 'POST', 'com.atproto.server.createSession', { identifier: cred.identifier, password: cred.appPassword });
}

/** Link facets so URLs are clickable on Bluesky (byte offsets in UTF-8). */
export function bskyFacets(text) {
  const enc = new TextEncoder();
  const facets = [];
  const re = new RegExp(URL_RE.source, 'gi');
  let m;
  while ((m = re.exec(text))) {
    const uri = m[0].replace(/[.,;:!?]+$/, '');
    const start = enc.encode(text.slice(0, m.index)).length;
    facets.push({
      index: { byteStart: start, byteEnd: start + enc.encode(uri).length },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri }]
    });
  }
  return facets;
}

async function publishBluesky(env, store, ws, account, text) {
  const cred = await readJson(store, bskyCredKey(ws, account.id));
  if (!cred) throw new ProviderError('Reconnect Bluesky in Accounts.', 409, 'NOT_CONNECTED');
  const session = await bskySession(env, cred);
  const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString() };
  const facets = bskyFacets(text);
  if (facets.length) record.facets = facets;
  const made = await bskyCall(env, 'POST', 'com.atproto.repo.createRecord', {
    repo: session.did, collection: 'app.bsky.feed.post', record
  }, session.accessJwt);
  const rkey = String(made.uri || '').split('/').pop();
  return {
    status: 'published',
    postId: made.uri || '',
    url: 'https://bsky.app/profile/' + (session.handle || account.username) + '/post/' + rkey
  };
}

// Applies a change to one draft on a freshly read copy of the workspace.
async function updateDraft(store, ws, draftId, ctx, change) {
  const data = (await ctx.readWorkspace(store, ws)) || {};
  const drafts = Array.isArray(data.drafts) ? data.drafts : [];
  const d = drafts.find((x) => x && x.id === draftId);
  if (!d) return null;
  change(d);
  const now = new Date().toISOString();
  d.updatedAt = now;
  data.drafts = drafts;
  data.syncRevision = (Number(data.syncRevision) || 0) + 1;
  data.updatedAt = now;
  await ctx.writeWorkspace(store, ws, data);
  return d;
}

// ---------- routes ----------
export async function handleSocialCallback(request, store, env, json) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const saved = /^[a-f0-9]{36}$/.test(state) ? await readJson(store, stateKey(state)) : null;
  if (saved) await store.put(stateKey(state), '');
  const back = (saved && saved.returnTo) || publicBase(env, request) + '/posterix.html';
  if (!saved || Date.now() - saved.createdAt > STATE_TTL_MS) return redirect(back + '?social=expired#accounts');
  if (url.searchParams.get('error') || !url.searchParams.get('connected')) {
    return redirect(back + '?social=cancelled#accounts');
  }
  try {
    // Never trust the account named in the URL: re-read the list from Zernio.
    const conn = await readConn(store, saved.key);
    await syncZernioAccounts(env, store, saved.key, conn);
    return redirect(back + '?social=connected#accounts');
  } catch (e) {
    return redirect(back + '?social=error#accounts');
  }
}

export async function handleSocialRoute(path, request, store, env, key, ctx) {
  const { json, readWorkspace, writeWorkspace } = ctx;
  const cfg = settingsFrom(env);
  const fail = (e) => json(e.status || 500, { ok: false, code: e.code || 'ERROR', reason: e.reason || undefined, error: e.message || 'Something went wrong.' });

  if (path === '/api/social/status') {
    let conn = await readConn(store, key);
    let warning = '';
    if (cfg.zernio && conn.zernioProfileId) {
      try { conn = await syncZernioAccounts(env, store, key, conn); } catch (e) { warning = e.message; }
    }
    return json(200, {
      ok: true,
      providers: { bluesky: true, zernio: cfg.zernio },
      x: { posting: cfg.xPosting, stats: cfg.xStats, prices: X_PRICES },
      platforms: ZERNIO_PLATFORMS,
      accounts: conn.accounts.map(publicAccount),
      postedToday: Number(await store.get(countKey(key, today()))) || 0,
      dailyCap: cfg.dailyCap,
      warning
    });
  }

  if (path === '/api/social/connect') {
    const url = new URL(request.url);
    const platform = String(url.searchParams.get('platform') || '').toLowerCase();
    const returnTo = safeReturn(env, request, url.searchParams.get('return'));
    const back = (code) => redirect(returnTo + '?social=' + code + '#accounts');
    if (!ZERNIO_PLATFORMS[platform]) return back('unknown-platform');
    if (!cfg.zernio) return back('not-configured');
    if (platform === 'twitter' && !cfg.xPosting) return back('x-off');
    try {
      const conn = await readConn(store, key);
      const profileId = await zernioProfileId(env, store, key, conn);
      const id = randomId().slice(0, 36);
      await store.put(stateKey(id), JSON.stringify({ key, returnTo, platform, createdAt: Date.now() }));
      const q = new URLSearchParams({
        profileId,
        redirect_url: publicBase(env, request) + '/api/social/callback?state=' + id
      });
      // Without paid X stats, ask X for posting only so no stats sync is billed.
      if (platform === 'twitter' && !cfg.xStats) q.set('scopes', 'posting');
      const r = await zernio(env, 'GET', '/v1/connect/' + platform + '?' + q.toString());
      if (!r.payload.authUrl) return back('error');
      return redirect(r.payload.authUrl);
    } catch (e) {
      return back(e.code === 'PAYMENT_REQUIRED' ? (e.reason === 'twitter_passthrough' ? 'x-needs-card' : 'needs-card') : 'error');
    }
  }

  if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });
  let payload = {};
  try { payload = JSON.parse((await request.text()) || '{}'); } catch (e) { return json(400, { ok: false, error: 'Invalid request.' }); }

  if (path === '/api/social/bluesky') {
    const identifier = String(payload.identifier || '').trim().replace(/^@/, '');
    const appPassword = String(payload.appPassword || '').trim();
    if (!identifier || !appPassword) return json(400, { ok: false, error: 'Add your Bluesky handle and an app password.' });
    if (!/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i.test(appPassword)) {
      return json(400, { ok: false, code: 'NOT_APP_PASSWORD', error: 'Use a Bluesky app password (Settings > Privacy and security > App passwords), not your main password. It looks like xxxx-xxxx-xxxx-xxxx.' });
    }
    try {
      const session = await bskySession(env, { identifier, appPassword });
      const conn = await readConn(store, key);
      const id = 'b_' + String(session.did || identifier).replace(/[^A-Za-z0-9]/g, '').slice(-24);
      conn.accounts = conn.accounts.filter((a) => a.id !== id);
      conn.accounts.push({ id, provider: 'bluesky', platform: 'bluesky', did: session.did, username: session.handle || identifier, displayName: '', connectedAt: new Date().toISOString() });
      await store.put(bskyCredKey(key, id), JSON.stringify({ identifier, appPassword }));
      await writeConn(store, key, conn);
      return json(200, { ok: true, account: publicAccount(conn.accounts[conn.accounts.length - 1]) });
    } catch (e) {
      if (e.code === 'BLUESKY_AUTH') return json(401, { ok: false, code: 'BLUESKY_AUTH', error: 'Bluesky did not accept that handle and app password.' });
      return fail(e);
    }
  }

  if (path === '/api/social/disconnect') {
    const conn = await readConn(store, key);
    const account = conn.accounts.find((a) => a.id === payload.accountId);
    if (!account) return json(404, { ok: false, error: 'Account not found.' });
    if (account.provider === 'zernio' && cfg.zernio) {
      // Removing it on Zernio frees the free slot for another account.
      try { await zernio(env, 'DELETE', '/v1/accounts/' + encodeURIComponent(account.zernioAccountId)); } catch (e) { /* forgotten below either way */ }
    }
    if (account.provider === 'bluesky') await store.put(bskyCredKey(key, account.id), '');
    conn.accounts = conn.accounts.filter((a) => a.id !== account.id);
    await writeConn(store, key, conn);
    return json(200, { ok: true });
  }

  if (path === '/api/social/publish') {
    const data = await readWorkspace(store, key);
    const drafts = data && Array.isArray(data.drafts) ? data.drafts : [];
    const draft = drafts.find((d) => d && d.id === payload.draftId);
    if (!draft) return json(404, { ok: false, code: 'NOT_FOUND', error: 'Draft not found. Sync and try again.' });
    const text = String(draft.content || '').trim();
    if (!text) return json(400, { ok: false, error: 'This draft is empty.' });
    if (draft.status === 'skip') return json(409, { ok: false, code: 'SKIPPED', error: 'This draft is marked Skip. Change its status first.' });

    const conn = await readConn(store, key);
    const ids = Array.isArray(payload.accountIds) ? payload.accountIds.map(String) : [];
    const targets = conn.accounts.filter((a) => ids.includes(a.id));
    if (!targets.length) return json(400, { ok: false, error: 'Pick at least one connected account.' });

    let scheduledFor = '';
    if (payload.scheduledFor) {
      const t = Date.parse(payload.scheduledFor);
      if (!Number.isFinite(t) || t < Date.now() + 60 * 1000) return json(400, { ok: false, error: 'Pick a time in the future.' });
      scheduledFor = new Date(t).toISOString();
    }

    for (const a of targets) {
      if (a.platform === 'twitter' && !cfg.xPosting) return json(403, { ok: false, code: 'X_OFF', error: 'Posting to X is switched off on this server.' });
      if (NEEDS_MEDIA.includes(a.platform)) return json(400, { ok: false, code: 'NEEDS_MEDIA', error: publicAccount(a).label + ' needs a picture or video. Text-only posts can go to Bluesky, Threads, LinkedIn, Facebook and X.' });
      const limit = TEXT_LIMITS[a.platform];
      if (limit && textLength(a.platform, text) > limit) {
        return json(400, { ok: false, code: 'TOO_LONG', error: `Too long for ${publicAccount(a).label}: ${textLength(a.platform, text)} of ${limit} characters.` });
      }
      if (scheduledFor && a.provider === 'bluesky') return json(400, { ok: false, code: 'NO_SCHEDULE', error: 'Bluesky posts go out right away for now. Untick Bluesky or post now.' });
      if (a.provider === 'zernio' && !cfg.zernio) return json(503, { ok: false, code: 'NOT_CONFIGURED', error: 'Zernio is not set up on this server.' });
    }

    const cost = estimateCost(targets, text);
    if (cost.xPosts && payload.confirmCost !== true) {
      return json(409, { ok: false, code: 'CONFIRM_COST', cost, error: `Posting to X costs about $${cost.usd.toFixed(3)} in X fees. Confirm to go ahead.` });
    }

    const day = today();
    const postedToday = Number(await store.get(countKey(key, day))) || 0;
    if (postedToday + targets.length > cfg.dailyCap) {
      return json(429, { ok: false, code: 'DAILY_CAP', error: `Daily limit reached (${cfg.dailyCap} posts per workspace). Try again tomorrow.` });
    }

    const already = Array.isArray(draft.posts) ? draft.posts : [];
    const results = [];
    // Bluesky, one account at a time.
    for (const a of targets.filter((x) => x.provider === 'bluesky')) {
      try {
        const r = await publishBluesky(env, store, key, a, text);
        results.push({ accountId: a.id, platform: a.platform, provider: a.provider, handle: a.username, ...r });
      } catch (e) {
        results.push({ accountId: a.id, platform: a.platform, provider: a.provider, handle: a.username, status: 'failed', error: e.message });
      }
    }
    // Zernio, every account in one request.
    const zTargets = targets.filter((x) => x.provider === 'zernio');
    if (zTargets.length) {
      const body = {
        content: text,
        platforms: zTargets.map((a) => ({ platform: a.platform, accountId: a.zernioAccountId })),
        externalId: 'posterix-draft-' + draft.id
      };
      if (scheduledFor) body.scheduledFor = scheduledFor; else body.publishNow = true;
      const idem = 'posterix-' + (await sha256Hex(key + '|' + draft.id + '|' + zTargets.map((a) => a.id).sort().join(',') + '|' + text + '|' + already.length)).slice(0, 40);
      try {
        const r = await zernio(env, 'POST', '/v1/posts', body, { 'Idempotency-Key': idem });
        const post = r.payload.post || {};
        zTargets.forEach((a) => {
          const p = (post.platforms || []).find((x) => x && (x.accountId === a.zernioAccountId || (x.accountId && x.accountId._id === a.zernioAccountId))) ||
            (post.platforms || []).find((x) => x && x.platform === a.platform) || {};
          const failed = p.status === 'failed' || p.status === 'error';
          results.push({
            accountId: a.id, platform: a.platform, provider: 'zernio', handle: a.username,
            status: failed ? 'failed' : (scheduledFor ? 'scheduled' : 'published'),
            zernioPostId: post._id || '',
            postId: p.platformPostId || '',
            url: p.platformPostUrl || '',
            scheduledFor: scheduledFor || undefined,
            error: failed ? String(p.errorMessage || p.error || 'The network refused this post.') : undefined
          });
        });
      } catch (e) {
        zTargets.forEach((a) => results.push({ accountId: a.id, platform: a.platform, provider: 'zernio', handle: a.username, status: 'failed', error: e.message }));
      }
    }

    const now = new Date().toISOString();
    results.forEach((r) => { r.at = now; Object.keys(r).forEach((k) => r[k] === undefined && delete r[k]); });
    const okCount = results.filter((r) => r.status !== 'failed').length;
    if (okCount) await store.put(countKey(key, day), String(postedToday + okCount));
    // Re-read before writing: teammates may have saved while the networks answered.
    const saved = await updateDraft(store, key, draft.id, { readWorkspace, writeWorkspace }, (d) => {
      d.posts = (Array.isArray(d.posts) ? d.posts : []).concat(results);
      if (okCount) {
        d.publishedAt = d.publishedAt || now;
        if (d.status === 'review' || d.status === 'edit') d.status = 'keep';
      }
    });
    return json(okCount ? 200 : 502, { ok: okCount > 0, results, draft: saved, error: okCount ? undefined : (results[0] && results[0].error) || 'Nothing was posted.' });
  }

  if (path === '/api/social/stats') {
    const data = await readWorkspace(store, key);
    const drafts = data && Array.isArray(data.drafts) ? data.drafts : [];
    const draft = drafts.find((d) => d && d.id === payload.draftId);
    if (!draft) return json(404, { ok: false, error: 'Draft not found.' });
    const posts = Array.isArray(draft.posts) ? draft.posts : [];
    const now = Date.now();
    let updated = 0;
    const skipped = [];
    for (const p of posts) {
      if (p.status !== 'published') continue;
      if (p.stats && p.stats.at && now - Date.parse(p.stats.at) < STATS_MIN_GAP_MS && p.stats.source !== 'x-export') continue;
      try {
        if (p.provider === 'bluesky' && p.postId) {
          const r = await bskyCall(env, 'GET', 'app.bsky.feed.getPosts', 'uris=' + encodeURIComponent(p.postId), null, true);
          const post = (r.posts || [])[0];
          if (!post) continue;
          p.stats = { likes: post.likeCount || 0, shares: (post.repostCount || 0) + (post.quoteCount || 0), comments: post.replyCount || 0, saves: post.bookmarkCount || 0, source: 'bluesky', at: new Date().toISOString() };
          updated += 1;
        } else if (p.provider === 'zernio' && p.zernioPostId) {
          if (p.platform === 'twitter' && !cfg.xStats) { skipped.push('x'); continue; }
          if (!cfg.zernio) continue;
          const acc = (await readConn(store, key)).accounts.find((a) => a.id === p.accountId);
          const q = new URLSearchParams({ postId: p.zernioPostId });
          if (acc && acc.zernioAccountId) q.set('accountId', acc.zernioAccountId);
          const r = await zernio(env, 'GET', '/v1/analytics?' + q.toString());
          const a = r.payload.analytics || {};
          p.stats = {
            impressions: a.impressions, likes: a.likes, comments: a.comments, shares: a.shares,
            saves: a.saves, clicks: a.clicks, views: a.views, source: 'zernio', at: new Date().toISOString()
          };
          Object.keys(p.stats).forEach((k) => p.stats[k] === undefined && delete p.stats[k]);
          if (r.payload.platformPostUrl && !p.url) p.url = r.payload.platformPostUrl;
          updated += 1;
        }
      } catch (e) { /* keep the last numbers */ }
    }
    let saved = draft;
    if (updated) {
      const byIndex = posts.map((p) => p.stats);
      saved = await updateDraft(store, key, draft.id, { readWorkspace, writeWorkspace }, (d) => {
        (Array.isArray(d.posts) ? d.posts : []).forEach((p, i) => {
          if (i < byIndex.length && byIndex[i] && p.accountId === posts[i].accountId && p.at === posts[i].at) {
            p.stats = byIndex[i];
            if (posts[i].url && !p.url) p.url = posts[i].url;
          }
        });
      });
    }
    return json(200, { ok: true, updated, skipped: Array.from(new Set(skipped)), draft: saved });
  }

  return json(404, { ok: false, error: 'Unknown API route.' });
}
