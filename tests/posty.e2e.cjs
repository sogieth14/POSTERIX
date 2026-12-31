// Posty, end to end: the chat, moods, the morning card and cheering (needs Playwright).
//   node tests/mock-anthropic.cjs 9191 &
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://localhost:9191 PORT=8082 node server.js &
//   node tests/posty.e2e.cjs http://localhost:8082 [folder for screenshots]
const { chromium } = require('playwright');
const { autoAnswer } = require('./questions.cjs');
const BASE = process.argv[2] || 'http://localhost:8082';
const SHOTS = process.argv[3] || '';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail ? ' :: ' + detail : '')); };
const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
const base = (id, d) => ({ id, createdAt: ago(d), updatedAt: ago(d) });

// Everyone here is made up.
const seed = () => ({
  version: 2, activeClientId: 'c1', updatedAt: ago(0),
  clients: [{ ...base('c1', 40), name: 'Bloom Coffee', platform: 'Instagram', goal: 'More weekday visits' }],
  drafts: [{ ...base('d1', 1), clientId: 'c1', status: 'review', content: 'Come and guess our new blend.' }, { ...base('d2', 6), clientId: 'c1', status: 'keep', content: 'Slow mornings.' }],
  leadLists: [{ ...base('L', 6), name: 'Cafes near us', signal: 'you just opened a second shop', avatar: 'cafes', offer: '3 free clips', dailyTarget: 10 }],
  leads: [
    { ...base('l1', 0.2), name: 'Tomi Adeyemi', handle: '@tomibakes', platform: 'Instagram', stage: 'new', listId: 'L', role: 'Owner', company: 'Tomi Bakes', dmDraft: 'Hi Tomi, saw the second shop open last week, congratulations. The queue video made me hungry.' },
    { ...base('l2', 2), name: 'Marta Silva', handle: '@casamarta', platform: 'Instagram', stage: 'new', listId: 'L', role: 'Founder', company: 'Casa Marta', email: 'marta@example.com' },
    { ...base('l3', 2), name: 'Jon Reyes', handle: 'jonreyes', platform: 'LinkedIn', stage: 'new', listId: 'L', role: 'Head of marketing', company: 'Reyes Roastery' },
    { ...base('l4', 9), name: 'Ada Obi', handle: '@adascafe', platform: 'Instagram', stage: 'warm', listId: 'L', company: "Ada's Cafe" }
  ],
  outbox: [{ ...base('m1', 1), channel: 'Instagram DM', recipient: '@adascafe', leadId: 'l4', status: 'sent', sentAt: ago(1), followUpDays: 3, message: 'Hi Ada' },
    // An earlier reply, so the next one gets the small cheer: the very first gets the big one (see start.e2e.cjs).
    { ...base('m0', 30), channel: 'Instagram DM', recipient: '@earlier', leadId: '', status: 'sent', sentAt: ago(30), repliedAt: ago(29), message: 'Hi' }],
  approvals: [{ ...base('a1', 5), clientId: 'c1', draftId: 'd2', state: 'waiting', content: 'Slow mornings.', sentAt: ago(5) }],
  accounts: [], campaigns: [], campaignItems: [], goals: [], reports: [], clientMessages: []
});

async function open(browser, opts, { ai, data, theme }) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  const asked = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (r.url().includes('/api/ai/run')) asked.push(r.postData()); });
  await autoAnswer(page);
  await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  await page.addInitScript(([key, on, th, d]) => {
    localStorage.setItem('posterix-theme', th);
    if (localStorage.getItem('posterix_settings')) return;
    localStorage.setItem('posterix_settings', JSON.stringify({ workspaceKey: on ? key : '', syncUrl: '', syncEnabled: on }));
    if (d) localStorage.setItem('posterix_data', JSON.stringify(d));
  }, ['posty-e2e-' + Date.now(), ai, theme, data || null]);
  await page.goto(BASE + '/posterix.html');
  if (ai) await page.waitForFunction(() => document.body.classList.contains('ai-on'), null, { timeout: 15000 });
  await page.waitForTimeout(1200);
  const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  return { ctx, page, errors, asked, shot };
}

// Posty is alive: the arm waves, every pose draws, and people who ask for less motion get the still.
async function moving(browser) {
  const P = 'moving: ';
  const t = await open(browser, { viewport: { width: 1440, height: 900 } }, { ai: true, data: seed(), theme: 'light' });
  await t.page.locator('#guideFab').click();
  const posty = '#guidePosty .posty';
  await t.page.waitForSelector(posty + '.is-moving canvas', { timeout: 8000 }).catch(() => {});
  log(await t.page.locator(posty + '.is-moving canvas').count() === 1, P + 'Posty in the chat is moving');
  const seen = await t.page.evaluate(async (sel) => {
    const c = document.querySelector(sel + ' canvas'); const frames = new Set(); let filled = 0;
    for (let i = 0; i < 6; i += 1) {
      await new Promise((ok) => setTimeout(ok, 150));
      const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sum = 0; filled = 0; for (let k = 3; k < px.length; k += 4) { if (px[k] > 200) filled += 1; sum = (sum * 31 + px[k - 3] + px[k]) % 1e9; }
      frames.add(sum); filled /= c.width * c.height;
    }
    return { frames: frames.size, filled };
  }, posty);
  log(seen.frames >= 4 && seen.filled > 0.1, P + 'each frame is different and Posty is in it', JSON.stringify(seen));
  // Every pose, straight from the rig
  const acted = await t.page.evaluate(async () => {
    const PR = window.PostyRig; const out = {};
    for (const pose of PR.poses) {
      const c = document.createElement('canvas'); c.width = 460; c.height = 460;
      await PR.draw(c.getContext('2d'), pose, 1.2, { x: 230, y: 440, height: 300 });
      const px = c.getContext('2d').getImageData(0, 0, 460, 460).data; let n = 0; for (let k = 3; k < px.length; k += 4) if (px[k] > 200) n += 1;
      out[pose] = n;
    }
    const arms = Array.from({ length: 40 }, (_, i) => PR.act('wave', 0.4 + i * 0.05).arm);
    out.swing = Math.max(...arms) - Math.min(...arms);
    out.blinks = Array.from({ length: 600 }, (_, i) => PR.act('wave', i * 0.02).blink).some((b) => b > 0.95);
    return out;
  });
  const { swing, blinks, ...drawn } = acted;
  log(Object.keys(drawn).length === 8 && Object.values(drawn).every((n) => n > 12000), P + 'all eight poses draw', JSON.stringify(drawn));
  log(swing > 25 && blinks, P + 'the arm really waves and the eyes blink', JSON.stringify({ swing, blinks }));
  log(!t.errors.length, P + 'no page errors', t.errors.join(' | '));
  await t.ctx.close();
  const calm = await open(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }, { ai: true, data: seed(), theme: 'light' });
  await calm.page.locator('#guideFab').click();
  await calm.page.waitForTimeout(600);
  log(await calm.page.locator('.posty canvas').count() === 0 && await calm.page.locator(posty + ' img').isVisible(), P + 'with less motion asked for, Posty stays a still picture');
  await calm.ctx.close();
}

async function run(browser, label, opts, theme) {
  const P = label + ': ';
  const t = await open(browser, opts, { ai: true, data: seed(), theme });
  const { page } = t;
  const card = page.locator('#postyMorning');
  log(/Posty has 3 people ready for you/.test(await card.innerText()) && /1 is new since yesterday/.test(await card.innerText()), P + 'the morning card counts who is ready', await card.innerText());
  log(await card.locator('.posty-peek .posty').getAttribute('data-pose') === 'peek', P + 'Posty peeks over it');
  await card.scrollIntoViewIfNeeded();
  await t.shot(label + '-1-today');
  await card.locator('[data-morning="write"]').click();
  await page.waitForFunction(() => /Every message is written/.test(document.getElementById('postyMorning').innerText));
  const data = () => page.evaluate(() => window.Posterix.getData());
  let d = await data();
  log(d.leads.filter((l) => l.dmDraft).length === 3 && /hungry/.test(d.leads.find((l) => l.id === 'l1').dmDraft) && d.outbox.length === 2, P + 'writes the missing DMs, keeps the written one, sends nothing');
  log(await page.locator('#toast .posty').getAttribute('data-pose') === 'thumbs', P + 'thumbs up when done');

  t.asked.length = 0;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await page.click('#guideFab');
  await page.waitForTimeout(600);
  await t.shot(label + '-2-ask');
  log(/Bloom Coffee hasn't answered/.test(await page.locator('#guideBody').innerText()), P + 'flags the quiet client');
  await page.fill('[data-keep="goal"]', 'how is Marta doing?');
  await page.click('#guidePanel [data-g="start"]');
  await page.waitForFunction(() => document.querySelector('.guide-turn') && !document.querySelector('.is-thinking'));
  const sent = t.asked.join('\n');
  log(/Marta Silva \(Founder at Casa Marta\)/.test(sent) && /Bloom Coffee/.test(sent) && /guess our new blend/.test(sent), P + 'the question goes with clients, drafts and people');
  log(!/marta@example\.com|@casamarta|@tomibakes/.test(sent), P + 'no email addresses or handles are sent');
  await page.waitForTimeout(900); // the scroll to the answer is animated
  const seen = await page.evaluate(() => {
    const turn = [...document.querySelectorAll('.guide-turn')].pop().getBoundingClientRect();
    const box = document.querySelector('.guide-compose').getBoundingClientRect();
    return { turn: turn.bottom, box: box.top, end: box.bottom, h: innerHeight };
  });
  log(seen.turn <= seen.box + 16 && seen.end <= seen.h + 1, P + 'the answer sits above the message box, which stays on screen', JSON.stringify(seen));
  await t.shot(label + '-3-answer');
  const wide = await page.evaluate(() => document.getElementById('guidePanel').scrollWidth - document.getElementById('guidePanel').clientWidth);
  log(wide <= 0, P + 'nothing runs off the side', String(wide));

  await page.click('[data-g="quiet-replied"]');
  await page.waitForFunction(() => { const el = document.querySelector('#toast .posty'); return el && el.dataset.pose === 'cheer' && /Ada Obi replied/.test(document.getElementById('toast').textContent); }, null, { timeout: 6000 });
  log(true, P + 'cheers when someone replies');
  await page.waitForTimeout(400);
  const clear = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const toast = box(document.getElementById('toast')), said = box([...document.querySelectorAll('.guide-turn')].pop());
    return toast.right <= said.left || toast.bottom <= said.top || toast.top >= said.bottom;
  });
  log(clear, P + 'the message does not cover the last answer');
  await t.shot(label + '-4-cheer');
  await page.waitForTimeout(2500);
  await page.reload();
  await page.waitForTimeout(2000);
  log(!/replied!/.test(await page.locator('#toast').innerText()), P + 'cheers only once');
  await page.click('#postyMorning [data-morning="hide"]');
  log(await card.isHidden(), P + 'the morning card can be put away for the day');
  log(t.errors.length === 0, P + 'no page errors', t.errors.join(' | '));
  await t.ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await run(browser, 'desktop', { viewport: { width: 1440, height: 900 } }, 'light');
    await run(browser, 'phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, 'ash');
    await moving(browser);
    const t = await open(browser, { viewport: { width: 1440, height: 900 } }, { ai: false, theme: 'ash' });
    log(await t.page.locator('#postyMorning').isHidden(), 'Empty: no morning card without people');
    await t.page.evaluate(() => document.querySelector('[data-tab="outbox"]').click());
    await t.page.waitForTimeout(500);
    log(await t.page.locator('#outboxList .posty[data-pose="sleeping"]').count() === 1, 'Empty: Posty sleeps on an empty screen');
    await t.shot('empty-outbox');
    log(t.errors.length === 0, 'Empty: no page errors', t.errors.join(' | '));
    await t.ctx.close();
  } catch (e) { log(false, 'Run stopped', String(e).slice(0, 700)); }
  await browser.close();
  console.log(failed ? `\n${failed} failed` : '\nAll Posty checks passed');
  process.exit(failed ? 1 : 0);
})();
