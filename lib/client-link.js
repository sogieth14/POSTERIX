/**
 * Posterix client links: one private page per client, where the client reads
 * their posts, approves them or asks for changes, comments, sends requests and
 * files, and sees how their accounts are doing.
 *
 * The page never receives the workspace. The server picks out the few things
 * that client may see (clientView below) and sends only those. Other clients,
 * plain drafts, notes and voice profiles never leave. Outreach stays private
 * unless the team turns it on for that client (outreachView below).
 *
 * Team routes (need ?key=WORKSPACE_KEY and, with logins on, a member):
 *   GET  /api/client/links                       -> { links: { clientId: {...} }, brand }
 *   GET  /api/client/preview?clientId=           -> what that client sees, for the team; needs no link and cannot answer
 *   POST /api/client/create { clientId, reset }  -> makes the link, or a new one (the old one stops working)
 *   POST /api/client/revoke { clientId }         -> turns the link off
 *   POST /api/client/outreach { clientId, show: 'off'|'totals'|'full', lists: [lead list ids] }
 *   POST /api/client/brand  { name, logo }       -> agency name and logo shown on every client page
 *   GET  /api/client/file?id=                    -> a file a client sent
 *
 * Client routes (the secret from the link is the only way in; no account):
 *   POST /api/client/view   { token }
 *   POST /api/client/answer { token, approvalId, state, note, by }
 *   POST /api/client/send   { token, kind, text, link, wantedBy, approvalId, parentId, files, by }
 *   POST /api/client/upload { token, name, size } or, for a small photo, { token, name, data }
 *
 * The secret sits after the # in the link, so browsers never put it in the
 * address they request, and it does not end up in server logs or referrers.
 *
 * Store keys: clientlinks:<workspace key>  the team's record of links + brand + outreach choices
 *             clientlink:<sha256 of token> which workspace and client a link opens
 *             clientseen:<workspace key>:<client id>  when the client last looked
 *             clientsent:<workspace key>:<client id>  how much they sent today
 */
import { clientResultsSeries } from './results.js';
import { uploadRules, startUpload, ownFiles, openFile } from './client-files.js';

export const CLIENT_TEAM_PATHS = ['/api/client/links', '/api/client/preview', '/api/client/create', '/api/client/revoke', '/api/client/brand', '/api/client/outreach', '/api/client/file'];
export const CLIENT_PUBLIC_PATHS = ['/api/client/view', '/api/client/answer', '/api/client/send', '/api/client/upload'];

const TOKEN_RE = /^[a-f0-9]{48}$/;
const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const MAX_LOGO_CHARS = 200000;
const MAX_NOTE = 2000;
const MAX_NAME = 60;
const MAX_BODY = 250000;
const MAX_UPLOAD_BODY = 2200000;
const DAILY = { send: 60, upload: 60 };   // per client, so a leaked link can't flood the agency

const linksKey = (ws) => 'clientlinks:' + ws;
const seenKey = (ws, clientId) => 'clientseen:' + ws + ':' + clientId;

function randomToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function tokenKey(token) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return 'clientlink:' + Array.from(new Uint8Array(buf)).map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function readJson(store, key) {
  const text = await store.get(key);
  if (!text) return null;
  try { return typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return null; }
}

async function readRecord(store, ws) {
  const saved = (await readJson(store, linksKey(ws))) || {};
  // No prototype, so a made-up client id such as "constructor" finds nothing.
  const links = Object.assign(Object.create(null), saved.links);
  const outreach = Object.assign(Object.create(null), saved.outreach);
  return { links, outreach, brand: saved.brand || { name: '', logo: '' } };
}

async function readBody(request, max = MAX_BODY) {
  const text = await request.text();
  if (text.length > max) return null;
  try {
    const body = text ? JSON.parse(text) : {};
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch (e) {
    return null;
  }
}

function cleanLine(raw, max) {
  return String(raw == null ? '' : raw).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function cleanNote(raw) {
  return String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, MAX_NOTE);
}

const str = (v) => (typeof v === 'string' ? v : '');
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const httpUrl = (v) => (/^https?:\/\//i.test(str(v)) ? v : '');
const newestFirst = (field) => (a, b) => str(b[field]).localeCompare(str(a[field]));

/** A post waits for the client only while its text is still the text that was sent. */
function isOpen(approval, drafts) {
  if (approval.state !== 'waiting') return false;
  const draft = drafts.find((d) => d.id === approval.draftId);
  return !!draft && str(draft.content) === str(approval.content);
}

const STAT_FIELDS = ['impressions', 'views', 'engagements', 'likes', 'comments', 'replies', 'reposts', 'shares', 'saves', 'clicks'];
function publicStats(stats) {
  const out = {};
  STAT_FIELDS.forEach((k) => { if (stats && typeof stats[k] === 'number' && Number.isFinite(stats[k])) out[k] = stats[k]; });
  return out;
}

const SHOW = ['off', 'totals', 'full'];
const MAX_PEOPLE = 100;
// Some leads are saved under their email address or phone number, which is not a name to pass on.
const publicName = (v) => (/\S@\S+\.\S|\d{3}[\s().-]*\d{3,}/.test(str(v)) ? '' : str(v).trim());

/**
 * The outreach done for one client, or null while it is off. The choice names
 * the lead lists that are this client's; people outside them never count or show.
 * 'totals' is numbers only. 'full' adds who was contacted and the messages that
 * were really sent, never contact details, notes, unsent messages or replies.
 */
function outreachView(ws, choice) {
  const show = choice && choice.show;
  if (show !== 'totals' && show !== 'full') return null;
  const lists = new Set(list(ws.leadLists).map((l) => l.id).filter((id) => id && Array.isArray(choice.lists) && choice.lists.includes(id)));
  if (!lists.size) return null;
  const sent = new Map();
  list(ws.outbox).filter((m) => m.status === 'sent' && !m.bouncedAt && m.leadId).forEach((m) => sent.set(m.leadId, [...(sent.get(m.leadId) || []), m]));
  const people = list(ws.leads).filter((l) => lists.has(l.listId))
    .map((lead) => ({ lead, messages: (sent.get(lead.id) || []).sort((a, b) => str(a.sentAt).localeCompare(str(b.sentAt))) }))
    .filter((p) => p.messages.length || ['warm', 'replied', 'won'].includes(p.lead.stage))
    .map((p) => ({ ...p, state: ['won', 'lost'].includes(p.lead.stage) ? p.lead.stage : p.lead.stage === 'replied' || p.messages.some((m) => m.repliedAt) ? 'replied' : 'contacted' }));
  const messages = people.flatMap((p) => p.messages);
  const since = Date.now() - 30 * 864e5;
  const recent = (field) => messages.filter((m) => Date.parse(m[field]) >= since).length;
  const totals = {
    people: people.length, sent: messages.length,
    replied: people.filter((p) => p.state === 'replied' || p.state === 'won' || p.messages.some((m) => m.repliedAt)).length,
    won: people.filter((p) => p.state === 'won').length,
    sentRecent: recent('sentAt'), repliedRecent: recent('repliedAt')
  };
  if (show === 'totals') return { totals };
  return {
    totals,
    people: people.map((p) => ({
      name: publicName(p.lead.name), company: publicName(p.lead.company), platform: str(p.lead.platform), state: p.state,
      at: p.messages.length ? str(p.messages[p.messages.length - 1].sentAt) : '',
      messages: p.messages.slice(-10).map((m) => ({ text: str(m.message), at: str(m.sentAt) }))
    })).sort(newestFirst('at')).slice(0, MAX_PEOPLE)
  };
}

/**
 * Everything one client may see, built field by field. Anything not named
 * here stays private, including fields added to the workspace later.
 */
export function clientView(data, clientId, outreach) {
  const ws = data || {};
  const client = list(ws.clients).find((c) => c.id === clientId);
  if (!client) return null;
  const mine = (name) => list(ws[name]).filter((x) => x.clientId === clientId);
  const drafts = mine('drafts');
  const approvals = mine('approvals');

  const published = [];
  drafts.forEach((d) => {
    const live = list(d.posts).filter((p) => p.status === 'published');
    live.forEach((p) => published.push({ content: str(d.content), platform: str(p.platform), url: httpUrl(p.url), at: str(p.at) || str(d.publishedAt), stats: publicStats(p.stats) }));
    if (!live.length && d.xStats && typeof d.xStats === 'object' && httpUrl(d.xStats.url)) {
      published.push({ content: str(d.content), platform: 'twitter', url: d.xStats.url, at: str(d.publishedAt), stats: publicStats(d.xStats) });
    }
  });
  const messages = mine('clientMessages').sort((a, b) => str(a.createdAt).localeCompare(str(b.createdAt)));
  const message = (m) => ({
    id: m.id, from: m.from === 'team' ? 'team' : 'client', by: str(m.by), text: str(m.text), link: httpUrl(m.link), at: str(m.createdAt),
    files: list(m.files).map((f) => ({ name: str(f.name), type: str(f.type) }))
  });
  // Comments belong to the post, so they stay when a new version is sent.
  const comments = (a) => messages.filter((m) => m.kind === 'comment' && m.draftId === a.draftId).slice(-50).map(message);
  const isPublished = (draftId) => drafts.some((d) => d.id === draftId && list(d.posts).some((p) => p.status === 'published'));

  return {
    client: { name: str(client.name) },
    waiting: approvals.filter((a) => isOpen(a, drafts))
      .sort((a, b) => (str(a.scheduledDate) || '9999').localeCompare(str(b.scheduledDate) || '9999') || str(a.sentAt).localeCompare(str(b.sentAt)))
      .map((a) => ({ id: a.id, content: str(a.content), scheduledDate: str(a.scheduledDate), sentAt: str(a.sentAt), comments: comments(a) })),
    answered: approvals.filter((a) => (a.state === 'approved' || a.state === 'changes') && !isPublished(a.draftId))
      .sort(newestFirst('answeredAt')).slice(0, 60)
      .map((a) => ({ id: a.id, content: str(a.content), scheduledDate: str(a.scheduledDate), state: a.state, note: str(a.note), answeredBy: str(a.answeredBy), answeredAt: str(a.answeredAt), final: !!a.handledAt, comments: comments(a) })),
    requests: messages.filter((m) => m.kind === 'request').reverse().slice(0, 40).map((m) => ({
      ...message(m), wantedBy: str(m.wantedBy),
      state: m.draftId && drafts.some((d) => d.id === m.draftId) ? (isPublished(m.draftId) ? 'posted' : 'making') : m.handledAt ? 'seen' : 'sent',
      replies: messages.filter((x) => x.kind === 'reply' && x.parentId === m.id).slice(-50).map(message)
    })),
    published: published.sort(newestFirst('at')).slice(0, 60),
    results: mine('clientResults').sort(newestFirst('to')).slice(0, 24).map((r) => ({
      from: str(r.from), to: str(r.to), note: str(r.note),
      numbers: list(r.numbers).slice(0, 12).map((n) => ({
        label: str(n.label),
        value: Number.isFinite(n.value) ? n.value : 0,
        previous: Number.isFinite(n.previous) ? n.previous : null
      }))
    })),
    reports: mine('reports').filter((r) => r.status === 'approved').sort(newestFirst('to')).slice(0, 24)
      .map((r) => ({ from: str(r.from), to: str(r.to), text: str(r.text) })),
    outreach: outreachView(ws, outreach)
  };
}

/** The whole page for one client: the agency's name and logo, clientView, and their accounts. */
async function clientPage(store, env, ws, { brand, outreach }, data, clientId) {
  const view = clientView(data, clientId, outreach);
  if (!view) return null;
  const meta = await readJson(store, 'wsmeta:' + ws);
  const teamName = meta && meta.kind === 'team' ? str(meta.name) : '';
  return { agency: { name: brand.name || teamName, logo: brand.logo || '' }, uploads: uploadRules(env), accounts: await clientResultsSeries(store, ws, clientId), ...view };
}

// ---------- the team's side ----------

export function handleClientTeamRoute(path, request, store, env, key, helpers) {
  const run = () => teamRoute(path, request, store, env, key, helpers);
  // Links, brand and outreach choices share one record, so changes take turns.
  return request.method === 'POST' && typeof store.lock === 'function' ? store.lock(linksKey(key), run) : run();
}

async function teamRoute(path, request, store, env, key, helpers) {
  const { json, readWorkspace, publicBase } = helpers;
  const record = await readRecord(store, key);
  const save = () => store.put(linksKey(key), JSON.stringify(record));
  const linkFor = async (clientId) => {
    const link = record.links[clientId];
    return { url: publicBase(env, request) + '/client.html#' + link.token, createdAt: link.createdAt, lastSeenAt: (await store.get(seenKey(key, clientId))) || '' };
  };

  if (path === '/api/client/links') {
    if (request.method !== 'GET') return json(405, { ok: false, error: 'Method not allowed.' });
    const links = {};
    for (const id of Object.keys(record.links)) links[id] = await linkFor(id);
    return json(200, { ok: true, links, brand: record.brand, outreach: record.outreach });
  }

  if (path === '/api/client/preview') {
    if (request.method !== 'GET') return json(405, { ok: false, error: 'Method not allowed.' });
    const clientId = new URL(request.url).searchParams.get('clientId');
    const page = await clientPage(store, env, key, { brand: record.brand, outreach: record.outreach[clientId] }, await readWorkspace(store, key), clientId);
    return page ? json(200, { ok: true, ...page }) : json(404, { ok: false, error: 'This client has not synced yet. Wait a moment and try again.' });
  }

  if (path === '/api/client/file') {
    if (request.method !== 'GET') return json(405, { ok: false, error: 'Method not allowed.' });
    return (await openFile(store, env, key, new URL(request.url).searchParams.get('id'))) || json(404, { ok: false, error: 'This file is no longer here. Files are kept for 60 days.' });
  }

  if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });
  const body = await readBody(request);
  if (!body) return json(400, { ok: false, error: 'Invalid request.' });

  if (path === '/api/client/brand') {
    const logo = str(body.logo);
    if (logo && (logo.length > MAX_LOGO_CHARS || !LOGO_RE.test(logo))) {
      return json(400, { ok: false, error: 'Use a PNG, JPG or WebP logo, smaller than 150 KB.' });
    }
    record.brand = { name: cleanLine(body.name, MAX_NAME), logo };
    await save();
    return json(200, { ok: true, brand: record.brand });
  }

  const clientId = str(body.clientId);
  const old = clientId ? record.links[clientId] : null;

  if (path === '/api/client/outreach') {
    if (!SHOW.includes(body.show) || !Array.isArray(body.lists)) return json(400, { ok: false, error: 'Invalid request.' });
    const data = await readWorkspace(store, key);
    const clients = list(data && data.clients).map((c) => c.id);
    if (!clients.includes(clientId)) return json(404, { ok: false, error: 'This client has not synced yet. Wait a moment and try again.' });
    const lists = list(data.leadLists).map((l) => l.id).filter((id) => id && body.lists.includes(id));
    // One client's outreach must never reach another, so a list has one client at a time.
    const taken = clients.some((id) => id !== clientId && record.outreach[id] && record.outreach[id].lists.some((l) => lists.includes(l)));
    if (taken) return json(409, { ok: false, error: 'That list already belongs to another client. Untick it there first.' });
    record.outreach[clientId] = { show: body.show, lists };
    await save();
    return json(200, { ok: true, outreach: record.outreach[clientId] });
  }

  if (path === '/api/client/create') {
    const data = await readWorkspace(store, key);
    if (!list(data && data.clients).some((c) => c.id === clientId)) {
      return json(404, { ok: false, error: 'This client has not synced yet. Wait a moment and try again.' });
    }
    if (!old || body.reset) {
      const token = randomToken();
      if (old) await store.put(await tokenKey(old.token), '');
      record.links[clientId] = { token, createdAt: new Date().toISOString() };
      await store.put(seenKey(key, clientId), '');
      await store.put(await tokenKey(token), JSON.stringify({ key, clientId }));
      await save();
    }
    return json(200, { ok: true, link: await linkFor(clientId) });
  }

  if (path === '/api/client/revoke') {
    if (old) {
      await store.put(await tokenKey(old.token), '');
      delete record.links[clientId];
      await save();
      await store.put(seenKey(key, clientId), '');
    }
    return json(200, { ok: true });
  }

  return json(404, { ok: false, error: 'Unknown API route.' });
}

// ---------- the client's side ----------

/** Which workspace and client a secret opens, or null. Both records must agree. */
async function openLink(store, token) {
  if (!TOKEN_RE.test(str(token))) return null;
  const target = await readJson(store, await tokenKey(token));
  if (!target || !target.key || !target.clientId) return null;
  const record = await readRecord(store, target.key);
  const link = record.links[target.clientId];
  if (!link || link.token !== token) return null;
  return { key: target.key, clientId: target.clientId, brand: record.brand, outreach: record.outreach[target.clientId] };
}

/** Counts one more thing sent today. False once the day's limit is reached. */
async function underDailyLimit(store, open, what) {
  const name = 'clientsent:' + open.key + ':' + open.clientId;
  const today = new Date().toISOString().slice(0, 10);
  const saved = await readJson(store, name);
  const count = saved && saved.day === today ? saved : { day: today };
  if ((count[what] || 0) >= DAILY[what]) return false;
  count[what] = (count[what] || 0) + 1;
  await store.put(name, JSON.stringify(count), 2 * 86400);
  return true;
}
const TOO_MANY = 'That is a lot for one day. Try again tomorrow, or contact your agency directly.';

export async function handleClientPublicRoute(path, request, store, env, helpers) {
  const { json, readWorkspace, writeWorkspace } = helpers;
  if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });
  const body = await readBody(request, path === '/api/client/upload' ? MAX_UPLOAD_BODY : MAX_BODY);
  // One answer for every kind of bad link, so it gives nothing away.
  const closed = () => json(404, { ok: false, code: 'LINK_CLOSED', error: 'This link is not active. Ask your agency for a new one.' });
  const open = body && (await openLink(store, body.token));
  if (!open) return closed();

  const respond = async (data) => {
    const page = await clientPage(store, env, open.key, open, data, open.clientId);
    return page ? json(200, { ok: true, ...page }) : closed();
  };

  if (path === '/api/client/view') {
    const data = await readWorkspace(store, open.key);
    const res = await respond(data);
    if (res.status === 200) await store.put(seenKey(open.key, open.clientId), new Date().toISOString());
    return res;
  }

  // Hold the same lock the team's own saves use, so neither overwrites the other.
  const locked = typeof store.lock === 'function' ? store.lock : (name, fn) => fn();
  const change = (fn) => locked('workspace:' + open.key, async () => {
    // The link or the outreach choice may have changed while we waited for the lock.
    const still = await openLink(store, body.token);
    if (!still) return closed();
    Object.assign(open, still);
    const data = await readWorkspace(store, open.key);
    if (!clientView(data, open.clientId)) return closed();
    const now = new Date().toISOString();
    const refused = await fn(data, now);
    if (refused) return refused;
    data.syncRevision = (Number(data.syncRevision) || 0) + 1;
    data.updatedAt = now;
    await writeWorkspace(store, open.key, data);
    return respond(data);
  });

  if (path === '/api/client/upload') {
    if (!(await underDailyLimit(store, open, 'upload'))) return json(429, { ok: false, error: TOO_MANY });
    const r = await startUpload(store, env, open.key, open.clientId, body);
    return json(r.ok ? 200 : 400, r);
  }

  if (path === '/api/client/send') {
    const kind = body.kind;
    if (!['request', 'comment', 'reply'].includes(kind)) return json(400, { ok: false, error: 'Invalid request.' });
    const text = cleanNote(body.text);
    const rawLink = cleanLine(body.link, 500);
    const link = httpUrl(rawLink && !/^[a-z]+:/i.test(rawLink) ? 'https://' + rawLink : rawLink);
    if (rawLink && !link) return json(400, { ok: false, error: 'That link does not look right. It should start with https://' });
    const files = kind === 'request' ? await ownFiles(store, open.key, open.clientId, body.files) : [];
    if (!text && !(kind === 'request' && (files.length || link))) return json(400, { ok: false, error: 'Write something first, then send it.' });
    if (!(await underDailyLimit(store, open, 'send'))) return json(429, { ok: false, error: TOO_MANY });
    return change(async (data, now) => {
      const mine = (name) => list(data[name]).filter((x) => x.clientId === open.clientId);
      const post = kind === 'comment' ? mine('approvals').find((a) => a.id === body.approvalId && a.state !== 'withdrawn') : null;
      const parent = kind === 'reply' ? mine('clientMessages').find((m) => m.id === body.parentId && m.kind === 'request') : null;
      if ((kind === 'comment' && !post) || (kind === 'reply' && !parent)) {
        return json(409, { ok: false, code: 'MOVED_ON', error: 'Your agency has updated this since you opened the page. Here is the latest.' });
      }
      if (!Array.isArray(data.clientMessages)) data.clientMessages = [];
      data.clientMessages.push({
        id: 'cm-' + randomToken().slice(0, 20), clientId: open.clientId, kind, from: 'client', by: cleanLine(body.by, MAX_NAME),
        text, link, files, wantedBy: kind === 'request' && /^\d{4}-\d{2}-\d{2}$/.test(str(body.wantedBy)) ? body.wantedBy : '',
        draftId: post ? str(post.draftId) : '', parentId: parent ? parent.id : '',
        handledAt: '', createdAt: now, updatedAt: now
      });
      return null;
    });
  }

  if (path === '/api/client/answer') {
    const state = body.state;
    const note = cleanNote(body.note);
    if (state !== 'approved' && state !== 'changes') return json(400, { ok: false, error: 'Choose approve or ask for changes.' });
    if (state === 'changes' && !note) return json(400, { ok: false, error: 'Say what you would like changed.' });
    return change(async (data, now) => {
      const approval = list(data.approvals).find((a) => a.id === body.approvalId && a.clientId === open.clientId);
      const answeredBefore = approval && (approval.state === 'approved' || approval.state === 'changes');
      const canAnswer = approval && !approval.handledAt &&
        isOpen(answeredBefore ? { ...approval, state: 'waiting' } : approval, list(data.drafts));
      if (!canAnswer) return json(409, { ok: false, code: 'MOVED_ON', error: 'Your agency has updated this post since you opened the page. Here is the latest.' });
      approval.state = state;
      approval.note = state === 'changes' ? note : '';
      approval.answeredBy = cleanLine(body.by, MAX_NAME);
      approval.answeredAt = now;
      approval.updatedAt = now;
      return null;
    });
  }

  return json(404, { ok: false, error: 'Unknown API route.' });
}
