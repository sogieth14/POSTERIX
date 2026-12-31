// Clear your day: the AI prepares work ahead, a person says yes.
//
// Once a night (and again when someone opens Posterix, if the night was missed)
// this writes follow-ups that are due, post drafts for each client and a weekly
// client report. Everything lands as a draft in the shared workspace.
//
// What it never does: send, publish, approve or spend. New items are always
// status 'draft' (messages) or 'review' (posts and reports).
//
// Routes (need ?key=WORKSPACE_KEY, except cron):
//   GET  /api/prepare/status    -> { on, configured, running, lastDay, lastRunAt, made, note, dueNow }
//   POST /api/prepare/settings  { on }   -> turns it on or off for this workspace
//   POST /api/prepare/run       { again } -> prepares today's work now (once a day unless again)
//   GET  /api/prepare/cron      -> nightly timer (vercel.json), all workspaces that turned it on
//
// Environment:
//   CRON_SECRET             optional; when set, Vercel sends it and other callers are refused.
//                           Without it the route is still safe: it can only do the one run
//                           a day that would happen anyway, and it returns no workspace data.
//   POSTERIX_AI_PACE_MS     optional, gap between AI calls (default 4200 on Gemini's free 15 a minute)

import { runAiTask, aiConfigured, aiProvider } from './ai.js';

export const PREPARE_PATHS = ['/api/prepare/status', '/api/prepare/settings', '/api/prepare/run', '/api/prepare/cron'];

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FOLLOWUPS = 12;
const MAX_POST_CLIENTS = 5;
const POSTS_PER_CLIENT = 2;
const ENOUGH_WAITING_POSTS = 3;
const MAX_REPORTS = 5;
const RUN_BUDGET_MS = 230 * 1000;
const STALE_RUN_MS = 6 * 60 * 1000;
const FORGET_AFTER_MS = 14 * DAY_MS;
const NIGHT_HOUR_UTC = 4;
const INDEX_KEY = 'prepare:index';

const cfgKey = (ws) => 'prepare:' + ws;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const time = (v) => { const t = Date.parse(v || ''); return Number.isNaN(t) ? 0 : t; };
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const clip = (v, n) => String(v || '').trim().slice(0, n);

async function readJson(store, key, fallback) {
  try { return JSON.parse((await store.get(key)) || '') || fallback; } catch (e) { return fallback; }
}

function locked(store, name, fn) {
  return typeof store.withLock === 'function' ? store.withLock(name, fn) : fn();
}

async function updateConfig(store, ws, change) {
  return locked(store, 'prepare:' + ws, async () => {
    const next = change(await readJson(store, cfgKey(ws), {}));
    if (next) await store.put(cfgKey(ws), JSON.stringify(next));
    return next;
  });
}

async function setIndexed(store, ws, on) {
  const have = await readJson(store, INDEX_KEY, []);
  if (Array.isArray(have) && have.includes(ws) === on) return;
  await locked(store, INDEX_KEY, async () => {
    const now = await readJson(store, INDEX_KEY, []);
    const rest = (Array.isArray(now) ? now : []).filter((k) => k !== ws);
    await store.put(INDEX_KEY, JSON.stringify(on ? rest.concat(ws) : rest));
  });
}

// ---------- what needs preparing ----------

/** Sent messages with no reply whose follow-up falls due today (UTC). */
export function followUpsToWrite(data, now) {
  const leads = list(data.leads);
  const outbox = list(data.outbox);
  const endOfDay = time(dayOf(now)) + DAY_MS;
  return outbox.filter((m) => {
    if (m.status !== 'sent' || !Number(m.followUpDays) || m.repliedAt || m.bouncedAt || m.followUpClosedAt) return false;
    const sent = time(m.sentAt || m.updatedAt);
    if (!sent || sent + Number(m.followUpDays) * DAY_MS >= endOfDay) return false;
    const lead = leads.find((l) => l.id === m.leadId);
    if (lead && ['replied', 'won', 'lost'].includes(lead.stage)) return false;
    if (outbox.some((x) => x.followUpOf === m.id)) return false;
    return !(data.deleted || {})['ai_fu_' + m.id];
  }).sort((a, b) => time(a.sentAt) - time(b.sentAt)).slice(0, MAX_FOLLOWUPS);
}

/** Clients with something to write from, whose review pile is not already full. */
export function clientsToDraftFor(data, now) {
  const drafts = list(data.drafts);
  const day = dayOf(now);
  const newest = (id) => drafts.filter((d) => d.clientId === id).reduce((t, d) => Math.max(t, time(d.createdAt)), 0);
  return list(data.clients).filter((c) => {
    if (!clip(c.voiceProfile, 1) && !clip(c.goal, 1) && !clip(c.about, 1)) return false;
    const mine = drafts.filter((d) => d.clientId === c.id);
    if (mine.filter((d) => d.status === 'review').length >= ENOUGH_WAITING_POSTS) return false;
    const prefix = 'ai_post_' + day + '_' + c.id;
    return !mine.some((d) => String(d.id).startsWith(prefix)) && !Object.keys(data.deleted || {}).some((id) => id.startsWith(prefix));
  }).sort((a, b) => newest(a.id) - newest(b.id)).slice(0, MAX_POST_CLIENTS);
}

const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);
const plural = (count, one, many) => count + ' ' + (count === 1 ? one : many);

/** The last full Monday-to-Sunday week (UTC) before now. */
export function lastWeek(now) {
  const d = new Date(now);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * DAY_MS;
  return { from: start - 7 * DAY_MS, to: start };
}

/** Counted facts for one client's week. Empty when nothing happened, so no report is written. */
export function weekFacts(data, client, range) {
  const within = (v) => { const t = time(v); return t >= range.from && t < range.to; };
  const drafts = list(data.drafts).filter((d) => d.clientId === client.id);
  const facts = [];
  const published = drafts.filter((d) => within(d.publishedAt));
  if (published.length) facts.push(plural(published.length, 'post', 'posts') + ' published');
  const allStats = published.flatMap((d) => list(d.posts).filter((p) => !(d.xStats && p.platform === 'twitter')).map((p) => p.stats).concat(d.xStats)).filter(Boolean);
  const views = allStats.reduce((total, s) => total + (n(s.views) || n(s.impressions)), 0);
  const likes = allStats.reduce((total, s) => total + n(s.likes), 0);
  if (views) facts.push(views + ' views on those posts so far');
  if (likes) facts.push(likes + ' likes on those posts so far');
  list(data.campaigns).filter((c) => c.clientId === client.id).forEach((c) => {
    const added = list(data.campaignItems).filter((it) => it.campaignId === c.id && it.link && within(it.createdAt));
    if (added.length) facts.push(plural(added.length, 'new video', 'new videos') + ' in the campaign "' + clip(c.name, 80) + '"');
  });
  // Results the agency typed in for this client (client link).
  list(data.clientResults).filter((r) => r.clientId === client.id && within(r.to || r.createdAt)).forEach((r) => {
    list(r.numbers).slice(0, 8).forEach((x) => {
      const has = x.value !== '' && x.value != null;
      if (has && x.label) facts.push(clip(x.label, 60) + ': ' + clip(x.value, 40) + (x.previous !== '' && x.previous != null ? ' (before: ' + clip(x.previous, 40) + ')' : ''));
    });
  });
  if (!facts.length) return [];
  const ready = drafts.filter((d) => d.status === 'keep' && !d.publishedAt).length;
  if (ready) facts.push(plural(ready, 'post', 'posts') + ' approved and ready for next week');
  return facts;
}

export function reportsToWrite(data, now) {
  const range = lastWeek(now);
  const have = new Set(list(data.reports).map((r) => r.id));
  return list(data.clients).map((client) => ({
    client, range, id: 'ai_report_' + dayOf(range.from) + '_' + client.id, facts: weekFacts(data, client, range)
  })).filter((r) => r.facts.length && !have.has(r.id) && !(data.deleted || {})[r.id]).slice(0, MAX_REPORTS);
}

/** True when every number in the text also appears in the facts. */
export function numbersMatch(text, facts) {
  const nums = (s) => (String(s).match(/\d[\d,.]*/g) || []).map((x) => x.replace(/,/g, '').replace(/\.+$/, ''));
  const known = new Set(nums(facts));
  return nums(text).every((x) => known.has(x));
}

/** Splits an AI reply into posts, dropping labels, code fences and wrapping quotes. */
export function splitPosts(text, max) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/^```.*$/gm, '').split(/\n\s*-{3,}\s*(?:\n|$)/)
    .map((p) => p.trim().replace(/^(?:\*\*)?post\s*\d+\s*[:.\-]?(?:\*\*)?\s*/i, '').replace(/^"([^"]*)"$/, '$1').trim())
    .filter((p) => p.length > 10).slice(0, max);
}

// ---------- running ----------

async function runForWorkspace(store, env, ws, tools, options) {
  const { readWorkspace, writeWorkspace, mergeWorkspaces } = tools;
  const startedAt = Date.now();
  const deadline = Math.min(startedAt + RUN_BUDGET_MS, (options && options.deadline) || Infinity);
  const today = dayOf(startedAt);

  // Claim the day first, so two devices or the timer can't prepare it twice.
  const claimed = await updateConfig(store, ws, (cfg) => {
    if (!cfg.on) return null;
    if (cfg.runningSince && startedAt - cfg.runningSince < STALE_RUN_MS) return null;
    if (cfg.lastDay === today && !(options && options.again)) return null;
    return { ...cfg, runningSince: startedAt, lastDay: today };
  });
  if (!claimed) return { ran: false };

  const made = { followups: 0, posts: 0, reports: 0 };
  let note = '';
  try {
    const data = await readWorkspace(store, ws);
    if (data) {
      const pace = env && env.POSTERIX_AI_PACE_MS !== undefined && env.POSTERIX_AI_PACE_MS !== '' ? Math.max(0, Number(env.POSTERIX_AI_PACE_MS) || 0) : (aiProvider(env) === 'gemini' ? 4200 : 0);
      let calls = 0;
      // Returns the text, '' when this one failed, or null when the run should stop.
      const ask = async (task, input) => {
        if (note) return null;
        if (Date.now() > deadline) { note = 'time'; return null; }
        if (calls && pace) await new Promise((r) => setTimeout(r, pace));
        calls += 1;
        const out = await runAiTask(env, store, ws, task, input);
        if (out.ok) return out.text;
        if (['REFUSED', 'NO_TEXT', 'EMPTY'].includes(out.code)) return '';
        note = out.code === 'DAILY_CAP' || out.code === 'AI_LIMIT' ? 'limit' : 'error';
        return null;
      };
      // Reads the newest copy, adds one result and saves, so nobody's edits are lost.
      const save = (add) => locked(store, 'workspace:' + ws, async () => {
        const fresh = (await readWorkspace(store, ws)) || {};
        const now = new Date().toISOString();
        const patch = add(fresh, now);
        if (!patch) return 0;
        const merged = mergeWorkspaces({ ...fresh, ...patch, deleted: {} }, fresh);
        merged.syncRevision = (Number(fresh.syncRevision) || 0) + 1;
        merged.updatedAt = now;
        await writeWorkspace(store, ws, merged);
        return 1;
      });

      for (const m of followUpsToWrite(data, startedAt)) {
        const lead = list(data.leads).find((l) => l.id === m.leadId) || {};
        const pitch = list(data.leadLists).find((l) => l.id === lead.listId) || {};
        const step = (Number(m.followUpStep) || 0) + 1;
        const text = await ask('followup', {
          avatar: pitch.avatar, offer: pitch.offer, name: lead.name || clip(m.recipient, 80), company: lead.company,
          signal: lead.signal || pitch.signal, channel: m.channel, sent: clip(m.message, 2000),
          step: step >= 3 ? step + ' (this is the last follow-up)' : String(step)
        });
        if (text === null) break;
        if (!text) continue;
        made.followups += await save((fresh, now) => {
          // They may have replied while the AI was writing.
          const parent = followUpsToWrite(fresh, startedAt).find((x) => x.id === m.id);
          if (!parent) return null;
          const subject = clip(parent.subject, 300);
          const draft = {
            id: 'ai_fu_' + parent.id, accountId: parent.accountId || '', channel: parent.channel || 'X DM', recipient: parent.recipient || '',
            message: text, status: 'draft', createdAt: now, updatedAt: now, approvedAt: '', sentAt: '', sendRequestedAt: '', sendError: '',
            subject: subject ? (/^re:/i.test(subject) ? subject : 'Re: ' + subject) : '', leadId: parent.leadId || '',
            followUpDays: step >= 3 ? 0 : Math.max(Number(parent.followUpDays) || 3, 3), followUpOf: parent.id, followUpStep: step,
            followUpClosedAt: '', repliedAt: '', preparedBy: 'ai'
          };
          return { outbox: [draft] };
        });
      }

      for (const client of note ? [] : clientsToDraftFor(data, startedAt)) {
        const mine = list(data.drafts).filter((d) => d.clientId === client.id).sort((a, b) => time(b.createdAt) - time(a.createdAt));
        const sample = (status, count) => mine.filter((d) => status(d.status)).slice(0, count).map((d) => '- ' + clip(d.content, 280)).join('\n');
        const text = await ask('posts', {
          client: client.name, clientType: [client.about, client.clientType].filter(Boolean).join('. '), platform: client.platform, goal: client.goal, tone: [client.voiceSummary, client.tone].filter(Boolean).join('. '),
          voice: client.voiceProfile, recent: sample((s) => s !== 'skip', 8), declined: sample((s) => s === 'skip', 5), count: String(POSTS_PER_CLIENT)
        });
        if (text === null) break;
        const posts = splitPosts(text, POSTS_PER_CLIENT);
        if (!posts.length) continue;
        const saved = await save((fresh, now) => (clientsToDraftFor(fresh, startedAt).some((c) => c.id === client.id) ? {
          drafts: posts.map((content, i) => ({
            id: 'ai_post_' + today + '_' + client.id + '_' + (i + 1), clientId: client.id, content, status: 'review', scheduledDate: '',
            createdAt: now, updatedAt: now, preparedBy: 'ai'
          }))
        } : null));
        if (saved) made.posts += posts.length;
      }

      for (const r of note ? [] : reportsToWrite(data, startedAt)) {
        const from = dayOf(r.range.from);
        const to = dayOf(r.range.to - DAY_MS);
        const facts = r.facts.join('\n');
        let text = await ask('report', { client: r.client.name, goal: r.client.goal, period: 'last week', facts });
        if (text === null) break;
        // A report with a number nobody counted is worse than a plain one.
        if (!text || !numbersMatch(text, facts)) text = 'Last week:\n' + r.facts.map((f) => '- ' + f).join('\n');
        made.reports += await save((fresh, now) => (list(fresh.clients).some((c) => c.id === r.client.id) && !list(fresh.reports).some((x) => x.id === r.id) ? {
          reports: [{ id: r.id, clientId: r.client.id, clientName: r.client.name, from, to, text, facts: r.facts, status: 'review', createdAt: now, updatedAt: now, approvedAt: '', preparedBy: 'ai' }]
        } : null));
      }
    }
  } catch (err) {
    note = 'error';
  }
  await updateConfig(store, ws, (cfg) => ({ ...cfg, runningSince: 0, lastRunAt: new Date().toISOString(), made, note }));
  return { ran: true, made, note };
}

function publicStatus(cfg, env) {
  const now = Date.now();
  const configured = aiConfigured(env);
  const running = !!(cfg.runningSince && now - cfg.runningSince < STALE_RUN_MS);
  return {
    ok: true, on: !!cfg.on, configured, running, lastDay: cfg.lastDay || '', lastRunAt: cfg.lastRunAt || '',
    made: cfg.made || { followups: 0, posts: 0, reports: 0 }, note: cfg.note || '',
    // The app starts the run itself when the nightly one was missed.
    dueNow: !!cfg.on && configured && !running && cfg.lastDay !== dayOf(now) && new Date(now).getUTCHours() >= NIGHT_HOUR_UTC
  };
}

export async function handlePrepareRoute(path, request, store, env, key, tools) {
  const { json } = tools;
  if (path === '/api/prepare/status') {
    let cfg = await readJson(store, cfgKey(key), {});
    // Remember that this workspace is in use; quiet ones stop using up AI after two weeks.
    if (cfg.on && cfg.seenDay !== dayOf(Date.now())) {
      cfg = await updateConfig(store, key, (c) => ({ ...c, seenDay: dayOf(Date.now()) }));
      await setIndexed(store, key, true);
    }
    return json(200, publicStatus(cfg, env));
  }

  if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });
  let payload;
  try { payload = JSON.parse((await request.text()) || '{}') || {}; } catch (e) { return json(400, { ok: false, error: 'Invalid request.' }); }

  if (path === '/api/prepare/settings') {
    if (typeof payload.on !== 'boolean') return json(400, { ok: false, error: 'Say whether to turn it on or off.' });
    const cfg = await updateConfig(store, key, (c) => ({ ...c, on: payload.on, seenDay: dayOf(Date.now()) }));
    await setIndexed(store, key, payload.on);
    return json(200, publicStatus(cfg, env));
  }

  // /api/prepare/run
  if (!aiConfigured(env)) return json(503, { ok: false, code: 'NOT_CONFIGURED', error: 'AI is not set up on this server yet. Add a free GEMINI_API_KEY (see AI-SETUP.md).' });
  const out = await runForWorkspace(store, env, key, tools, { again: payload.again === true });
  return json(200, { ...publicStatus(await readJson(store, cfgKey(key), {}), env), ran: out.ran });
}

export async function runScheduledPrepare(request, store, env, tools) {
  const { json } = tools;
  if (env && env.CRON_SECRET && request.headers.get('authorization') !== 'Bearer ' + env.CRON_SECRET) {
    return json(401, { ok: false, error: 'Not allowed.' });
  }
  if (!aiConfigured(env)) return json(200, { ok: true });
  const deadline = Date.now() + RUN_BUDGET_MS;
  const index = await readJson(store, INDEX_KEY, []);
  // Start somewhere different each day, so a long list is shared out fairly.
  const all = Array.isArray(index) ? index : [];
  const at = all.length ? Math.floor(Date.now() / DAY_MS) % all.length : 0;
  for (const ws of all.slice(at).concat(all.slice(0, at))) {
    if (Date.now() > deadline) break;
    const cfg = await readJson(store, cfgKey(ws), {});
    if (!cfg.on || Date.now() - time(cfg.seenDay) > FORGET_AFTER_MS) { await setIndexed(store, ws, false); continue; }
    await runForWorkspace(store, env, ws, tools, { deadline });
  }
  return json(200, { ok: true });
}
