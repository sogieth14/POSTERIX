/**
 * The Posterix connector for AI apps: an MCP server at /api/mcp that Claude and
 * ChatGPT can use to read a workspace's clients and leads, add leads and write
 * message drafts. Signing in and choosing the workspace is in lib/oauth.js.
 * No dependencies.
 *
 * What it can never do: send, approve or delete. A DM draft waits in the daily
 * list under Outreach, where a person sends it by hand. An email draft, or a
 * draft for someone already contacted, waits in the Outbox as a draft.
 *
 * Speaks MCP 2026-07-28 (stateless) and the older versions that start with an
 * "initialize" call. Every answer is a single JSON body; there are no sessions.
 */
import { askToSignIn, tokenOwner } from './oauth.js';
import { publicBase, randomHex } from './auth.js';

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const META = 'io.modelcontextprotocol/';
// Icons must be full addresses on this same site. Claude's connector list ignores them (Dec 2026) and
// looks up the icon of the last two parts of the address instead, see AI-APPS-SETUP.md.
const serverInfo = (base) => ({
  name: 'posterix', title: 'Posterix', version: '1.0.0', websiteUrl: base,
  icons: [
    { src: base + '/icon-192.png', mimeType: 'image/png', sizes: ['192x192'] },
    { src: base + '/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] },
    { src: base + '/icon.svg', mimeType: 'image/svg+xml', sizes: ['any'] }
  ]
});
const INSTRUCTIONS = 'Posterix is a workspace for social media management and outreach. Use add_leads to save people to contact, with a ready message for each in dm_draft when there is one. ' +
  'Send up to 50 people per call and repeat for longer lists. Nothing here sends a message: drafts wait in Posterix for the person to check and send by hand, so never say a message was sent.';

const MAX_BODY = 1024 * 1024;
const MAX_BATCH = 50;
const DEFAULT_LIST = 'From my AI';
const STAGES = ['new', 'warm', 'replied', 'won', 'lost'];
const CHANNELS = ['X DM', 'X Reply', 'LinkedIn DM', 'Instagram DM', 'TikTok DM', 'Email', 'Other'];
const LIMITS = { name: 120, handle: 300, platform: 40, email: 254, company: 160, role: 160, website: 300, signal: 600, detail: 600, notes: 4000 };
const MAX_MESSAGE = 5000;

const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const text = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const time = (v) => { const t = Date.parse(v || ''); return Number.isNaN(t) ? 0 : t; };
const newId = (prefix) => prefix + '_' + randomHex(8);

/** A mistake the AI app can read and correct. */
class ToolError extends Error {}

// ---------- people and drafts ----------

function platformKey(value) {
  const p = String(value || '').toLowerCase();
  if (p === 'x' || p.startsWith('x ') || p.includes('twitter')) return 'x';
  return ['instagram', 'linkedin', 'tiktok', 'email', 'facebook', 'threads', 'bluesky'].find((name) => p.includes(name)) || p.trim();
}

function handleKey(value) {
  let h = String(value || '').trim().toLowerCase();
  if (/^https?:\/\//.test(h)) h = h.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop();
  return h.replace(/^@/, '');
}

/** The lead already saved for this person: same email, or same handle on the same platform. */
export function findLead(leads, who) {
  const email = String(who.email || '').trim().toLowerCase();
  const handle = handleKey(who.handle);
  const platform = platformKey(who.platform);
  return leads.find((l) => {
    if (email && String(l.email || '').trim().toLowerCase() === email) return true;
    if (!handle || handleKey(l.handle) !== handle) return false;
    const other = platformKey(l.platform);
    return !platform || !other || platform === other;
  }) || null;
}

function channelFor(lead) {
  const p = platformKey(lead.platform);
  return { x: 'X DM', linkedin: 'LinkedIn DM', instagram: 'Instagram DM', tiktok: 'TikTok DM', email: 'Email' }[p] ||
    (!p && !lead.handle && lead.email ? 'Email' : 'Other');
}

// Edits must win over the copy on a device whose clock runs ahead.
function touch(item, now) {
  item.updatedAt = new Date(Math.max(time(now), time(item.updatedAt) + 1)).toISOString();
}

function listNamed(data, name, now) {
  const wanted = text(name, 80) || DEFAULT_LIST;
  let found = data.leadLists.find((l) => String(l.name || '').trim().toLowerCase() === wanted.toLowerCase());
  if (!found) {
    // The app fills in the opener and other defaults when it loads the list.
    found = { id: newId('list'), name: wanted, signal: '', avatar: '', offer: '', dailyTarget: 20, createdAt: now, updatedAt: now };
    data.leadLists.push(found);
  }
  return found;
}

/** Saves a ready message for a lead. Returns where it waits: 'daily_list' or 'outbox'. */
function saveDraft(data, lead, draft, now) {
  const message = text(draft.message, MAX_MESSAGE);
  if (!message) throw new ToolError('The message is empty.');
  const channel = CHANNELS.includes(draft.channel) ? draft.channel : channelFor(lead);
  const theirs = data.outbox.filter((m) => m.leadId === lead.id);
  if (channel !== 'Email' && !theirs.length && lead.stage === 'new' && !lead.skippedAt) {
    lead.dmDraft = message;
    if (!lead.listId || !data.leadLists.some((l) => l.id === lead.listId)) lead.listId = listNamed(data, '', now).id;
    touch(lead, now);
    return 'daily_list';
  }
  const recipient = channel === 'Email' ? lead.email : lead.handle || lead.name;
  if (!recipient) throw new ToolError(channel === 'Email' ? 'This lead has no email address. Add one with update_lead first.' : 'This lead has no handle.');
  const waiting = theirs.find((m) => m.status === 'draft' && m.channel === channel);
  if (waiting) {
    waiting.message = message;
    if (text(draft.subject, 300)) waiting.subject = text(draft.subject, 300);
    touch(waiting, now);
    return 'outbox';
  }
  data.outbox.unshift({
    id: newId('msg'), accountId: '', channel, recipient, message, status: 'draft', createdAt: now, updatedAt: now,
    approvedAt: '', sentAt: '', sendRequestedAt: '', sendError: '', subject: channel === 'Email' ? text(draft.subject, 300) : '', leadId: lead.id,
    followUpDays: 0, followUpOf: '', followUpStep: 0, followUpClosedAt: '', repliedAt: ''
  });
  return 'outbox';
}

function leadView(lead, data) {
  const out = { id: lead.id };
  ['name', 'handle', 'platform', 'stage', 'email', 'company', 'role', 'website', 'signal', 'detail', 'notes'].forEach((k) => { if (lead[k]) out[k] = lead[k]; });
  const inList = data.leadLists.find((l) => l.id === lead.listId);
  if (inList) out.list = inList.name;
  if (lead.dmDraft) out.dm_draft = lead.dmDraft;
  const messages = data.outbox.filter((m) => m.leadId === lead.id);
  if (messages.length) out.messages = messages.slice(0, 5).map((m) => ({ channel: m.channel, status: m.status, message: text(m.message, 500) }));
  return out;
}

// ---------- tools ----------

const str = (description, max) => ({ type: 'string', description, ...(max ? { maxLength: max } : {}) });
const LEAD_FIELDS = {
  name: str('Their name.', LIMITS.name),
  handle: str('Their username, such as @danaglow, or a link to their profile.', LIMITS.handle),
  platform: str('Where to reach them: X, Instagram, LinkedIn, TikTok, Email or another network.', LIMITS.platform),
  email: str('Email address.', LIMITS.email),
  company: str('Company or brand.', LIMITS.company),
  role: str('Job title or role.', LIMITS.role),
  website: str('Website.', LIMITS.website),
  signal: str('Why now: the reason this is a good moment to write to them.', LIMITS.signal),
  detail: str('One personal detail worth mentioning.', LIMITS.detail),
  notes: str('Private notes.', LIMITS.notes)
};

const reads = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const TOOLS = [
  {
    name: 'list_clients',
    title: 'List clients',
    description: 'Use this to see the clients in this Posterix workspace, with their goal and tone.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: reads,
    run: (data) => ({
      clients: list(data.clients).map((c) => ({ id: c.id, name: c.name, type: c.clientType || '', platform: c.platform || '', goal: text(c.goal, 500), tone: text(c.tone, 300) }))
    })
  },
  {
    name: 'list_leads',
    title: 'List leads',
    description: 'Use this to find people already saved in Posterix, with their stage, list, waiting drafts and recent messages. Also returns the names of the lists.',
    inputSchema: {
      type: 'object',
      properties: {
        search: str('Only people whose name, handle, email or company contains this.', 120),
        stage: { type: 'string', enum: STAGES, description: 'Only people at this stage.' },
        list: str('Only people in the list with this name.', 80),
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'How many to return. Default 50.' },
        offset: { type: 'integer', minimum: 0, description: 'How many to skip, to see the next page.' }
      },
      additionalProperties: false
    },
    annotations: reads,
    run: (data, args) => {
      const search = text(args.search, 120).toLowerCase();
      const listName = text(args.list, 80).toLowerCase();
      const names = new Map(data.leadLists.map((l) => [l.id, String(l.name || '')]));
      const found = data.leads.filter((l) => (!args.stage || l.stage === args.stage) &&
        (!listName || (names.get(l.listId) || '').trim().toLowerCase() === listName) &&
        (!search || [l.name, l.handle, l.email, l.company].some((v) => String(v || '').toLowerCase().includes(search))));
      const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
      const limit = Math.min(100, Math.max(1, Math.floor(Number(args.limit) || 50)));
      return { total: found.length, leads: found.slice(offset, offset + limit).map((l) => leadView(l, data)), lists: Array.from(names.values()) };
    }
  },
  {
    name: 'add_leads',
    title: 'Add leads',
    description: 'Use this to save people to contact, up to ' + MAX_BATCH + ' per call, each with an optional ready message in dm_draft. ' +
      'Someone already saved is not added twice: only their empty fields are filled in. Drafts are never sent; the person sends them by hand from Posterix.',
    inputSchema: {
      type: 'object',
      properties: {
        list: str('Name of the outreach list to put them in. Made if it does not exist. Default "' + DEFAULT_LIST + '".', 80),
        leads: {
          type: 'array', minItems: 1, maxItems: MAX_BATCH,
          items: {
            type: 'object',
            properties: {
              ...LEAD_FIELDS,
              dm_draft: str('The exact message to send them, ready to copy. For an email lead this is the email body.', MAX_MESSAGE),
              subject: str('Subject line, for an email.', 300),
              already_contacted: { type: 'boolean', description: 'True when they have already been messaged, so they are not put in the daily list again.' }
            },
            additionalProperties: false
          }
        }
      },
      required: ['leads'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    writes: true,
    run: (data, args, now) => {
      const rows = list(args.leads);
      if (!rows.length) throw new ToolError('Send at least one lead.');
      if (rows.length > MAX_BATCH) throw new ToolError('Send at most ' + MAX_BATCH + ' leads per call, then call again with the rest.');
      if (!rows.some((r) => text(r.name, 1) || text(r.handle, 1) || text(r.email, 1))) throw new ToolError('Each lead needs a name, handle or email.');
      const target = listNamed(data, args.list, now);
      const results = rows.map((row, i) => {
        const fields = {};
        Object.keys(LIMITS).forEach((k) => { fields[k] = text(row[k], LIMITS[k]); });
        const label = fields.name || fields.handle || fields.email;
        if (!label) return { row: i + 1, result: 'skipped', reason: 'It needs a name, handle or email.' };
        let lead = findLead(data.leads, fields);
        const isNew = !lead;
        let changed = false;
        if (isNew) {
          // One millisecond apart, so the daily list keeps the order they came in.
          const at = new Date(time(now) + i).toISOString();
          lead = { id: newId('lead'), ...fields, name: label, stage: row.already_contacted === true ? 'warm' : 'new', listId: target.id, dmDraft: '', skippedAt: '', createdAt: at, updatedAt: at };
          data.leads.push(lead);
        } else {
          Object.keys(fields).forEach((k) => { if (fields[k] && !lead[k]) { lead[k] = fields[k]; changed = true; } });
          if (!lead.listId) { lead.listId = target.id; changed = true; }
          if (row.already_contacted === true && lead.stage === 'new') { lead.stage = 'warm'; changed = true; }
          if (changed) touch(lead, now);
        }
        const out = { row: i + 1, id: lead.id, name: lead.name, result: isNew ? 'added' : changed ? 'updated' : 'already_saved' };
        if (text(row.dm_draft, MAX_MESSAGE)) {
          const drafted = lead.dmDraft || data.outbox.some((m) => m.leadId === lead.id && m.status === 'draft');
          if (row.already_contacted === true) out.draft = 'not saved, because they were already contacted';
          else if (drafted) out.draft = 'kept the draft that was already there; use save_dm_draft to replace it';
          else {
            try { out.draft = 'waiting in ' + saveDraft(data, lead, { message: row.dm_draft, subject: row.subject }, now); } catch (e) { out.draft = 'not saved: ' + e.message; }
          }
        }
        return out;
      });
      const count = (r) => results.filter((x) => x.result === r).length;
      return { list: target.name, added: count('added'), updated: count('updated'), already_saved: count('already_saved'), skipped: count('skipped'), results };
    }
  },
  {
    name: 'update_lead',
    title: 'Update a lead',
    description: 'Use this to change one saved person: move them to another stage, correct their details or add a note. Get lead_id from list_leads or add_leads.',
    inputSchema: {
      type: 'object',
      properties: {
        lead_id: str('The id of the lead.', 100),
        stage: { type: 'string', enum: STAGES, description: 'new, warm (contacted), replied, won or lost.' },
        list: str('Move them to the list with this name. Made if it does not exist.', 80),
        ...LEAD_FIELDS,
        notes: str('A note to add under the notes already there.', LIMITS.notes)
      },
      required: ['lead_id'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    writes: true,
    run: (data, args, now) => {
      const lead = leadById(data, args.lead_id);
      if (args.stage !== undefined && !STAGES.includes(args.stage)) throw new ToolError('Stage must be one of: ' + STAGES.join(', ') + '.');
      if (args.stage) lead.stage = args.stage;
      Object.keys(LIMITS).forEach((k) => {
        const value = text(args[k], LIMITS[k]);
        if (!value) return;
        lead[k] = k === 'notes' && lead.notes ? (lead.notes + '\n' + value).slice(-LIMITS.notes) : value;
      });
      if (text(args.list, 80)) lead.listId = listNamed(data, args.list, now).id;
      touch(lead, now);
      return { lead: leadView(lead, data) };
    }
  },
  {
    name: 'save_dm_draft',
    title: 'Save a message draft',
    description: 'Use this to write or replace the ready message for one saved person. It is not sent: it waits in Posterix for the person to check and send by hand.',
    inputSchema: {
      type: 'object',
      properties: {
        lead_id: str('The id of the lead, from list_leads or add_leads.', 100),
        message: str('The exact message, ready to copy.', MAX_MESSAGE),
        subject: str('Subject line, for an email.', 300),
        channel: { type: 'string', enum: CHANNELS, description: 'Leave out to use the platform saved on the lead.' }
      },
      required: ['lead_id', 'message'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    writes: true,
    run: (data, args, now) => {
      const lead = leadById(data, args.lead_id);
      const where = saveDraft(data, lead, args, now);
      return {
        saved: true, sent: false, waiting_in: where,
        next: where === 'daily_list' ? 'It shows in Outreach, in today\'s list, for the person to copy and send.' : 'It shows in the Outbox as a draft for the person to approve.'
      };
    }
  }
];

function leadById(data, id) {
  const lead = data.leads.find((l) => l.id === id);
  if (!lead) throw new ToolError('No lead has that id. Use list_leads to find it.');
  return lead;
}

async function callTool(tool, args, workspace, store, tools) {
  const { readWorkspace, writeWorkspace } = tools;
  const load = async () => {
    const data = (await readWorkspace(store, workspace)) || {};
    ['leads', 'leadLists', 'outbox'].forEach((k) => { data[k] = list(data[k]); });
    return data;
  };
  if (!tool.writes) return tool.run(await load(), args);
  const work = async () => {
    const data = await load();
    const now = new Date().toISOString();
    const out = tool.run(data, args, now);
    data.syncRevision = (Number(data.syncRevision) || 0) + 1;
    data.updatedAt = now;
    await writeWorkspace(store, workspace, data);
    return out;
  };
  // The same lock the app's own sync takes, so neither overwrites the other.
  return typeof store.withLock === 'function' ? store.withLock('workspace:' + workspace, work) : work();
}

// ---------- protocol ----------

function decodeHeader(value) {
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(value || '');
  if (!m) return value;
  try { return new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))); } catch (e) { return null; }
}

export async function handleMcp(request, store, env, tools) {
  const { json } = tools;
  if (request.method !== 'POST') {
    const res = json(405, { error: 'This address is for AI apps. Add it as a connector in Claude or ChatGPT.' });
    res.headers.set('Allow', 'POST');
    return res;
  }
  const owner = await tokenOwner(request, store, env);
  if (!owner) return askToSignIn(request, env, json, /^Bearer /i.test(request.headers.get('authorization') || ''));

  const fail = (status, id, code, message, data) => json(status, { jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message, ...(data ? { data } : {}) } });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return fail(413, null, -32600, 'That is too much at once. Send fewer leads per call.');
  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return fail(400, null, -32700, 'Invalid JSON.'); }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(400, null, -32600, 'Expected one JSON-RPC request.');
  if (msg.id === undefined) return new Response(null, { status: 202 });

  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
  const meta = params._meta && typeof params._meta === 'object' ? params._meta : {};
  const header = request.headers.get('mcp-protocol-version') || '';
  const asked = meta[META + 'protocolVersion'];
  const supported = [MODERN].concat(LEGACY);
  // Older apps never put the version in _meta. They may send any version when they initialize.
  const modern = asked !== undefined || header === MODERN;
  const wanted = asked === undefined ? header : asked;
  if (msg.method !== 'initialize' && wanted && !supported.includes(wanted)) return fail(400, msg.id, -32022, 'Unsupported protocol version', { supported, requested: wanted });
  if (modern && msg.method !== 'initialize') {
    if (asked === undefined || !meta[META + 'clientCapabilities']) return fail(400, msg.id, -32602, 'Missing ' + META + (asked === undefined ? 'protocolVersion' : 'clientCapabilities') + ' in _meta.');
    if (header !== asked) return fail(400, msg.id, -32020, 'Header mismatch: MCP-Protocol-Version');
    if (asked === MODERN) {
      if (request.headers.get('mcp-method') !== msg.method) return fail(400, msg.id, -32020, 'Header mismatch: Mcp-Method');
      if (msg.method === 'tools/call' && decodeHeader(request.headers.get('mcp-name')) !== params.name) return fail(400, msg.id, -32020, 'Header mismatch: Mcp-Name');
    }
  }
  const info = serverInfo(publicBase(env, request));
  const reply = (result, cache) => json(200, {
    jsonrpc: '2.0', id: msg.id,
    result: modern ? { resultType: 'complete', ...result, ...(cache ? { ttlMs: 300000, cacheScope: 'private' } : {}), _meta: { [META + 'serverInfo']: info } } : result
  });

  if (msg.method === 'initialize') {
    const version = LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0];
    return json(200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: info, instructions: INSTRUCTIONS } });
  }
  if (msg.method === 'server/discover') return reply({ supportedVersions: supported, capabilities: { tools: {} }, instructions: INSTRUCTIONS }, true);
  if (msg.method === 'ping' && !modern) return reply({});
  if (msg.method === 'tools/list') {
    return reply({ tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })) }, true);
  }
  if (msg.method === 'tools/call') {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return fail(200, msg.id, -32602, 'Unknown tool: ' + text(params.name, 80));
    const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
    try {
      const out = await callTool(tool, args, owner.workspace, store, tools);
      return reply({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out, isError: false });
    } catch (err) {
      const known = err instanceof ToolError || /too large/.test((err && err.message) || '');
      return reply({ content: [{ type: 'text', text: known ? err.message : 'Posterix could not save that. Try again in a moment.' }], isError: true });
    }
  }
  return fail(modern ? 404 : 200, msg.id, -32601, 'Method not found: ' + text(msg.method, 80));
}
