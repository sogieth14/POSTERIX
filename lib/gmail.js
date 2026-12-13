/**
 * Posterix Gmail sending + reply tracking. No dependencies; runs on the
 * Cloudflare worker, the local Node server and Vercel functions.
 *
 * Routes (all handled from lib/api.js):
 *   GET  /api/google/connect?key=WS[&return=URL]  -> redirects to Google sign-in
 *   GET  /api/google/callback?code&state          -> stores the connection, redirects back
 *   GET  /api/google/status?key=WS                -> { configured, connected, email, sentToday, dailyCap }
 *   POST /api/google/disconnect?key=WS
 *   POST /api/email/send?key=WS  { id }           -> sends ONE approved email from the outbox
 *   POST /api/email/check-replies?key=WS          -> marks replies and bounces on sent emails
 *
 * Safety: only messages a person already approved (status approved, sending
 * or failed) can be sent, one per request, and never more than the daily cap.
 * The Google refresh token is stored server-side only and never returned.
 *
 * Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, optional PUBLIC_URL (used for the
 * redirect URI), optional POSTERIX_DAILY_EMAIL_CAP (default 40).
 */

const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.metadata'
];
const DEFAULT_DAILY_CAP = 40;
const STATE_TTL_MS = 15 * 60 * 1000;

function hosts(env) {
  // Tests point every Google host at one local mock server.
  const mock = env && env.POSTERIX_GOOGLE_MOCK_BASE;
  return {
    auth: mock ? mock + '/o/oauth2/v2/auth' : 'https://accounts.google.com/o/oauth2/v2/auth',
    token: mock ? mock + '/token' : 'https://oauth2.googleapis.com/token',
    revoke: mock ? mock + '/revoke' : 'https://oauth2.googleapis.com/revoke',
    gmail: mock ? mock + '/gmail/v1/users/me' : 'https://gmail.googleapis.com/gmail/v1/users/me'
  };
}

function configured(env) {
  return !!(env && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function dailyCap(env) {
  const n = Number(env && env.POSTERIX_DAILY_EMAIL_CAP);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_DAILY_CAP;
}

function publicBase(env, request) {
  const fixed = env && env.PUBLIC_URL ? String(env.PUBLIC_URL).replace(/\/+$/, '') : '';
  if (fixed) return fixed;
  const url = new URL(request.url);
  const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  const host = request.headers.get('x-forwarded-host') || url.host;
  return proto + '://' + host;
}

function redirectUri(env, request) {
  return publicBase(env, request) + '/api/google/callback';
}

function randomId() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readJson(store, k) {
  const text = await store.get(k);
  if (!text) return null;
  try { return typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return null; }
}

const connKey = (ws) => 'gmail:' + ws;
const stateKey = (id) => 'gmailstate:' + id;
const countKey = (ws, day) => 'gmailcount:' + ws + ':' + day;
const today = () => new Date().toISOString().slice(0, 10);

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const utf8 = (s) => new TextEncoder().encode(String(s));
const b64 = (s) => bytesToBase64(utf8(s));
const b64url = (s) => b64(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function decodeJwtPayload(token) {
  try {
    const part = String(token || '').split('.')[1] || '';
    const bin = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch (e) {
    return {};
  }
}

const oneLine = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();

function encodeHeader(value) {
  const v = oneLine(value);
  return /^[\x20-\x7e]*$/.test(v) ? v : '=?UTF-8?B?' + b64(v) + '?=';
}

export function extractEmail(value) {
  const m = String(value || '').match(/[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+/);
  return m ? m[0] : '';
}

export function buildMime({ from, to, subject, body, inReplyTo }) {
  const lines = [
    'From: ' + oneLine(from),
    'To: ' + oneLine(to),
    'Subject: ' + encodeHeader(subject),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64'
  ];
  if (inReplyTo) {
    lines.push('In-Reply-To: ' + oneLine(inReplyTo));
    lines.push('References: ' + oneLine(inReplyTo));
  }
  const encodedBody = b64(String(body || '').replace(/\r?\n/g, '\r\n')).replace(/.{1,76}/g, '$&\r\n');
  return lines.join('\r\n') + '\r\n\r\n' + encodedBody;
}

async function tokenRequest(env, params) {
  const res = await fetch(hosts(env).token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString()
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    const err = new Error(body.error_description || body.error || 'Google sign-in failed.');
    err.code = body.error || 'token_error';
    throw err;
  }
  return body;
}

async function accessToken(env, store, ws) {
  const conn = await readJson(store, connKey(ws));
  if (!conn || !conn.refreshToken) {
    const err = new Error('Gmail is not connected for this workspace.');
    err.code = 'NOT_CONNECTED';
    throw err;
  }
  if (conn.accessToken && conn.accessExpiresAt && conn.accessExpiresAt - 60000 > Date.now()) return { token: conn.accessToken, conn };
  let fresh;
  try {
    fresh = await tokenRequest(env, {
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: conn.refreshToken,
      grant_type: 'refresh_token'
    });
  } catch (e) {
    if (e.code === 'invalid_grant') {
      await store.put(connKey(ws), '');
      e.message = 'Gmail access was removed or expired. Connect Gmail again.';
      e.code = 'NOT_CONNECTED';
    }
    throw e;
  }
  conn.accessToken = fresh.access_token;
  conn.accessExpiresAt = Date.now() + (Number(fresh.expires_in) || 3600) * 1000;
  await store.put(connKey(ws), JSON.stringify(conn));
  return { token: conn.accessToken, conn };
}

async function gmail(env, token, path, init) {
  const res = await fetch(hosts(env).gmail + path, {
    ...(init || {}),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...((init && init.headers) || {}) }
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((body.error && body.error.message) || 'Gmail request failed (' + res.status + ').');
    err.status = res.status;
    throw err;
  }
  return body;
}

function redirect(location) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

function safeReturn(env, request, raw) {
  const base = publicBase(env, request);
  try {
    const u = new URL(raw || '/posterix.html', base);
    // Only ever send people back to this same site.
    if (u.origin !== new URL(base).origin) return base + '/posterix.html';
    return u.origin + u.pathname;
  } catch (e) {
    return base + '/posterix.html';
  }
}

/** Routes that do not need a workspace key in the URL. */
export async function handleGoogleCallback(request, store, env, json) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const saved = /^[a-f0-9]{36}$/.test(state) ? await readJson(store, stateKey(state)) : null;
  if (saved) await store.put(stateKey(state), '');
  const back = (saved && saved.returnTo) || publicBase(env, request) + '/posterix.html';
  if (!saved || Date.now() - saved.createdAt > STATE_TTL_MS) return redirect(back + '?gmail=expired#accounts');
  if (url.searchParams.get('error')) return redirect(back + '?gmail=cancelled#accounts');
  try {
    const tokens = await tokenRequest(env, {
      code: url.searchParams.get('code') || '',
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri(env, request),
      grant_type: 'authorization_code'
    });
    const granted = String(tokens.scope || '');
    if (granted && granted.indexOf('gmail.send') === -1) return redirect(back + '?gmail=missing-permission#accounts');
    const existing = await readJson(store, connKey(saved.key));
    const refreshToken = tokens.refresh_token || (existing && existing.refreshToken);
    if (!refreshToken) return redirect(back + '?gmail=error#accounts');
    const email = decodeJwtPayload(tokens.id_token).email || (existing && existing.email) || '';
    await store.put(connKey(saved.key), JSON.stringify({
      email,
      refreshToken,
      accessToken: tokens.access_token,
      accessExpiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
      canReadReplies: !granted || granted.indexOf('gmail.metadata') !== -1 || granted.indexOf('gmail.readonly') !== -1,
      connectedAt: new Date().toISOString()
    }));
    return redirect(back + '?gmail=connected#accounts');
  } catch (e) {
    return redirect(back + '?gmail=error#accounts');
  }
}

/**
 * Workspace routes. `ctx` gives access to the workspace helpers in lib/api.js.
 * Returns a Response, or null when the path is not a Gmail route.
 */
export async function handleGmailRoute(path, request, store, env, key, ctx) {
  const { json, readWorkspace, writeWorkspace } = ctx;

  if (path === '/api/google/status') {
    const conn = await readJson(store, connKey(key));
    const sent = Number(await store.get(countKey(key, today()))) || 0;
    return json(200, {
      ok: true,
      configured: configured(env),
      connected: !!(conn && conn.refreshToken),
      email: conn && conn.refreshToken ? conn.email || '' : '',
      canReadReplies: !!(conn && conn.canReadReplies),
      sentToday: sent,
      dailyCap: dailyCap(env)
    });
  }

  if (path === '/api/google/connect') {
    if (!configured(env)) {
      return json(503, { ok: false, code: 'NOT_CONFIGURED', error: 'Gmail is not set up on this server yet (missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).' });
    }
    const id = randomId().slice(0, 36);
    const returnTo = safeReturn(env, request, new URL(request.url).searchParams.get('return'));
    await store.put(stateKey(id), JSON.stringify({ key, returnTo, createdAt: Date.now() }));
    const q = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri(env, request),
      response_type: 'code',
      scope: SCOPES.join(' '),
      access_type: 'offline',
      include_granted_scopes: 'true',
      prompt: 'consent select_account',
      state: id
    });
    return redirect(hosts(env).auth + '?' + q.toString());
  }

  if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });

  if (path === '/api/google/disconnect') {
    const conn = await readJson(store, connKey(key));
    if (conn && conn.refreshToken) {
      try {
        await fetch(hosts(env).revoke, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: conn.refreshToken }).toString()
        });
      } catch (e) { /* the token is forgotten below either way */ }
    }
    await store.put(connKey(key), '');
    return json(200, { ok: true });
  }

  if (path === '/api/email/send') {
    let payload = {};
    try { payload = JSON.parse((await request.text()) || '{}'); } catch (e) { return json(400, { ok: false, error: 'Invalid request.' }); }
    const data = await readWorkspace(store, key);
    const outbox = data && Array.isArray(data.outbox) ? data.outbox : [];
    const item = outbox.find((m) => m && m.id === payload.id);
    if (!item) return json(404, { ok: false, code: 'NOT_FOUND', error: 'Message not found. Sync and try again.' });
    if (!/email/i.test(String(item.channel || ''))) return json(400, { ok: false, error: 'Only email messages can be sent with Gmail.' });
    if (!['approved', 'sending', 'failed'].includes(item.status)) {
      return json(409, { ok: false, code: 'NOT_APPROVED', error: item.status === 'sent' ? 'This email was already sent.' : 'Approve this email before sending it.' });
    }
    const to = extractEmail(item.recipient);
    if (!to) return json(400, { ok: false, error: 'This email has no valid address.' });
    if (!String(item.subject || '').trim()) return json(400, { ok: false, error: 'Add a subject line first.' });
    if (!String(item.message || '').trim()) return json(400, { ok: false, error: 'The message is empty.' });

    const connected = await readJson(store, connKey(key));
    if (!connected || !connected.refreshToken) return json(409, { ok: false, code: 'NOT_CONNECTED', error: 'Gmail is not connected for this workspace.' });
    const day = today();
    const sentToday = Number(await store.get(countKey(key, day))) || 0;
    const cap = dailyCap(env);
    if (sentToday >= cap) {
      return json(429, { ok: false, code: 'DAILY_CAP', error: `Daily limit reached (${cap} emails). Sending more from one inbox in a day hurts deliverability. Try again tomorrow.` });
    }

    let auth;
    try { auth = await accessToken(env, store, key); } catch (e) {
      return json(e.code === 'NOT_CONNECTED' ? 409 : 502, { ok: false, code: e.code || 'AUTH', error: e.message });
    }
    const parent = item.followUpOf ? outbox.find((m) => m && m.id === item.followUpOf) : null;
    const raw = buildMime({
      from: auth.conn.email || 'me',
      to,
      subject: item.subject,
      body: item.message,
      inReplyTo: parent && parent.rfcMessageId
    });
    const now = new Date().toISOString();
    let sent;
    try {
      const reqBody = { raw: b64url(raw) };
      if (parent && parent.gmailThreadId) reqBody.threadId = parent.gmailThreadId;
      sent = await gmail(env, auth.token, '/messages/send', { method: 'POST', body: JSON.stringify(reqBody) });
    } catch (e) {
      item.status = 'failed';
      item.sendError = 'Gmail: ' + e.message;
      item.updatedAt = now;
      data.updatedAt = now;
      await writeWorkspace(store, key, data);
      return json(502, { ok: false, error: item.sendError, item });
    }
    await store.put(countKey(key, day), String(sentToday + 1));
    let rfcMessageId = '';
    try {
      const meta = await gmail(env, auth.token, '/messages/' + encodeURIComponent(sent.id) + '?format=metadata&metadataHeaders=Message-ID');
      const h = ((meta.payload && meta.payload.headers) || []).find((x) => /^message-id$/i.test(x.name));
      rfcMessageId = h ? h.value : '';
    } catch (e) { /* threading for follow-ups still works through threadId */ }

    item.status = 'sent';
    item.sentAt = now;
    item.sendError = '';
    item.sentVia = 'gmail';
    item.sentFrom = auth.conn.email || '';
    item.gmailMessageId = sent.id || '';
    item.gmailThreadId = sent.threadId || '';
    item.rfcMessageId = rfcMessageId;
    item.updatedAt = now;
    if (parent && !parent.followUpClosedAt) {
      parent.followUpClosedAt = now;
      parent.updatedAt = now;
    }
    const lead = item.leadId && Array.isArray(data.leads) ? data.leads.find((l) => l && l.id === item.leadId) : null;
    if (lead && lead.stage === 'new' && !item.followUpStep) {
      lead.stage = 'warm';
      lead.updatedAt = now;
    }
    data.syncRevision = (Number(data.syncRevision) || 0) + 1;
    data.updatedAt = now;
    await writeWorkspace(store, key, data);
    return json(200, { ok: true, item, sentToday: sentToday + 1, dailyCap: cap });
  }

  if (path === '/api/email/check-replies') {
    const conn = await readJson(store, connKey(key));
    if (!conn || !conn.refreshToken) return json(409, { ok: false, code: 'NOT_CONNECTED', error: 'Gmail is not connected.' });
    const data = await readWorkspace(store, key);
    const outbox = data && Array.isArray(data.outbox) ? data.outbox : [];
    const waiting = outbox.filter((m) => m && m.status === 'sent' && m.gmailThreadId && !m.repliedAt && !m.bouncedAt)
      .slice(0, 50);
    if (!waiting.length) return json(200, { ok: true, checked: 0, replies: 0, bounces: 0 });
    let auth;
    try { auth = await accessToken(env, store, key); } catch (e) {
      return json(409, { ok: false, code: e.code || 'AUTH', error: e.message });
    }
    const me = String(auth.conn.email || '').toLowerCase();
    const now = new Date().toISOString();
    let replies = 0, bounces = 0;
    const byThread = {};
    waiting.forEach((m) => { (byThread[m.gmailThreadId] = byThread[m.gmailThreadId] || []).push(m); });
    for (const threadId of Object.keys(byThread)) {
      let thread;
      try {
        thread = await gmail(env, auth.token, '/threads/' + encodeURIComponent(threadId) + '?format=metadata&metadataHeaders=From');
      } catch (e) {
        if (e.status === 403) return json(403, { ok: false, code: 'NO_READ_PERMISSION', error: 'Posterix can send but was not allowed to see replies. Reconnect Gmail and allow it.' });
        continue;
      }
      for (const item of byThread[threadId]) {
        const sentAt = Date.parse(item.sentAt || '') || 0;
        for (const msg of thread.messages || []) {
          if (Number(msg.internalDate) <= sentAt) continue;
          const fromHeader = ((msg.payload && msg.payload.headers) || []).find((h) => /^from$/i.test(h.name));
          const from = String(fromHeader ? fromHeader.value : '').toLowerCase();
          if (!from || (me && from.indexOf(me) !== -1)) continue;
          if (/mailer-daemon|postmaster/.test(from)) {
            item.bouncedAt = now;
            item.sendError = 'Bounced: the address did not accept the email.';
            item.followUpClosedAt = item.followUpClosedAt || now;
            item.updatedAt = now;
            bounces += 1;
            break;
          }
          item.repliedAt = new Date(Number(msg.internalDate) || Date.now()).toISOString();
          item.updatedAt = now;
          replies += 1;
          // Earlier messages in the same chain stop reminding as well.
          let up = item.followUpOf ? outbox.find((m) => m.id === item.followUpOf) : null;
          while (up) {
            if (!up.repliedAt) { up.repliedAt = item.repliedAt; up.updatedAt = now; }
            up = up.followUpOf ? outbox.find((m) => m.id === up.followUpOf) : null;
          }
          const lead = item.leadId && Array.isArray(data.leads) ? data.leads.find((l) => l && l.id === item.leadId) : null;
          if (lead && lead.stage !== 'won' && lead.stage !== 'lost' && lead.stage !== 'replied') {
            lead.stage = 'replied';
            lead.updatedAt = now;
          }
          break;
        }
      }
    }
    if (replies || bounces) {
      data.syncRevision = (Number(data.syncRevision) || 0) + 1;
      data.updatedAt = now;
      await writeWorkspace(store, key, data);
    }
    return json(200, { ok: true, checked: waiting.length, replies, bounces });
  }

  return null;
}

export const GMAIL_PATHS = ['/api/google/status', '/api/google/connect', '/api/google/disconnect', '/api/email/send', '/api/email/check-replies'];
