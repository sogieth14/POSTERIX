/**
 * Posterix accounts: sign-in, sessions and workspace membership.
 * No dependencies; runs on Vercel functions, the local Node server and the
 * Cloudflare worker, on the same {get, put} store as the rest of the API.
 *
 * Sign-in methods (either or both):
 *   - Google:      GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET (the same key Gmail uses)
 *   - Email link:  RESEND_API_KEY (+ POSTERIX_EMAIL_FROM once a domain is verified)
 *
 * Logins are required as soon as a sign-in method is set up. POSTERIX_AUTH=off
 * turns them off again (old invite-code mode); POSTERIX_AUTH=required forces them.
 *
 * Routes:
 *   GET  /api/auth/me                     -> { auth, user, workspaces, current } (current: the one every device opens)
 *   GET  /api/auth/google?return=URL      -> redirects to Google; comes back on /api/google/callback
 *   POST /api/auth/email   { email }      -> emails a one-time sign-in link
 *   GET  /api/auth/verify?token=          -> small page with a "Sign in" button (link scanners can't use it up)
 *   POST /api/auth/verify  token=...      -> signs in, redirects into the app
 *   POST /api/auth/logout
 *   GET  /api/workspaces/list
 *   POST /api/workspaces/create  { name, kind }
 *   POST /api/workspaces/claim   { key, name, kind }  -> registers a workspace made before logins existed
 *   POST /api/workspaces/invite?key=  { reset }       -> team invite link (owner can reset it)
 *   POST /api/workspaces/join    { code }
 *   GET  /api/workspaces/members?key=
 *   POST /api/workspaces/remove?key=  { userId }      -> owner removes someone
 *   POST /api/workspaces/leave?key=
 *   POST /api/workspaces/rename?key=  { name }        -> owner renames a team workspace for everyone
 *   POST /api/workspaces/open?key=                    -> remembers it as the one this person works in
 *   POST /api/workspaces/combine?key=  { from }       -> copies the items of another private workspace into this one
 *
 * Store keys: user:<id>, useremail:<email>, session:<sha256 of cookie>,
 * wsmeta:<workspace key>, usercurrent:<user id>, invite:<code>, authstate:<id>, magic:<sha256>, authrate:<email>:<hour>.
 */

export const AUTH_PATHS = ['/api/auth/me', '/api/auth/google', '/api/auth/email', '/api/auth/verify', '/api/auth/logout'];
export const WORKSPACE_PATHS = ['/api/workspaces/list', '/api/workspaces/create', '/api/workspaces/claim', '/api/workspaces/invite',
  '/api/workspaces/join', '/api/workspaces/members', '/api/workspaces/remove', '/api/workspaces/leave', '/api/workspaces/rename',
  '/api/workspaces/open', '/api/workspaces/combine'];

const COOKIE = 'px_session';
const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const STATE_TTL_MS = 15 * 60 * 1000;
const MAGIC_TTL_MS = 15 * 60 * 1000;
const EMAIL_LINKS_PER_HOUR = 5;

// ---------- small helpers ----------

export function randomHex(bytes) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
}

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf)).map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function readJson(store, key) {
  const text = await store.get(key);
  if (!text) return null;
  try { return typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return null; }
}

function writeJson(store, key, value, ttlSeconds) {
  return store.put(key, JSON.stringify(value), ttlSeconds);
}

function forget(store, key) {
  return store.put(key, '');
}

function decodeJwtPayload(token) {
  try {
    const part = String(token || '').split('.')[1] || '';
    const bin = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch (e) {
    return {};
  }
}

export function normalizeEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z0-9-]{2,}$/.test(email)) return '';
  return email;
}

function cleanName(raw, fallback) {
  const name = String(raw || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
  return name || fallback;
}

function googleHosts(env) {
  const mock = env && env.POSTERIX_GOOGLE_MOCK_BASE;
  return {
    auth: mock ? mock + '/o/oauth2/v2/auth' : 'https://accounts.google.com/o/oauth2/v2/auth',
    token: mock ? mock + '/token' : 'https://oauth2.googleapis.com/token'
  };
}

export function publicBase(env, request) {
  const fixed = env && env.PUBLIC_URL ? String(env.PUBLIC_URL).replace(/\/+$/, '') : '';
  if (fixed) return fixed;
  const url = new URL(request.url);
  const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  const host = request.headers.get('x-forwarded-host') || url.host;
  return proto + '://' + host;
}

function isLocalhost(request) {
  const host = (request.headers.get('x-forwarded-host') || new URL(request.url).host).replace(/:\d+$/, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function safeReturn(env, request, raw) {
  const base = publicBase(env, request);
  try {
    const u = new URL(raw || '/posterix.html', base);
    if (u.origin !== new URL(base).origin) return base + '/posterix.html';
    // Keep only the join code from the query, so an invite link survives sign-in.
    const join = u.searchParams.get('join');
    // Coming back to finish connecting an AI app (lib/oauth.js).
    const pending = u.pathname === '/api/oauth-authorize' ? u.searchParams.get('request') : '';
    if (pending) return u.origin + u.pathname + '?request=' + encodeURIComponent(pending);
    return u.origin + (u.pathname === '/' ? '/posterix.html' : u.pathname) + (join ? '?join=' + encodeURIComponent(join) : '');
  } catch (e) {
    return base + '/posterix.html';
  }
}

function withParam(url, name, value) {
  const u = new URL(url);
  u.searchParams.set(name, value);
  return u.toString();
}

function redirect(location, cookie) {
  const headers = { Location: location, 'Cache-Control': 'no-store' };
  if (cookie) headers['Set-Cookie'] = cookie;
  return new Response(null, { status: 302, headers });
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  const parts = header.split(/;\s*/);
  for (const part of parts) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return '';
}

function sessionCookie(env, request, token, maxAgeSeconds) {
  const secure = publicBase(env, request).startsWith('https:') ? '; Secure' : '';
  return COOKIE + '=' + (token || '') + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAgeSeconds + secure;
}

export function htmlPage(title, bodyHtml, status) {
  const page = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + title + '</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><style>' +
    'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b1a19;color:#ece9e4;font-family:"Plus Jakarta Sans","Segoe UI",-apple-system,Arial,sans-serif}' +
    'main{max-width:360px;padding:32px;text-align:center}img{width:56px;height:56px}h1{font-size:22px;margin:16px 0 8px}p{color:#a9a49d;line-height:1.5}' +
    'button,a.btn{display:inline-block;margin-top:16px;padding:12px 22px;border:0;border-radius:999px;background:#a3154f;color:#fff;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}' +
    'footer{margin-top:40px;font-size:12px;color:#8a857e}footer a{color:inherit}</style></head><body><main>' +
    '<img src="/icon.svg" alt="">' + bodyHtml +
    '<footer>Posterix from Subaru Labs · <a href="/privacy.html">Privacy</a></footer></main></body></html>';
  return new Response(page, { status: status || 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

// ---------- configuration ----------

export function authConfig(env) {
  const e = env || {};
  const google = !!(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET);
  const email = !!e.RESEND_API_KEY || e.POSTERIX_EMAIL_LINK_DEV === '1';
  const mode = String(e.POSTERIX_AUTH || '').toLowerCase();
  const required = mode === 'required' || (mode !== 'off' && (google || email));
  return { required, google, email };
}

// ---------- users and sessions ----------

async function findOrCreateUser(store, email, profile) {
  const indexKey = 'useremail:' + email;
  const id = await store.get(indexKey);
  if (id) {
    const user = await readJson(store, 'user:' + id);
    if (user) {
      let changed = false;
      if (profile.name && !user.name) { user.name = profile.name; changed = true; }
      if (profile.picture && user.picture !== profile.picture) { user.picture = profile.picture; changed = true; }
      if (changed) await writeJson(store, 'user:' + user.id, user);
      return user;
    }
  }
  const user = {
    id: 'u_' + randomHex(12),
    email,
    name: cleanName(profile.name, ''),
    picture: /^https:\/\//.test(profile.picture || '') ? profile.picture : '',
    workspaces: [],
    createdAt: new Date().toISOString()
  };
  await writeJson(store, 'user:' + user.id, user);
  await store.put(indexKey, user.id);
  return user;
}

async function startSession(store, env, request, user) {
  const token = randomHex(32);
  await writeJson(store, 'session:' + (await sha256(token)), { userId: user.id, expiresAt: Date.now() + SESSION_MS }, SESSION_DAYS * 86400);
  return sessionCookie(env, request, token, SESSION_DAYS * 86400);
}

/** The signed-in user for this request, or null. */
export async function currentUser(request, store) {
  const token = readCookie(request, COOKIE);
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const session = await readJson(store, 'session:' + (await sha256(token)));
  if (!session || !session.userId || session.expiresAt < Date.now()) return null;
  return readJson(store, 'user:' + session.userId);
}

function publicUser(user) {
  return user ? { id: user.id, email: user.email, name: user.name || '', picture: user.picture || '' } : null;
}

// ---------- workspaces ----------

const metaKey = (key) => 'wsmeta:' + key;
// Kept apart from the user record, so remembering it can never undo a change to the workspace list.
const currentKey = (userId) => 'usercurrent:' + userId;

function roleOf(meta, userId) {
  return meta && meta.members && meta.members[userId] ? meta.members[userId].role : '';
}

function workspaceView(meta, userId) {
  return {
    key: meta.key,
    name: meta.name,
    kind: meta.kind,
    role: roleOf(meta, userId),
    memberCount: Object.keys(meta.members || {}).length,
    combined: !!meta.combinedInto
  };
}

async function addToUser(store, userId, key) {
  const user = await readJson(store, 'user:' + userId);
  if (!user) return;
  user.workspaces = Array.isArray(user.workspaces) ? user.workspaces : [];
  if (user.workspaces.indexOf(key) === -1) {
    user.workspaces.push(key);
    user.left = (user.left || []).filter((k) => k !== key);
    await writeJson(store, 'user:' + userId, user);
  }
}

async function dropFromUser(store, userId, key) {
  const user = await readJson(store, 'user:' + userId);
  if (!user || !Array.isArray(user.workspaces)) return;
  const next = user.workspaces.filter((k) => k !== key);
  if (next.length !== user.workspaces.length) {
    user.workspaces = next;
    // Remembered, so another device that still holds a copy does not bring it back.
    user.left = (user.left || []).filter((k) => k !== key).concat(key).slice(-50);
    await writeJson(store, 'user:' + userId, user);
  }
}

export async function listWorkspaces(store, user) {
  const fresh = await readJson(store, 'user:' + user.id);
  const keys = fresh && Array.isArray(fresh.workspaces) ? fresh.workspaces : [];
  const out = [];
  for (const key of keys) {
    const meta = await readJson(store, metaKey(key));
    if (meta && roleOf(meta, user.id)) out.push(workspaceView(meta, user.id));
  }
  // Two workspaces with the same name look like one: number the later ones.
  const seen = {};
  out.forEach((w) => {
    const name = w.kind + ':' + w.name.toLowerCase();
    seen[name] = (seen[name] || 0) + 1;
    if (seen[name] > 1) w.name += ' ' + seen[name];
  });
  return out;
}

const ITEM_LISTS = ['clients', 'leads', 'drafts', 'accounts', 'outbox', 'campaigns', 'campaignItems'];

function countItems(data) {
  return ITEM_LISTS.reduce((n, name) => n + (data && Array.isArray(data[name]) ? data[name].length : 0), 0);
}

/**
 * The workspace this person works in, on every device: the one they opened
 * last. Before anything is remembered, it is the one holding the most work.
 */
async function currentWorkspace(store, user, list) {
  const saved = await store.get(currentKey(user.id));
  if (saved && list.some((w) => w.key === saved)) return { key: saved, chosen: true };
  let best = null;
  for (const w of list) {
    const data = list.length > 1 ? await readJson(store, 'workspace:' + w.key) : null;
    const row = { key: w.key, items: countItems(data), at: Date.parse((data && data.updatedAt) || '') || 0 };
    if (!best || row.items > best.items || (row.items === best.items && row.at > best.at)) best = row;
  }
  return { key: best ? best.key : '', chosen: false };
}


/** This person's role in a workspace, or '' when they are not (or no longer) in it. */
export async function workspaceRole(store, userId, key) {
  return roleOf(await readJson(store, metaKey(key)), userId);
}

async function createMeta(store, user, key, name, kind) {
  const meta = {
    key,
    name: cleanName(name, kind === 'solo' ? 'My workspace' : 'Team'),
    kind: kind === 'solo' ? 'solo' : 'team',
    ownerId: user.id,
    members: { [user.id]: { role: 'owner', joinedAt: new Date().toISOString() } },
    invite: '',
    createdAt: new Date().toISOString()
  };
  await writeJson(store, metaKey(key), meta);
  await addToUser(store, user.id, key);
  return meta;
}

/**
 * Checks that the signed-in person may use this workspace.
 * Returns null when allowed, or an error Response.
 */
export async function authorizeWorkspace(request, store, env, key, json) {
  if (!authConfig(env).required) return null;
  const user = await currentUser(request, store);
  if (!user) return json(401, { ok: false, code: 'AUTH_REQUIRED', error: 'Sign in to Posterix first.' });
  const meta = await readJson(store, metaKey(key));
  if (!roleOf(meta, user.id)) return json(403, { ok: false, code: 'NO_ACCESS', error: 'You are not a member of this workspace. Ask its owner for an invite link.' });
  return null;
}

// ---------- email ----------

async function sendSignInEmail(env, to, link) {
  const from = env.POSTERIX_EMAIL_FROM || 'Posterix <onboarding@resend.dev>';
  const text = 'Here is your link to sign in to Posterix:\n\n' + link +
    '\n\nIt works once and expires in 15 minutes. If you did not ask for it, you can ignore this email.\n\nPosterix from Subaru Labs';
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1b1a19">' +
    '<p>Here is your link to sign in to Posterix.</p>' +
    '<p><a href="' + link + '" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#a3154f;color:#fff;text-decoration:none;font-weight:bold">Sign in to Posterix</a></p>' +
    '<p style="color:#6b665f">It works once and expires in 15 minutes. If you did not ask for it, you can ignore this email.</p>' +
    '<p style="color:#8a857e;font-size:12px">Posterix from Subaru Labs</p></div>';
  const base = env.POSTERIX_RESEND_BASE || 'https://api.resend.com';
  const res = await fetch(base + '/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject: 'Your Posterix sign-in link', text, html })
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message || 'Email provider error (' + res.status + ').');
  }
}

// ---------- Google sign-in ----------

/** True when this callback state belongs to a sign-in (not a Gmail connection). */
export async function isSignInState(store, state) {
  if (!/^[a-f0-9]{36}$/.test(state || '')) return false;
  return !!(await store.get('authstate:' + state));
}

export async function handleSignInCallback(request, store, env) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const saved = await readJson(store, 'authstate:' + state);
  await forget(store, 'authstate:' + state);
  const back = (saved && saved.returnTo) || publicBase(env, request) + '/posterix.html';
  if (!saved || Date.now() - saved.createdAt > STATE_TTL_MS) return redirect(withParam(back, 'signin', 'expired'));
  if (url.searchParams.get('error')) return redirect(withParam(back, 'signin', 'cancelled'));
  try {
    const res = await fetch(googleHosts(env).token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: url.searchParams.get('code') || '',
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: publicBase(env, request) + '/api/google/callback',
        grant_type: 'authorization_code'
      }).toString()
    });
    const tokens = await res.json().catch(() => ({}));
    if (!res.ok || !tokens.id_token) return redirect(withParam(back, 'signin', 'error'));
    // The ID token came straight from Google over TLS in exchange for our
    // one-time code, so its contents can be trusted without re-checking the signature.
    const claims = decodeJwtPayload(tokens.id_token);
    const email = normalizeEmail(claims.email);
    if (!email || claims.email_verified === false) return redirect(withParam(back, 'signin', 'unverified'));
    const user = await findOrCreateUser(store, email, { name: claims.name, picture: claims.picture });
    return redirect(withParam(back, 'signin', 'ok'), await startSession(store, env, request, user));
  } catch (e) {
    return redirect(withParam(back, 'signin', 'error'));
  }
}

// ---------- routes ----------

async function readBody(request) {
  const type = request.headers.get('content-type') || '';
  const text = await request.text();
  if (text.length > 10000) return {};
  if (/application\/x-www-form-urlencoded/.test(type)) return Object.fromEntries(new URLSearchParams(text));
  try { return text ? JSON.parse(text) : {}; } catch (e) { return {}; }
}

export async function handleAuthRoute(path, request, store, env, json, helpers) {
  const config = authConfig(env);
  const url = new URL(request.url);

  if (path === '/api/auth/me') {
    const user = await currentUser(request, store);
    const workspaces = user ? await listWorkspaces(store, user) : [];
    const current = user ? await currentWorkspace(store, user, workspaces) : { key: '', chosen: false };
    return json(200, {
      ok: true,
      auth: config,
      user: publicUser(user),
      workspaces,
      current: current.key,
      currentChosen: current.chosen // false: a best guess, nothing is remembered yet
    });
  }

  if (path === '/api/auth/logout') {
    if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });
    const token = readCookie(request, COOKIE);
    if (/^[a-f0-9]{64}$/.test(token)) await forget(store, 'session:' + (await sha256(token)));
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookie(env, request, '', 0) }
    });
  }

  if (path === '/api/auth/google') {
    if (!config.google) return json(503, { ok: false, code: 'NOT_CONFIGURED', error: 'Google sign-in is not set up on this server yet.' });
    const id = randomHex(18);
    await writeJson(store, 'authstate:' + id, { returnTo: safeReturn(env, request, url.searchParams.get('return')), createdAt: Date.now() }, 900);
    const q = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: publicBase(env, request) + '/api/google/callback',
      response_type: 'code',
      scope: 'openid email profile',
      prompt: 'select_account',
      state: id
    });
    return redirect(googleHosts(env).auth + '?' + q.toString());
  }

  if (path === '/api/auth/email') {
    if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });
    if (!config.email) return json(503, { ok: false, code: 'NOT_CONFIGURED', error: 'Email sign-in is not set up on this server yet.' });
    const body = await readBody(request);
    const email = normalizeEmail(body.email);
    if (!email) return json(400, { ok: false, error: 'Enter a valid email address.' });
    const hour = new Date().toISOString().slice(0, 13);
    const rateKey = 'authrate:' + email + ':' + hour;
    const count = Number(await store.get(rateKey)) || 0;
    if (count >= EMAIL_LINKS_PER_HOUR) return json(429, { ok: false, error: 'Too many sign-in emails. Wait a little and try again.' });
    await store.put(rateKey, String(count + 1), 3600);
    const token = randomHex(32);
    await writeJson(store, 'magic:' + (await sha256(token)), {
      email,
      returnTo: safeReturn(env, request, body.return),
      expiresAt: Date.now() + MAGIC_TTL_MS
    }, 900);
    const link = publicBase(env, request) + '/api/auth/verify?token=' + token;
    // Local testing without an email provider: hand the link back directly.
    if (!env.RESEND_API_KEY && env.POSTERIX_EMAIL_LINK_DEV === '1' && isLocalhost(request)) {
      return json(200, { ok: true, sent: true, devLink: link });
    }
    try {
      await sendSignInEmail(env, email, link);
    } catch (e) {
      return json(502, { ok: false, error: 'Could not send the email: ' + e.message });
    }
    return json(200, { ok: true, sent: true });
  }

  if (path === '/api/auth/verify') {
    if (request.method === 'GET') {
      const token = url.searchParams.get('token') || '';
      if (!/^[a-f0-9]{64}$/.test(token)) return htmlPage('Link not valid', '<h1>This link is not valid</h1><p>Ask for a new sign-in link from Posterix.</p><a class="btn" href="/posterix.html">Open Posterix</a>', 400);
      return htmlPage('Sign in to Posterix',
        '<h1>Sign in to Posterix</h1><p>Press the button to finish signing in on this device.</p>' +
        '<form method="POST" action="/api/auth/verify"><input type="hidden" name="token" value="' + token + '"><button type="submit">Sign in</button></form>');
    }
    if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });
    const body = await readBody(request);
    const token = String(body.token || '');
    const key = /^[a-f0-9]{64}$/.test(token) ? 'magic:' + (await sha256(token)) : '';
    const saved = key ? await readJson(store, key) : null;
    if (key) await forget(store, key);
    if (!saved || saved.expiresAt < Date.now()) {
      return htmlPage('Link expired', '<h1>This link has expired</h1><p>Sign-in links work once and last 15 minutes. Ask for a new one.</p><a class="btn" href="/posterix.html">Open Posterix</a>', 400);
    }
    const user = await findOrCreateUser(store, saved.email, {});
    const cookie = await startSession(store, env, request, user);
    return new Response(null, { status: 303, headers: { Location: withParam(saved.returnTo, 'signin', 'ok'), 'Set-Cookie': cookie, 'Cache-Control': 'no-store' } });
  }

  return json(404, { ok: false, error: 'Unknown API route.' });
}

export async function handleWorkspaceRoute(path, request, store, env, json, helpers) {
  const user = await currentUser(request, store);
  if (!user) return json(401, { ok: false, code: 'AUTH_REQUIRED', error: 'Sign in to Posterix first.' });
  const url = new URL(request.url);

  if (path === '/api/workspaces/list') {
    return json(200, { ok: true, workspaces: await listWorkspaces(store, user) });
  }

  if (request.method !== 'POST' && path !== '/api/workspaces/members') return json(405, { ok: false, error: 'Method not allowed.' });
  const body = request.method === 'POST' ? await readBody(request) : {};

  if (path === '/api/workspaces/create') {
    const kind = body.kind === 'solo' ? 'solo' : 'team';
    const key = (kind === 'solo' ? 'posterix-' : 'team-') + randomHex(10);
    const meta = await createMeta(store, user, key, body.name, kind);
    return json(200, { ok: true, workspace: workspaceView(meta, user.id) });
  }

  if (path === '/api/workspaces/claim') {
    const key = helpers.normalizeKey(body.key);
    if (!key) return json(400, { ok: false, code: 'BAD_KEY', error: 'That workspace key is not valid.' });
    const existing = await readJson(store, metaKey(key));
    if (existing) {
      const me = await readJson(store, 'user:' + user.id);
      if (me && (me.left || []).indexOf(key) !== -1) return json(410, { ok: false, code: 'LEFT', error: 'You removed this workspace from your account.' });
      if (roleOf(existing, user.id)) { await addToUser(store, user.id, key); return json(200, { ok: true, workspace: workspaceView(existing, user.id) }); }
      return json(403, { ok: false, code: 'OWNED', error: 'This workspace already belongs to someone else. Ask its owner for an invite link.' });
    }
    const meta = await createMeta(store, user, key, body.name, body.kind);
    return json(200, { ok: true, workspace: workspaceView(meta, user.id), claimed: true });
  }

  if (path === '/api/workspaces/join') {
    const code = String(body.code || '').trim();
    const key = /^[a-f0-9]{24}$/.test(code) ? await store.get('invite:' + code) : '';
    const meta = key ? await readJson(store, metaKey(key)) : null;
    if (!meta || meta.invite !== code) return json(404, { ok: false, code: 'BAD_INVITE', error: 'This invite link is not valid any more. Ask for a new one.' });
    if (!roleOf(meta, user.id)) {
      meta.members[user.id] = { role: 'member', joinedAt: new Date().toISOString() };
      await writeJson(store, metaKey(key), meta);
    }
    await addToUser(store, user.id, key);
    return json(200, { ok: true, workspace: workspaceView(meta, user.id) });
  }

  // The rest act on one workspace the person belongs to.
  const key = helpers.normalizeKey(url.searchParams.get('key'));
  const meta = key ? await readJson(store, metaKey(key)) : null;
  const role = roleOf(meta, user.id);
  if (!role) return json(403, { ok: false, code: 'NO_ACCESS', error: 'You are not a member of this workspace.' });
  const isOwner = role === 'owner';

  if (path === '/api/workspaces/open') {
    await store.put(currentKey(user.id), key);
    return json(200, { ok: true });
  }

  if (path === '/api/workspaces/combine') {
    // Copies only. The other workspace keeps everything it had.
    const from = helpers.normalizeKey(body.from);
    const other = from && from !== key ? await readJson(store, metaKey(from)) : null;
    if (!isOwner || roleOf(other, user.id) !== 'owner') return json(403, { ok: false, error: 'You can only bring together workspaces you own.' });
    if (meta.kind !== 'solo' || other.kind !== 'solo') return json(400, { ok: false, code: 'NOT_PRIVATE', error: 'Only private workspaces can be brought together.' });
    const target = await helpers.readWorkspace(store, key);
    const source = await helpers.readWorkspace(store, from);
    const merged = helpers.mergeWorkspaces(target || {}, source || {});
    if (source) await helpers.writeWorkspace(store, key, merged);
    other.combinedInto = key;
    await writeJson(store, metaKey(from), other);
    return json(200, { ok: true, added: countItems(merged) - countItems(target) });
  }

  if (path === '/api/workspaces/invite') {
    if (meta.kind !== 'team') return json(400, { ok: false, code: 'SOLO', error: 'This is your private workspace. Create a team workspace to invite people.' });
    if (body.reset && !isOwner) return json(403, { ok: false, error: 'Only the owner can reset the invite link.' });
    if (!meta.invite || body.reset) {
      if (meta.invite) await forget(store, 'invite:' + meta.invite);
      meta.invite = randomHex(12);
      await store.put('invite:' + meta.invite, key);
      await writeJson(store, metaKey(key), meta);
    }
    return json(200, { ok: true, code: meta.invite, link: publicBase(env, request) + '/posterix.html?join=' + meta.invite });
  }

  if (path === '/api/workspaces/members') {
    const members = [];
    for (const id of Object.keys(meta.members || {})) {
      const u = await readJson(store, 'user:' + id);
      members.push({ id, email: u ? u.email : '', name: u ? u.name || '' : '', role: meta.members[id].role, joinedAt: meta.members[id].joinedAt, you: id === user.id });
    }
    members.sort((a, b) => (a.role === 'owner' ? -1 : 0) - (b.role === 'owner' ? -1 : 0) || String(a.joinedAt).localeCompare(String(b.joinedAt)));
    return json(200, { ok: true, members, canManage: isOwner });
  }

  if (path === '/api/workspaces/remove') {
    if (!isOwner) return json(403, { ok: false, error: 'Only the owner can remove people.' });
    const target = String(body.userId || '');
    if (!meta.members[target]) return json(404, { ok: false, error: 'That person is not in this workspace.' });
    if (target === user.id) return json(400, { ok: false, error: 'You own this workspace, so you cannot remove yourself.' });
    delete meta.members[target];
    await writeJson(store, metaKey(key), meta);
    await dropFromUser(store, target, key);
    return json(200, { ok: true });
  }

  if (path === '/api/workspaces/leave') {
    if (isOwner && Object.keys(meta.members).length > 1) {
      return json(400, { ok: false, code: 'OWNER', error: 'You own this workspace. Remove the other members first, or keep it.' });
    }
    if (!isOwner) {
      delete meta.members[user.id];
      await writeJson(store, metaKey(key), meta);
    }
    await dropFromUser(store, user.id, key);
    return json(200, { ok: true });
  }

  if (path === '/api/workspaces/rename') {
    if (!isOwner) return json(403, { ok: false, error: 'Only the owner can rename this workspace.' });
    meta.name = cleanName(body.name, meta.name);
    await writeJson(store, metaKey(key), meta);
    return json(200, { ok: true, workspace: workspaceView(meta, user.id) });
  }

  return json(404, { ok: false, error: 'Unknown API route.' });
}
