// Run: node tests/mcp.test.mjs
// Checks connecting an AI app (OAuth) and the tools it can use (MCP).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { handleApi } from '../lib/api.js';
import { redirectApp } from '../lib/oauth.js';

const mem = new Map();
const store = {
  get: async (k) => (mem.has(k) ? mem.get(k) : null),
  put: async (k, v) => { if (v === '') mem.delete(k); else mem.set(k, v); }
};
const BASE = 'http://localhost:8080';
const ENV = { POSTERIX_EMAIL_LINK_DEV: '1' };
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const CHATGPT = 'https://chatgpt.com/connector_platform_oauth_redirect';

async function call(path, { method, body, form, cookie, headers = {}, env } = {}) {
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  let payload;
  if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
  else if (body !== undefined) { h['content-type'] = 'application/json'; payload = typeof body === 'string' ? body : JSON.stringify(body); }
  const res = await handleApi(new Request(BASE + path, { method: method || (payload === undefined ? 'GET' : 'POST'), headers: h, body: payload, redirect: 'manual' }), store, env || ENV);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: res.status, headers: res.headers, text, json };
}

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS ' + name); } catch (e) { failed += 1; console.log('FAIL ' + name + '\n  ' + (e.stack || e)); }
}

async function signIn(email) {
  const start = await call('/api/auth/email', { body: { email }, headers: { origin: BASE } });
  const token = new URL(start.json.devLink).searchParams.get('token');
  const done = await call('/api/auth/verify', { form: { token }, headers: { origin: BASE } });
  return done.headers.get('set-cookie').split(';')[0];
}

const verifier = 'v'.repeat(50);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const register = async (uri) => (await call('/api/oauth-register', { body: { client_name: 'Test', redirect_uris: [uri] } })).json.client_id;
const authorizeUrl = (clientId, over) => '/api/oauth-authorize?' + new URLSearchParams({
  client_id: clientId, redirect_uri: CLAUDE, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'st&1', resource: BASE + '/api/mcp', ...over
});
async function begin(clientId, over) {
  const r = await call(authorizeUrl(clientId, over));
  assert.equal(r.status, 302, r.text);
  return new URL(r.headers.get('location')).searchParams.get('request');
}
async function connect(cookie, workspace, uri = CLAUDE) {
  const clientId = await register(uri);
  const request = await begin(clientId, { redirect_uri: uri });
  const yes = await call('/api/oauth-authorize', { form: { request, workspace, answer: 'yes' }, cookie, headers: { origin: BASE } });
  assert.equal(yes.status, 303, yes.text);
  const back = new URL(yes.headers.get('location'));
  const code = back.searchParams.get('code');
  const t = await call('/api/oauth-token', { form: { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: uri, code_verifier: verifier, resource: BASE + '/api/mcp' } });
  return { clientId, back, code, tokens: t.json, status: t.status };
}
const rpc = (token, method, params, headers) => call('/api/mcp', { body: { jsonrpc: '2.0', id: 1, method, params }, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers } });
async function tool(token, name, args) {
  const r = await rpc(token, 'tools/call', { name, arguments: args });
  assert.equal(r.status, 200, r.text);
  const { result } = r.json;
  return result.isError ? { error: result.content[0].text } : result.structuredContent;
}
const workspaceData = (key) => JSON.parse(mem.get('workspace:' + key));

const owner = await signIn('owner@agency.test');
const other = await signIn('other@agency.test');
const make = async (cookie, name, kind) => (await call('/api/workspaces/create', { body: { name, kind }, cookie, headers: { origin: BASE } })).json.workspace.key;
const ws = await make(owner, 'Studio', 'team');
const ws2 = await make(owner, 'Private', 'solo');
const theirs = await make(other, 'Not yours', 'solo');

await test('without a token the app is told where to sign in', async () => {
  const r = await rpc('', 'tools/list');
  assert.equal(r.status, 401);
  const where = /resource_metadata="([^"]+)"/.exec(r.headers.get('www-authenticate'))[1];
  const resource = await call(where.replace(BASE, ''));
  assert.equal(resource.json.resource, BASE + '/api/mcp');
  for (const path of ['/.well-known/oauth-authorization-server', '/api/oauth-server']) {
    const server = await call(path);
    assert.equal(server.json.issuer, resource.json.authorization_servers[0]);
    assert.deepEqual(server.json.code_challenge_methods_supported, ['S256']);
  }
  assert.equal((await call('/.well-known/oauth-protected-resource/api/mcp')).json.resource, BASE + '/api/mcp');
  assert.equal((await rpc('pxa_' + 'a'.repeat(64), 'tools/list')).status, 401);
  assert.equal((await call('/api/mcp')).status, 405);
});

await test('codes only ever go to Claude, ChatGPT or the person\'s own computer', async () => {
  assert.equal(redirectApp(CLAUDE), 'Claude');
  assert.equal(redirectApp(CHATGPT), 'ChatGPT');
  assert.equal(redirectApp('https://chatgpt.com/connector/oauth/abc_123'), 'ChatGPT');
  assert.equal(redirectApp('http://localhost:3118/callback'), 'An app on your computer');
  for (const bad of ['https://evil.example/api/mcp/auth_callback', 'https://claude.ai.evil.example/api/mcp/auth_callback', 'https://claude.ai@evil.example/api/mcp/auth_callback',
    'http://claude.ai/api/mcp/auth_callback', 'https://claude.ai/other', 'https://claude.ai:8443/api/mcp/auth_callback', 'https://chatgpt.com/connector/oauth/a/../../x', 'javascript:alert(1)', 'http://localhost.evil.example/', 'https://user:pw@claude.ai/api/mcp/auth_callback', '']) assert.equal(redirectApp(bad), '', bad);
  assert.equal((await call('/api/oauth-register', { body: { redirect_uris: ['https://evil.example/cb'] } })).status, 400);
  // A made-up client_id can't smuggle in another address either.
  const forged = 'px1.' + Buffer.from(JSON.stringify(['https://evil.example/cb'])).toString('base64url');
  assert.equal((await call(authorizeUrl(forged, { redirect_uri: 'https://evil.example/cb' }))).status, 400);
  const id = await register(CLAUDE);
  assert.equal((await call(authorizeUrl(id, { redirect_uri: CHATGPT }))).status, 400, 'must be the registered address');
  const local = await register('http://localhost/callback');
  await begin(local, { redirect_uri: 'http://localhost:4567/callback' });
  assert.equal((await call(authorizeUrl(local, { redirect_uri: 'http://localhost:4567/other' }))).status, 400);
});

await test('PKCE and the right resource are required', async () => {
  const id = await register(CLAUDE);
  for (const [over, error] of [[{ code_challenge_method: 'plain' }, 'invalid_request'], [{ code_challenge: '' }, 'invalid_request'], [{ resource: 'https://elsewhere.example/mcp' }, 'invalid_target'], [{ response_type: 'token' }, 'unsupported_response_type']]) {
    const back = new URL((await call(authorizeUrl(id, over))).headers.get('location'));
    assert.equal(back.origin + back.pathname, CLAUDE);
    assert.equal(back.searchParams.get('error'), error);
    assert.equal(back.searchParams.get('state'), 'st&1');
    assert.equal(back.searchParams.get('iss'), BASE);
  }
});

await test('the page asks to sign in, then shows only your own workspaces', async () => {
  const request = await begin(await register(CLAUDE));
  const out = await call('/api/oauth-authorize?request=' + request);
  assert.match(out.text, /Sign in to connect/);
  assert.ok(!out.text.includes('Studio'));
  const page = await call('/api/oauth-authorize?request=' + request, { cookie: owner });
  assert.match(page.text, /Connect Claude/);
  assert.match(page.text, /Studio/);
  assert.ok(!page.text.includes('Not yours'));
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  // Signing in by email comes back to this same page.
  const mail = await call('/api/auth/email', { body: { email: 'owner@agency.test', return: '/api/oauth-authorize?request=' + request }, headers: { origin: BASE } });
  const token = new URL(mail.json.devLink).searchParams.get('token');
  const back = (await call('/api/auth/verify', { form: { token }, headers: { origin: BASE } })).headers.get('location');
  assert.ok(back.startsWith(BASE + '/api/oauth-authorize?request=' + request), back);
});

await test('other sites, strangers and Cancel give no access', async () => {
  const id = await register(CLAUDE);
  const send = async (form, cookie, origin = BASE) => call('/api/oauth-authorize', { form: { request: await begin(id), answer: 'yes', workspace: ws, ...form }, cookie, headers: { origin } });
  assert.equal((await send({}, owner, 'https://evil.example')).status, 400);
  assert.equal((await send({}, undefined)).status, 400);
  assert.equal((await send({ workspace: theirs }, owner)).status, 400);
  assert.equal((await send({ workspace: '../x' }, owner)).status, 400);
  const no = new URL((await send({ answer: 'no' }, owner)).headers.get('location'));
  assert.equal(no.searchParams.get('error'), 'access_denied');
  assert.equal(no.searchParams.get('code'), null);
});

let claude;
await test('connecting gives tokens, and a code works once', async () => {
  claude = await connect(owner, ws);
  assert.equal(claude.status, 200);
  assert.equal(claude.back.searchParams.get('state'), 'st&1');
  assert.equal(claude.back.searchParams.get('iss'), BASE);
  assert.match(claude.tokens.access_token, /^pxa_/);
  const again = await call('/api/oauth-token', { form: { grant_type: 'authorization_code', code: claude.code, client_id: claude.clientId, redirect_uri: CLAUDE, code_verifier: verifier } });
  assert.equal(again.json.error, 'invalid_grant');
  assert.ok(![...mem].some(([k, v]) => (k + v).includes(claude.tokens.access_token) || (k + v).includes(claude.tokens.refresh_token)), 'tokens are never stored as they are');
});

await test('a wrong code verifier is refused', async () => {
  const clientId = await register(CLAUDE);
  const yes = await call('/api/oauth-authorize', { form: { request: await begin(clientId), workspace: ws, answer: 'yes' }, cookie: owner, headers: { origin: BASE } });
  const code = new URL(yes.headers.get('location')).searchParams.get('code');
  const t = await call('/api/oauth-token', { form: { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: CLAUDE, code_verifier: 'x'.repeat(50) } });
  assert.equal(t.status, 400);
  assert.equal(t.json.error, 'invalid_grant');
});

await test('older apps: initialize, list tools, call one', async () => {
  const t = claude.tokens.access_token;
  const init = await rpc(t, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  assert.equal(init.json.result.protocolVersion, '2025-11-25');
  const { icons } = init.json.result.serverInfo;
  assert.ok(icons.length && icons.every((i) => i.src.startsWith(BASE + '/') && existsSync(new URL('..' + new URL(i.src).pathname, import.meta.url))));
  assert.equal((await rpc(t, 'initialize', { protocolVersion: '2099-01-01' })).json.result.protocolVersion, '2025-11-25');
  assert.equal((await call('/api/mcp', { body: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers: { authorization: 'Bearer ' + t } })).status, 202);
  const tools = (await rpc(t, 'tools/list', {}, { 'mcp-protocol-version': '2025-11-25' })).json.result.tools;
  assert.deepEqual(tools.map((x) => x.name), ['list_clients', 'list_leads', 'add_leads', 'update_lead', 'save_dm_draft']);
  assert.ok(tools.every((x) => typeof x.annotations.readOnlyHint === 'boolean' && !x.run));
  assert.equal((await rpc(t, 'nope')).json.error.code, -32601);
  assert.equal((await rpc(t, 'tools/call', { name: 'send_dm' })).json.error.code, -32602);
  assert.equal((await call('/api/mcp', { body: '{', headers: { authorization: 'Bearer ' + t } })).json.error.code, -32700);
});

await test('newer apps: no handshake, checked headers', async () => {
  const t = claude.tokens.access_token;
  const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
  const h = (method, name) => ({ 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}) });
  const d = await rpc(t, 'server/discover', { _meta }, h('server/discover'));
  assert.equal(d.json.result.resultType, 'complete');
  assert.ok(d.json.result.supportedVersions.includes('2026-07-28') && d.json.result.ttlMs > 0);
  assert.ok(d.json.result._meta['io.modelcontextprotocol/serverInfo'].icons.length);
  const ok = await rpc(t, 'tools/call', { name: 'list_clients', arguments: {}, _meta }, h('tools/call', 'list_clients'));
  assert.equal(ok.json.result.resultType, 'complete');
  const bad = await rpc(t, 'tools/call', { name: 'list_clients', _meta }, h('tools/call', 'list_leads'));
  assert.equal(bad.status, 400); assert.equal(bad.json.error.code, -32020);
  const old = await rpc(t, 'tools/list', { _meta: { ..._meta, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } }, { 'mcp-protocol-version': '1900-01-01' });
  assert.equal(old.status, 400); assert.equal(old.json.error.code, -32022);
  assert.equal((await rpc(t, 'nope', { _meta }, h('nope'))).status, 404);
  assert.equal((await rpc(t, 'tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }, h('tools/list'))).json.error.code, -32602);
});

await test('add_leads saves people with their DM ready for the daily list', async () => {
  const t = claude.tokens.access_token;
  const out = await tool(t, 'add_leads', { list: 'Coaches', leads: [
    { name: 'Dana Okafor', handle: '@DanaGlow', platform: 'Instagram', dm_draft: 'Hey Dana!', signal: 'Opened a second studio' },
    { name: 'Ife', email: 'ife@example.com', platform: 'Email', dm_draft: 'Hello Ife', subject: 'Quick idea' },
    { name: 'Sam', handle: 'sam', platform: 'X', already_contacted: true, dm_draft: 'old one' },
    { company: 'No name' }
  ] });
  assert.equal(out.added, 3); assert.equal(out.skipped, 1);
  const d = workspaceData(ws);
  const coaches = d.leadLists.find((l) => l.name === 'Coaches');
  const dana = d.leads.find((l) => l.name === 'Dana Okafor');
  assert.equal(dana.dmDraft, 'Hey Dana!');
  assert.equal(dana.listId, coaches.id);
  assert.equal(dana.stage, 'new');
  assert.ok(!d.outbox.some((m) => m.leadId === dana.id), 'an outbox message would hide them from the daily list');
  const mail = d.outbox.find((m) => m.recipient === 'ife@example.com');
  assert.deepEqual([mail.status, mail.subject, mail.channel], ['draft', 'Quick idea', 'Email']);
  const sam = d.leads.find((l) => l.name === 'Sam');
  assert.equal(sam.stage, 'warm'); assert.equal(sam.dmDraft, '');
});

await test('sending the same people again adds nobody and keeps edited drafts', async () => {
  const t = claude.tokens.access_token;
  const d = workspaceData(ws);
  const dana = d.leads.find((l) => l.name === 'Dana Okafor');
  dana.dmDraft = 'Edited by hand'; dana.updatedAt = '2099-01-01T00:00:00.000Z';
  mem.set('workspace:' + ws, JSON.stringify(d));
  const out = await tool(t, 'add_leads', { list: 'coaches', leads: [
    { name: 'D', handle: 'https://www.instagram.com/danaglow/?hl=en', platform: 'instagram', company: 'Glow', dm_draft: 'New text' },
    { name: 'Ife', email: 'IFE@example.com', dm_draft: 'Again' }
  ] });
  assert.equal(out.added, 0);
  const after = workspaceData(ws);
  const now = after.leads.find((l) => l.id === dana.id);
  assert.equal(after.leads.length, 3); assert.equal(after.leadLists.length, 1);
  assert.equal(now.dmDraft, 'Edited by hand'); assert.equal(now.name, 'Dana Okafor'); assert.equal(now.company, 'Glow');
  assert.ok(now.updatedAt > '2099-01-01T00:00:00.000Z', 'wins over a device whose clock is ahead');
  assert.equal(after.outbox.length, 1);
});

await test('update_lead and save_dm_draft', async () => {
  const t = claude.tokens.access_token;
  const find = async (search) => (await tool(t, 'list_leads', { search })).leads[0];
  const dana = await find('dana');
  const saved = await tool(t, 'save_dm_draft', { lead_id: dana.id, message: 'Replaced' });
  assert.deepEqual([saved.sent, saved.waiting_in], [false, 'daily_list']);
  assert.equal((await find('dana')).dm_draft, 'Replaced');
  await tool(t, 'update_lead', { lead_id: dana.id, notes: 'one' });
  await tool(t, 'update_lead', { lead_id: dana.id, notes: 'two', stage: 'replied' });
  const l = await find('dana');
  assert.equal(l.notes, 'one\ntwo'); assert.equal(l.stage, 'replied');
  // Someone already talking to you gets an Outbox draft instead, still unsent.
  assert.equal((await tool(t, 'save_dm_draft', { lead_id: dana.id, message: 'Follow up' })).waiting_in, 'outbox');
  assert.equal(workspaceData(ws).outbox.find((m) => m.leadId === dana.id).status, 'draft');
  assert.match((await tool(t, 'update_lead', { lead_id: 'nope', stage: 'won' })).error, /No lead/);
  assert.match((await tool(t, 'update_lead', { lead_id: dana.id, stage: 'sent' })).error, /Stage must be/);
  assert.match((await tool(t, 'add_leads', { leads: Array.from({ length: 51 }, (x, i) => ({ name: 'n' + i })) })).error, /at most 50/);
  assert.ok(workspaceData(ws).outbox.every((m) => m.status === 'draft'), 'nothing is ever approved or sent');
});

await test('a connection only reaches the workspace that was picked', async () => {
  const solo = await connect(owner, ws2, CHATGPT);
  assert.equal((await tool(solo.tokens.access_token, 'list_leads', {})).total, 0);
  const list = await call('/api/oauth-connections', { cookie: owner });
  assert.ok(list.json.connections.some((c) => c.app === 'ChatGPT' && c.workspace === 'Private'));
  assert.equal((await call('/api/oauth-connections', { cookie: other })).json.connections.length, 0);
  assert.equal((await call('/api/oauth-connections')).status, 401);
  // The token is for the connector only, never for the app's own routes.
  assert.equal((await call('/api/data?key=' + ws2, { headers: { authorization: 'Bearer ' + solo.tokens.access_token } })).status, 401);
});

await test('refreshing swaps the token, and a replayed old one ends the connection', async () => {
  const c = await connect(owner, ws);
  const refresh = (token) => call('/api/oauth-token', { form: { grant_type: 'refresh_token', refresh_token: token, client_id: c.clientId } });
  const second = await refresh(c.tokens.refresh_token);
  assert.equal(second.status, 200);
  assert.notEqual(second.json.refresh_token, c.tokens.refresh_token);
  assert.equal((await refresh(c.tokens.refresh_token)).status, 200, 'a quick retry is fine');
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 60 * 1000;
  try {
    assert.equal((await refresh(c.tokens.refresh_token)).json.error, 'invalid_grant');
    assert.equal((await refresh(second.json.refresh_token)).json.error, 'invalid_grant');
    assert.equal((await rpc(second.json.access_token, 'tools/list')).status, 401);
  } finally { Date.now = realNow; }
});

await test('access tokens run out after an hour', async () => {
  const realNow = Date.now;
  Date.now = () => realNow() + 61 * 60 * 1000;
  try { assert.equal((await rpc(claude.tokens.access_token, 'tools/list')).status, 401); } finally { Date.now = realNow; }
});

await test('disconnecting works straight away, and only for your own apps', async () => {
  const c = await connect(owner, ws);
  const id = (await call('/api/oauth-connections', { cookie: owner })).json.connections[0].id;
  await call('/api/oauth-connections', { body: { disconnect: id }, cookie: other, headers: { origin: BASE } });
  assert.equal((await rpc(c.tokens.access_token, 'tools/list')).status, 200);
  assert.equal((await call('/api/oauth-connections', { body: { disconnect: id }, cookie: owner, headers: { origin: 'https://evil.example' } })).status, 403);
  await call('/api/oauth-connections', { body: { disconnect: id }, cookie: owner, headers: { origin: BASE } });
  assert.equal((await rpc(c.tokens.access_token, 'tools/list')).status, 401);
  assert.equal((await call('/api/oauth-token', { form: { grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.clientId } })).json.error, 'invalid_grant');
});

await test('someone removed from a workspace loses their app too', async () => {
  const inv = await call('/api/workspaces/invite?key=' + ws, { body: {}, cookie: owner, headers: { origin: BASE } });
  await call('/api/workspaces/join', { body: { code: inv.json.code }, cookie: other, headers: { origin: BASE } });
  const c = await connect(other, ws);
  assert.equal((await rpc(c.tokens.access_token, 'tools/list')).status, 200);
  const members = (await call('/api/workspaces/members?key=' + ws, { cookie: owner })).json.members;
  await call('/api/workspaces/remove?key=' + ws, { body: { userId: members.find((m) => !m.you).id }, cookie: owner, headers: { origin: BASE } });
  assert.equal((await rpc(c.tokens.access_token, 'tools/list')).status, 401);
});

await test('needs logins to be on', async () => {
  const id = await register(CLAUDE);
  assert.match((await call(authorizeUrl(id), { env: { POSTERIX_AUTH: 'off' } })).text, /logins are not switched on/);
});

console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
