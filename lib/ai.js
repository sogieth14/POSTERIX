// Posterix built-in AI (Claude), for drafting inside the app.
//
// Routes (all need ?key=WORKSPACE_KEY):
//   GET  /api/ai/status  -> { configured, model, usedToday, dailyCap }
//   POST /api/ai/run     { task, input } -> { text }
//
// The API key stays on the server (ANTHROPIC_API_KEY). The browser only picks
// one of a few fixed tasks; the prompts live here, so the endpoint can't be
// used as a general-purpose chatbot. Each workspace gets a daily cap.
//
// Environment:
//   ANTHROPIC_API_KEY        required to turn AI on
//   POSTERIX_AI_MODEL        optional, default claude-haiku-5-5 (fast, low cost)
//   POSTERIX_AI_DAILY_CAP    optional, AI requests per workspace per day (default 300)
//   ANTHROPIC_BASE_URL       optional, tests point this at a local mock

const DEFAULT_MODEL = 'claude-haiku-5-5';
const DEFAULT_DAILY_CAP = 300;
const MAX_FIELD = 4000;

export const AI_PATHS = ['/api/ai/status', '/api/ai/run'];

const VOICE = 'Write like a real person: plain words, short sentences, no hype, no emoji, no hashtags unless asked. Never invent facts that are not in the input; leave out anything you do not know.';

const TASKS = {
  // First DM for a cold-outreach lead, from the list and the lead's details.
  opener: {
    maxTokens: 400,
    system: 'You write first-touch direct messages for cold outreach. ' + VOICE +
      ' The message must be under 60 words, mention one specific detail or timing signal about the person when given, connect it to the offer, and end with one easy question. Reply with the message only.',
    prompt: (i) => lines([
      ['Who we help', i.avatar],
      ['Our easy first offer', i.offer],
      ['Why now (list signal)', i.listSignal],
      ['Their name', i.name],
      ['Their role', i.role],
      ['Their company', i.company],
      ['Platform', i.platform],
      ['Their timing signal', i.signal],
      ['Personal detail', i.detail],
      ['Current draft to improve', i.draft]
    ])
  },
  // A prospect replied: label it and draft the next message.
  reply: {
    maxTokens: 600,
    system: 'You coach someone doing cold outreach. ' + VOICE +
      ' Read the prospect\'s reply. First line: one label from Interested, Question, Objection, Not now, Not interested, Out of office. Second line blank. Then the suggested next message, under 80 words. If they are not interested, write a short polite close.',
    prompt: (i) => lines([
      ['Who we help', i.avatar],
      ['Our offer', i.offer],
      ['Their name', i.name],
      ['What we sent', i.sent],
      ['Their reply', i.reply]
    ])
  },
  // Hook + caption for one clip or UGC video on one account.
  caption: {
    maxTokens: 500,
    system: 'You write short-form video hooks and captions for TikTok, Reels and Shorts. ' + VOICE +
      ' Reply in this exact shape:\nHook: <on-screen hook, under 10 words>\nCaption: <caption, under 40 words>\nHashtags: <3 to 5 relevant hashtags>\nFollow the campaign rules exactly. Make it different from other accounts posting the same clip.',
    prompt: (i) => lines([
      ['Campaign', i.campaign],
      ['Brand', i.brand],
      ['Platforms', i.platforms],
      ['Campaign rules', i.rules],
      ['Brief', i.brief],
      ['Clip or video', i.title],
      ['Account posting it', i.person]
    ])
  },
  // A UGC or clipping brief from a few facts.
  brief: {
    maxTokens: 900,
    system: 'You write creator briefs for UGC and clipping campaigns. ' + VOICE +
      ' Use these headings: Goal, Key message, Hooks to try (3), Do, Don\'t, Deliverables. Keep it under 180 words.',
    prompt: (i) => lines([
      ['Campaign', i.campaign],
      ['Type', i.type],
      ['Brand', i.brand],
      ['Platforms', i.platforms],
      ['Product or source link', i.source],
      ['Notes so far', i.brief]
    ])
  }
};

function lines(pairs) {
  return pairs
    .filter(([, v]) => typeof v === 'string' && v.trim())
    .map(([k, v]) => k + ': ' + v.trim().slice(0, MAX_FIELD))
    .join('\n');
}

export function aiConfigured(env) {
  return !!(env && env.ANTHROPIC_API_KEY);
}

function aiModel(env) {
  const m = env && env.POSTERIX_AI_MODEL;
  return typeof m === 'string' && /^claude-[a-z0-9.-]+$/.test(m) ? m : DEFAULT_MODEL;
}

function aiDailyCap(env) {
  const n = Number(env && env.POSTERIX_AI_DAILY_CAP);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_DAILY_CAP;
}

const today = () => new Date().toISOString().slice(0, 10);
const countKey = (ws, day) => 'aicount:' + ws + ':' + day;

let clientPromise = null;
async function getClient(env) {
  if (!clientPromise) {
    clientPromise = import('@anthropic-ai/sdk').then((mod) => {
      const Anthropic = mod.default || mod.Anthropic;
      const opts = { apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 30000 };
      if (env.ANTHROPIC_BASE_URL) opts.baseURL = env.ANTHROPIC_BASE_URL;
      return new Anthropic(opts);
    });
    clientPromise.catch(() => { clientPromise = null; });
  }
  return clientPromise;
}

export async function handleAiRoute(path, request, store, env, key, json) {
  const used = Number(await store.get(countKey(key, today()))) || 0;
  const cap = aiDailyCap(env);

  if (path === '/api/ai/status') {
    return json(200, { ok: true, configured: aiConfigured(env), model: aiModel(env), usedToday: used, dailyCap: cap });
  }

  if (request.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed.' });
  if (!aiConfigured(env)) {
    return json(503, { ok: false, code: 'NOT_CONFIGURED', error: 'AI is not set up on this server yet (missing ANTHROPIC_API_KEY).' });
  }
  if (used >= cap) {
    return json(429, { ok: false, code: 'DAILY_CAP', error: `This workspace has used its ${cap} AI drafts for today. It resets tomorrow.` });
  }

  let payload;
  try { payload = JSON.parse((await request.text()) || '{}'); } catch (e) { return json(400, { ok: false, error: 'Invalid request.' }); }
  const task = TASKS[payload && payload.task];
  if (!task) return json(400, { ok: false, error: 'Unknown AI task.' });
  const input = payload.input && typeof payload.input === 'object' ? payload.input : {};
  const prompt = task.prompt(input);
  if (!prompt) return json(400, { ok: false, error: 'Add some details first so the AI has something to work with.' });

  let client;
  try {
    client = await getClient(env);
  } catch (e) {
    return json(503, { ok: false, code: 'NO_SDK', error: 'The AI library is not installed on this server. Run npm install.' });
  }

  await store.put(countKey(key, today()), String(used + 1));
  try {
    const response = await client.messages.create({
      model: aiModel(env),
      max_tokens: task.maxTokens,
      output_config: { effort: 'low' },
      system: task.system,
      messages: [{ role: 'user', content: prompt }]
    });
    if (response.stop_reason === 'refusal') {
      return json(422, { ok: false, code: 'REFUSED', error: 'The AI declined this one. Try rewording the details.' });
    }
    const text = response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim();
    if (!text) return json(502, { ok: false, error: 'The AI returned nothing. Try again.' });
    return json(200, { ok: true, text, usedToday: used + 1, dailyCap: cap });
  } catch (err) {
    const status = err && typeof err.status === 'number' ? err.status : 0;
    const message = status === 401 ? 'The AI key on the server was rejected. Check ANTHROPIC_API_KEY.'
      : status === 429 ? 'The AI is busy right now. Try again in a minute.'
        : 'The AI could not be reached. Try again.';
    return json(502, { ok: false, code: 'AI_ERROR', error: message });
  }
}
