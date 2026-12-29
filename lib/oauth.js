/**
 * Lets a person connect an AI app (Claude, ChatGPT) to one of their workspaces.
 * This is the OAuth 2.1 part; the tools the app can then use are in lib/mcp.js.
 * No dependencies.
 *
 * How it goes: the app reads the two metadata documents, registers, and sends
 * the person to /api/oauth-authorize. They sign in to Posterix as usual, pick a
 * workspace and press Connect. The app gets a one-hour access token and a
 * refresh token. The person can disconnect it at any time in Accounts.
 *
 * Only Claude, ChatGPT and apps on the person's own computer can be sent a code
 * (see redirectApp). Because of that list, registering an app stores nothing:
 * the client_id simply carries the return addresses it was registered with.
 *
 * Routes (one path segment each, so they share api/[action].js on Vercel):
 *   GET  /.well-known/oauth-protected-resource[/api/mcp]  = /api/oauth-resource
 *   GET  /.well-known/oauth-authorization-server          = /api/oauth-server
 *   POST /api/oauth-register       dynamic client registration (RFC 7591)
 *   GET  /api/oauth-authorize      the page with the Connect button
 *   POST /api/oauth-authorize      the person's answer
 *   POST /api/oauth-token          code or refresh token -> new tokens
 *   GET  /api/oauth-connections    this person's connected apps (cookie sign-in)
 *   POST /api/oauth-connections    { disconnect: id }
 *
 * Store keys: oauthreq:<id>, oauthcode:<sha256>, oauthat:<sha256>,
 * oauthgrant:<id>, oauthgrants:<user id>, oauthused:<grant id>.
 * Codes and tokens are only ever stored hashed.
 */
import { authConfig, currentUser, htmlPage, listWorkspaces, publicBase, randomHex, sha256, workspaceRole } from './auth.js';

export const OAUTH_PATHS = ['/api/oauth-resource', '/api/oauth-server', '/api/oauth-register', '/api/oauth-authorize', '/api/oauth-token', '/api/oauth-connections'];
export const OAUTH_WELL_KNOWN = ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server'];

const SCOPE = 'outreach';
const REQUEST_TTL = 15 * 60;
const CODE_TTL = 5 * 60;
const ACCESS_TTL = 60 * 60;
const GRANT_TTL = 90 * 24 * 60 * 60;
// A refresh token may be used again this soon after its first use, in case the answer got lost.
const REUSE_GRACE_MS = 60 * 1000;
const MAX_BODY = 20000;

const seconds = (n) => Date.now() + n * 1000;
const escapeHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function readJson(store, key) {
  try { return JSON.parse((await store.get(key)) || 'null'); } catch (e) { return null; }
}
const writeJson = (store, key, value, ttl) => store.put(key, JSON.stringify(value), ttl);
const forget = (store, key) => store.put(key, '');
const locked = (store, name, fn) => (typeof store.withLock === 'function' ? store.withLock(name, fn) : fn());

const resourceUrl = (env, request) => publicBase(env, request) + '/api/mcp';

// ---------- which apps may connect ----------

/** The app behind a return address, or '' when codes must never be sent there. */
export function redirectApp(uri) {
  let u;
  try { u = new URL(String(uri)); } catch (e) { return ''; }
  if (u.username || u.password || u.hash) return '';
  if (u.protocol === 'https:' && !u.port) {
    if ((u.hostname === 'claude.ai' || u.hostname === 'claude.com') && u.pathname === '/api/mcp/auth_callback') return 'Claude';
    if (u.hostname === 'chatgpt.com' && (u.pathname === '/connector_platform_oauth_redirect' || /^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(u.pathname))) return 'ChatGPT';
  }
  if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return 'An app on your computer';
  return '';
}

function sameRedirect(registered, given) {
  if (registered === given) return true;
  // Apps on a computer pick a new port each time (RFC 8252), so the port is ignored there.
  if (redirectApp(given) !== 'An app on your computer' || redirectApp(registered) !== 'An app on your computer') return false;
  const a = new URL(registered);
  const b = new URL(given);
  return a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

function toBase64Url(text) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function clientFromId(id) {
  if (!/^px1\.[A-Za-z0-9_-]{1,4000}$/.test(String(id || ''))) return null;
  try {
    const uris = JSON.parse(atob(id.slice(4).replace(/-/g, '+').replace(/_/g, '/')));
    return Array.isArray(uris) && uris.length && uris.every((u) => typeof u === 'string' && redirectApp(u)) ? { id, redirectUris: uris } : null;
  } catch (e) {
    return null;
  }
}

async function readParams(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return {};
  if (/application\/json/.test(request.headers.get('content-type') || '')) {
    try { return JSON.parse(text) || {}; } catch (e) { return {}; }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

// ---------- tokens ----------

async function newTokens(store, grant) {
  const access = 'pxa_' + randomHex(32);
  const refresh = 'pxr_' + grant.id + '_' + randomHex(32);
  grant.refresh = (grant.refresh || []).concat({ hash: await sha256(refresh), usedAt: 0 }).slice(-10);
  await writeJson(store, 'oauthat:' + (await sha256(access)), { grantId: grant.id, resource: grant.resource, expiresAt: seconds(ACCESS_TTL) }, ACCESS_TTL);
  await writeJson(store, 'oauthgrant:' + grant.id, grant, GRANT_TTL);
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: SCOPE };
}

async function addGrant(store, userId, id) {
  await locked(store, 'oauthgrants:' + userId, async () => {
    const ids = (await readJson(store, 'oauthgrants:' + userId)) || [];
    await writeJson(store, 'oauthgrants:' + userId, ids.concat(id).slice(-50));
  });
}

async function dropGrant(store, userId, id) {
  await forget(store, 'oauthgrant:' + id);
  await forget(store, 'oauthused:' + id);
  await locked(store, 'oauthgrants:' + userId, async () => {
    const ids = (await readJson(store, 'oauthgrants:' + userId)) || [];
    await writeJson(store, 'oauthgrants:' + userId, ids.filter((x) => x !== id));
  });
}

/** Who is calling, from an Authorization header: { userId, workspace, app } or null. */
export async function tokenOwner(request, store, env) {
  const match = /^Bearer (pxa_[a-f0-9]{64})$/i.exec(request.headers.get('authorization') || '');
  if (!match) return null;
  const token = await readJson(store, 'oauthat:' + (await sha256(match[1])));
  if (!token || token.expiresAt < Date.now() || token.resource !== resourceUrl(env, request)) return null;
  const grant = await readJson(store, 'oauthgrant:' + token.grantId);
  if (!grant) return null; // disconnected
  // Removed from the workspace since: the connection stops working straight away.
  if (!(await workspaceRole(store, grant.userId, grant.workspace))) return null;
  const used = Number(await store.get('oauthused:' + grant.id)) || 0;
  if (Date.now() - used > 5 * 60 * 1000) await store.put('oauthused:' + grant.id, String(Date.now()), GRANT_TTL);
  return { userId: grant.userId, workspace: grant.workspace, app: grant.app };
}

/** The 401 that makes Claude and ChatGPT start signing in. */
export function askToSignIn(request, env, json, hadToken) {
  const res = json(401, { error: hadToken ? 'invalid_token' : 'unauthorized', error_description: 'Connect to Posterix first.' });
  res.headers.set('WWW-Authenticate', 'Bearer ' + (hadToken ? 'error="invalid_token", ' : '') +
    'resource_metadata="' + publicBase(env, request) + '/api/oauth-resource", scope="' + SCOPE + '"');
  return res;
}

// ---------- pages ----------

function page(title, body, status) {
  const res = htmlPage(title, body, status);
  // Nobody may show the Connect button inside another site.
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  return res;
}

const problem = (text) => page('Could not connect', '<h1>Could not connect</h1><p>' + escapeHtml(text) + '</p><a class="btn" href="/posterix.html">Open Posterix</a>', 400);

function signInPage(config, id, app) {
  const back = '/api/oauth-authorize?request=' + id;
  const google = config.google ? '<a class="btn" href="/api/auth/google?return=' + encodeURIComponent(back) + '">Continue with Google</a>' : '';
  const email = config.email ? '<form id="f" style="margin-top:20px"><label for="e" style="display:block;margin-bottom:8px">' + (google ? 'Or get' : 'Get') + ' a sign-in link by email</label>' +
    '<input id="e" type="email" required autocomplete="email" placeholder="you@example.com" style="box-sizing:border-box;width:100%;padding:12px 16px;border:1px solid #4a4743;border-radius:999px;background:#262422;color:inherit;font:inherit">' +
    '<button type="submit">Email me a link</button></form><p id="s" role="status"></p><script>' +
    'document.getElementById("f").addEventListener("submit",async function(ev){ev.preventDefault();var s=document.getElementById("s");s.textContent="Sending...";' +
    'try{var r=await fetch("/api/auth/email",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:document.getElementById("e").value,return:' + JSON.stringify(back) + '})});var b=await r.json();' +
    'if(b.devLink){location.href=b.devLink;return}s.textContent=r.ok?"Check your email and open the link in this browser.":(b.error||"Could not send the link.")}catch(x){s.textContent="Could not send the link."}})</script>' : '';
  return page('Sign in to Posterix', '<h1>Sign in to connect</h1><p>' + escapeHtml(app) + ' wants to work with your Posterix workspace. Sign in first.</p>' + google + email);
}

function consentPage(id, pending, user, workspaces) {
  const app = redirectApp(pending.redirectUri);
  const local = app === 'An app on your computer';
  const choices = workspaces.map((w, i) => '<label style="display:flex;gap:10px;align-items:center;padding:12px 14px;margin-top:8px;border:1px solid #4a4743;border-radius:14px;text-align:left;cursor:pointer">' +
    '<input type="radio" name="workspace" value="' + escapeHtml(w.key) + '"' + (i === 0 ? ' checked' : '') + ' style="accent-color:#a3154f">' +
    '<span>' + escapeHtml(w.name) + '<br><small style="color:#a9a49d">' + (w.kind === 'team' ? 'Team workspace' : 'Private workspace') + '</small></span></label>').join('');
  return page('Connect ' + app + ' to Posterix',
    '<h1>Connect ' + escapeHtml(local ? 'an app on your computer' : app) + '</h1>' +
    '<p>It can see your clients, your leads and your messages to them, add and update leads, and write message drafts. It can never send, approve or delete anything.</p>' +
    (local ? '<p style="color:#e0628f">Only continue if you just started this from an app you trust.</p>' : '') +
    '<form method="POST" action="/api/oauth-authorize"><input type="hidden" name="request" value="' + id + '">' +
    '<fieldset style="border:0;padding:0;margin:20px 0 0"><legend style="padding:0;color:#a9a49d">Which workspace?</legend>' + choices + '</fieldset>' +
    '<button type="submit" name="answer" value="yes">Connect</button> ' +
    '<button type="submit" name="answer" value="no" style="background:transparent;color:inherit;border:1px solid #4a4743">Cancel</button></form>' +
    '<p style="font-size:13px">Signed in as ' + escapeHtml(user.email) + '. You will go back to ' + escapeHtml(new URL(pending.redirectUri).host) + '.</p>');
}

function backToApp(env, request, pending, params) {
  const u = new URL(pending.redirectUri);
  Object.keys(params).forEach((k) => u.searchParams.set(k, params[k]));
  if (pending.state) u.searchParams.set('state', pending.state);
  u.searchParams.set('iss', publicBase(env, request)); // RFC 9207
  return new Response(null, { status: 303, headers: { Location: u.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

// ---------- routes ----------

async function authorizeStart(request, store, env, params) {
  const client = clientFromId(params.get('client_id'));
  if (!client) return problem('This app is not registered with Posterix. Remove the connection in the app and add it again.');
  const redirectUri = params.get('redirect_uri') || '';
  if (!redirectApp(redirectUri) || !client.redirectUris.some((u) => sameRedirect(u, redirectUri))) return problem('This app asked to return to an address Posterix does not allow.');
  const state = params.get('state') || '';
  if (state.length > 4000) return problem('This request is too long.');
  const pending = { clientId: client.id, redirectUri, state };
  const refuse = (error, description) => backToApp(env, request, pending, { error, error_description: description });
  if (params.get('response_type') !== 'code') return refuse('unsupported_response_type', 'Only the code flow is supported.');
  const challenge = params.get('code_challenge') || '';
  if (params.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return refuse('invalid_request', 'PKCE with S256 is required.');
  const resource = params.get('resource');
  if (resource && !isOurResource(resource, env, request)) return refuse('invalid_target', 'Unknown resource.');
  const id = randomHex(18);
  await writeJson(store, 'oauthreq:' + id, { ...pending, challenge, expiresAt: seconds(REQUEST_TTL) }, REQUEST_TTL);
  return new Response(null, { status: 302, headers: { Location: publicBase(env, request) + '/api/oauth-authorize?request=' + id, 'Cache-Control': 'no-store' } });
}

function isOurResource(value, env, request) {
  try {
    const given = new URL(value);
    const base = publicBase(env, request);
    const path = given.pathname.replace(/\/+$/, '');
    return given.origin === new URL(base).origin && (path === '/api/mcp' || path === '') && !given.search && !given.hash;
  } catch (e) {
    return false;
  }
}

async function readPending(store, id) {
  const pending = /^[a-f0-9]{36}$/.test(id || '') ? await readJson(store, 'oauthreq:' + id) : null;
  return pending && pending.expiresAt > Date.now() ? pending : null;
}

const EXPIRED = 'This took too long. Go back to the app and connect again.';

async function handleAuthorize(request, store, env, sameOrigin) {
  const config = authConfig(env);
  if (!config.required) return problem('Posterix logins are not switched on here yet, and connecting an AI app needs them.');

  if (request.method === 'GET') {
    const params = new URL(request.url).searchParams;
    const id = params.get('request');
    if (!id) return authorizeStart(request, store, env, params);
    const pending = await readPending(store, id);
    if (!pending) return problem(EXPIRED);
    const user = await currentUser(request, store);
    if (!user) return signInPage(config, id, redirectApp(pending.redirectUri));
    const workspaces = await listWorkspaces(store, user);
    if (!workspaces.length) return problem('Open Posterix once to set up your workspace, then connect again.');
    return consentPage(id, pending, user, workspaces);
  }

  if (!sameOrigin(request)) return problem('This request came from another website.');
  const body = await readParams(request);
  const pending = await readPending(store, body.request);
  if (!pending) return problem(EXPIRED);
  const user = await currentUser(request, store);
  if (!user) return problem('You are signed out. Go back to the app and connect again.');
  if (body.answer !== 'yes') {
    await forget(store, 'oauthreq:' + body.request);
    return backToApp(env, request, pending, { error: 'access_denied', error_description: 'The person pressed Cancel.' });
  }
  const workspace = String(body.workspace || '');
  if (!/^[A-Za-z0-9._-]{3,80}$/.test(workspace) || !(await workspaceRole(store, user.id, workspace))) return problem('You are not a member of that workspace.');
  await forget(store, 'oauthreq:' + body.request);
  const code = randomHex(32);
  await writeJson(store, 'oauthcode:' + (await sha256(code)), {
    userId: user.id, workspace, clientId: pending.clientId, redirectUri: pending.redirectUri, challenge: pending.challenge, expiresAt: seconds(CODE_TTL)
  }, CODE_TTL);
  return backToApp(env, request, pending, { code });
}

async function handleToken(request, store, env, json) {
  const body = await readParams(request);
  const fail = (error, description, status) => json(status || 400, { error, error_description: description });
  if (body.resource && !isOurResource(body.resource, env, request)) return fail('invalid_target', 'Unknown resource.');

  if (body.grant_type === 'authorization_code') {
    if (!/^[a-f0-9]{64}$/.test(body.code || '')) return fail('invalid_grant', 'This code is not valid.');
    const key = 'oauthcode:' + (await sha256(body.code));
    const saved = await locked(store, key, async () => {
      const found = await readJson(store, key);
      if (found) await forget(store, key); // works once
      return found;
    });
    if (!saved || saved.expiresAt < Date.now()) return fail('invalid_grant', 'This code has expired or was already used.');
    if (saved.clientId !== body.client_id || saved.redirectUri !== body.redirect_uri) return fail('invalid_grant', 'This code belongs to another app.');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(body.code_verifier || '')));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (challenge !== saved.challenge) return fail('invalid_grant', 'The code verifier does not match.');
    const grant = {
      id: randomHex(12), userId: saved.userId, workspace: saved.workspace, clientId: saved.clientId, app: redirectApp(saved.redirectUri),
      resource: resourceUrl(env, request), createdAt: new Date().toISOString(), refresh: []
    };
    const tokens = await newTokens(store, grant);
    await addGrant(store, grant.userId, grant.id);
    return json(200, tokens);
  }

  if (body.grant_type === 'refresh_token') {
    const match = /^pxr_([a-f0-9]{24})_[a-f0-9]{64}$/.exec(body.refresh_token || '');
    if (!match) return fail('invalid_grant', 'This refresh token is not valid.');
    const hash = await sha256(body.refresh_token);
    return locked(store, 'oauthgrant:' + match[1], async () => {
      const grant = await readJson(store, 'oauthgrant:' + match[1]);
      const entry = grant && grant.refresh.find((r) => r.hash === hash);
      if (!entry || (body.client_id && body.client_id !== grant.clientId)) return fail('invalid_grant', 'This refresh token is not valid.');
      if (entry.usedAt && Date.now() - entry.usedAt > REUSE_GRACE_MS) {
        // An old token turning up again means someone else may have a copy: end the connection.
        await dropGrant(store, grant.userId, grant.id);
        return fail('invalid_grant', 'This refresh token was already used.');
      }
      if (!(await workspaceRole(store, grant.userId, grant.workspace))) return fail('invalid_grant', 'No longer a member of this workspace.');
      if (!entry.usedAt) entry.usedAt = Date.now();
      return json(200, await newTokens(store, grant));
    });
  }

  return fail('unsupported_grant_type', 'Use authorization_code or refresh_token.');
}

async function handleConnections(request, store, env, json, sameOrigin) {
  const user = await currentUser(request, store);
  if (!user) return json(401, { ok: false, code: 'AUTH_REQUIRED', error: 'Sign in to Posterix first.' });
  if (request.method === 'POST') {
    if (!sameOrigin(request)) return json(403, { ok: false, code: 'CROSS_SITE', error: 'Requests from other websites are not allowed.' });
    const id = String((await readParams(request)).disconnect || '');
    const grant = /^[a-f0-9]{24}$/.test(id) ? await readJson(store, 'oauthgrant:' + id) : null;
    if (grant && grant.userId === user.id) await dropGrant(store, user.id, id);
  }
  const names = {};
  (await listWorkspaces(store, user)).forEach((w) => { names[w.key] = w.name; });
  const connections = [];
  for (const id of (await readJson(store, 'oauthgrants:' + user.id)) || []) {
    const grant = await readJson(store, 'oauthgrant:' + id);
    if (!grant || !names[grant.workspace]) continue;
    const used = Number(await store.get('oauthused:' + id)) || 0;
    connections.push({ id, app: grant.app, workspace: names[grant.workspace], createdAt: grant.createdAt, lastUsedAt: used ? new Date(used).toISOString() : '' });
  }
  return json(200, { ok: true, address: resourceUrl(env, request), connections: connections.reverse() });
}

export async function handleOauthRoute(path, request, store, env, tools) {
  const { json, sameOrigin } = tools;
  const base = publicBase(env, request);
  const method = request.method;
  const notAllowed = () => json(405, { ok: false, error: 'Method not allowed.' });

  if (path === '/api/oauth-resource' || path === '/.well-known/oauth-protected-resource') {
    if (method !== 'GET') return notAllowed();
    return json(200, { resource: resourceUrl(env, request), authorization_servers: [base], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: 'Posterix' });
  }

  if (path === '/api/oauth-server' || path === '/.well-known/oauth-authorization-server') {
    if (method !== 'GET') return notAllowed();
    return json(200, {
      issuer: base,
      authorization_endpoint: base + '/api/oauth-authorize',
      token_endpoint: base + '/api/oauth-token',
      registration_endpoint: base + '/api/oauth-register',
      scopes_supported: [SCOPE],
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true
    });
  }

  if (path === '/api/oauth-register') {
    if (method !== 'POST') return notAllowed();
    const body = await readParams(request);
    const uris = (Array.isArray(body.redirect_uris) ? body.redirect_uris : []).filter((u) => typeof u === 'string' && u.length < 500 && redirectApp(u)).slice(0, 5);
    if (!uris.length) return json(400, { error: 'invalid_redirect_uri', error_description: 'Posterix connects to Claude, ChatGPT and apps on your own computer.' });
    return json(201, {
      client_id: 'px1.' + toBase64Url(JSON.stringify(uris)),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: String(body.client_name || '').slice(0, 80),
      redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: SCOPE
    });
  }

  if (path === '/api/oauth-authorize') {
    if (method !== 'GET' && method !== 'POST') return notAllowed();
    return handleAuthorize(request, store, env, sameOrigin);
  }

  if (path === '/api/oauth-token') {
    if (method !== 'POST') return notAllowed();
    return handleToken(request, store, env, json);
  }

  if (path === '/api/oauth-connections') {
    if (method !== 'GET' && method !== 'POST') return notAllowed();
    return handleConnections(request, store, env, json, sameOrigin);
  }

  return json(404, { ok: false, error: 'Unknown API route.' });
}
