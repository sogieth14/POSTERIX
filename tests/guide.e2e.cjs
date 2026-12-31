// The Guide, end to end, on desktop and phone, with AI on and off (needs Playwright).
//   node tests/mock-anthropic.cjs 9191 &
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://localhost:9191 PORT=8082 node server.js &
//   node tests/guide.e2e.cjs http://localhost:8082 [folder for screenshots]
const { chromium } = require('playwright');
const { autoAnswer } = require('./questions.cjs');
const BASE = process.argv[2] || 'http://localhost:8082';
const SHOTS = process.argv[3] || '';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail ? ' :: ' + detail : '')); };

async function open(browser, opts, ai, theme) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  const opened = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await autoAnswer(page);
  await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  ctx.on('page', (p) => { if (p !== page) p.close(); });
  await page.addInitScript(([key, on, th]) => {
    window.__opened = [];
    window.open = (u) => { window.__opened.push(u); return null; };
    localStorage.setItem('posterix-theme', th);
    if (!localStorage.getItem('posterix_settings')) localStorage.setItem('posterix_settings', JSON.stringify({ workspaceKey: on ? key : '', syncUrl: '', syncEnabled: on }));
  }, ['guide-e2e-' + Date.now(), ai, theme || 'ash']);
  await page.goto(BASE + '/posterix.html');
  if (ai) await page.waitForFunction(() => document.body.classList.contains('ai-on'), null, { timeout: 15000 });
  await page.waitForTimeout(1200);
  await page.click('[data-setup="away"]'); // an empty workspace opens on setup, without the Ask Posty button
  const g = (act) => page.click(`#guidePanel [data-g="${act}"]:visible`);
  const text = () => page.locator('#guideBody').innerText();
  const store = () => page.evaluate(() => JSON.parse(localStorage.getItem('posterix_data')));
  // Moves the workspace back in time, as if days had passed.
  const age = async (days) => {
    await page.waitForTimeout(ai ? 2500 : 300);
    await page.evaluate((d) => {
      const back = (s) => (s ? new Date(Date.parse(s) - d * 86400000).toISOString() : s);
      const data = JSON.parse(localStorage.getItem('posterix_data'));
      data.outbox.forEach((m) => { m.sentAt = back(m.sentAt); m.createdAt = back(m.createdAt); m.updatedAt = new Date().toISOString(); });
      data.goals.forEach((x) => { x.since = back(x.since); x.createdAt = back(x.createdAt); });
      localStorage.setItem('posterix_data', JSON.stringify(data));
    }, days);
    await page.reload();
    await page.waitForTimeout(1500);
    await page.click('#guideFab');
    await page.waitForTimeout(500);
  };
  const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  return { page, ctx, errors, opened, g, text, store, age, shot };
}

async function bookACall(browser, label, opts, ai, theme) {
  const t = await open(browser, opts, ai, theme);
  const { page, g } = t;
  const P = label + ': ';
  await page.click('#guideFab');
  await page.waitForTimeout(500);
  await t.shot(label + '-1-home');
  await page.fill('[data-keep="goal"]', 'Book a call with Dana Okafor at Glow Studio on Instagram about running their Instagram');
  await g('start');
  await page.waitForSelector('[data-keep="who-name"]');
  log(await page.inputValue('[data-keep="who-name"]') === 'Dana Okafor' && await page.inputValue('[data-keep="who-contact"]') === '', P + 'reads the name and asks for the missing contact');
  log(/Search LinkedIn/.test(await t.text()), P + 'offers places to look them up');
  await t.shot(label + '-2-who');
  // the app's own picker, not the browser's
  await page.locator('#guidePanel .pk-trigger').first().click();
  await page.locator('.pk-opt', { hasText: 'TikTok' }).click();
  await page.waitForTimeout(400);
  log(await page.inputValue('[data-keep="who-platform"]') === 'TikTok' && await page.locator('.pk-panel').count() === 0, P + 'the platform picker works');
  await page.locator('#guidePanel .pk-trigger').first().click();
  await page.locator('.pk-opt', { hasText: 'Instagram' }).click();
  await page.waitForTimeout(400);
  await page.fill('[data-keep="who-contact"]', '@danaokafor');
  await g('who-save');
  await page.waitForSelector('[data-keep="about"]');
  await g(ai ? 'write-ai' : 'write-starter');
  await page.waitForSelector('[data-keep^="message-"]');
  const written = await page.inputValue('[data-keep^="message-"]');
  log(ai ? /15-minute call/.test(written) : /running their Instagram/.test(written), P + 'writes the message', written);
  await t.shot(label + '-3-message');
  await page.fill('[data-keep^="message-"]', written + ' My edit.');
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await g('approve');
  let d = await t.store();
  log(d.outbox[0].status === 'approved' && /My edit\.$/.test(d.outbox[0].message) && d.leads.length === 1, P + 'the edited message is approved, not sent');
  await g('send');
  log((await page.evaluate(() => window.__opened)).includes('https://www.instagram.com/danaokafor/'), P + 'opens their Instagram');
  await g('sent');
  log(/Nothing to do right now/.test(await t.text()), P + 'waits for a reply');
  await t.shot(label + '-4-waiting');
  await g('home');
  log(/Waiting for Dana to reply/.test(await t.text()), P + 'the home list says who it is waiting on');
  await t.age(4);
  log(/We haven't heard from Dana/.test(await t.text()), P + 'silence is noticed after the reminder', await t.text());
  await t.shot(label + '-5-quiet');
  await page.click('#guidePanel [data-g="open"]');
  await t.shot(label + '-6-chase');
  await g(ai ? 'write-ai' : 'write-starter');
  await page.waitForSelector('[data-keep^="message-"]');
  await g('approve'); await g('send'); await g('sent');
  d = await t.store();
  log(d.outbox.length === 2 && d.outbox[0].followUpOf === d.outbox[1].id && !!d.outbox[1].followUpClosedAt, P + 'the follow-up takes over the reminder');
  await g('replied');
  log((await t.store()).leads[0].stage === 'replied', P + 'a reply moves the lead on');
  await t.shot(label + '-7-replied');
  await g('answer-starter');
  await page.waitForSelector('[data-keep^="message-"]');
  await g('approve');
  log((await t.store()).outbox[0].status === 'draft', P + 'a message with gaps cannot be approved');
  await page.fill('[data-keep^="message-"]', 'Would Tuesday at 3 or Wednesday at 10 suit you?');
  await g('approve'); await g('send'); await g('sent'); await g('replied');
  await page.evaluate(() => {
    const el = document.querySelector('[data-keep="meet-at"]');
    const dt = new Date(Date.now() + 2 * 86400000);
    el.value = new Date(dt - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.fill('[data-keep="meet-where"]', 'Zoom');
  await g('meet-save');
  const cal = await page.getAttribute('#guideBody a[href*="calendar.google.com"]', 'href');
  log(/dates=\d{8}T\d{6}Z\/\d{8}T\d{6}Z/.test(cal || ''), P + 'the booked call can go in the calendar', cal);
  await t.shot(label + '-8-booked');
  log(t.errors.length === 0, P + 'no page errors', t.errors.join(' | '));
  const wide = await page.evaluate(() => document.getElementById('guidePanel').scrollWidth - document.getElementById('guidePanel').clientWidth);
  log(wide <= 0, P + 'nothing runs off the side', String(wide));
  await t.ctx.close();
}

async function filesAndPosts(browser) {
  const t = await open(browser, { viewport: { width: 1440, height: 900 } }, true, 'light');
  const { page, g } = t;
  await page.click('#guideFab');
  const upload = (name, body) => page.setInputFiles('#guideFile', { name, mimeType: 'text/csv', buffer: Buffer.from(body) });
  await upload('people.csv', 'name,handle,platform\nAda,@ada,Instagram\nTunde,@tunde,X\nAda again,@ada,Instagram');
  await page.waitForSelector('[data-keep="offer"]');
  let d = await t.store();
  log(d.leads.length === 2 && d.leadLists.length === 1 && d.goals[0].kind === 'list', 'Files: a list of people is added straight away, without repeats');
  await page.fill('[data-keep="avatar"]', 'studio owners');
  await page.fill('[data-keep="offer"]', '5 free clips');
  await g('offer-save');
  log(/2 messages are ready/.test(await t.text()), 'Files: today\'s messages are ready');
  await g('go-queue');
  await page.waitForTimeout(700);
  log(await page.locator('.dm-row').count() === 2 && await page.locator('#guidePanel').isVisible(), 'Files: opens the queue with the guide still beside it');
  await t.shot('files-queue');
  await g('home');
  await upload('x.csv', 'Post id,Date,Post text,Impressions,Likes\n123,2026-12-01,Hello world this is a post,900,12');
  await page.waitForTimeout(300);
  log(/1 post read/.test(await t.text()) && (await t.store()).postStats.length === 1, 'Files: X numbers are read straight away', await t.text());
  await g('finish'); await g('home');
  await upload('notes.pdf', 'x');
  log((await t.store()).goals.length === 2, 'Files: a file it cannot use is refused');
  await upload('post.txt', 'We opened a second studio today, come and see it.');
  await page.waitForSelector('[data-g="draft-keep"]');
  await g('draft-keep');
  log((await t.store()).drafts[0].status === 'keep', 'Posts: the chosen draft is kept');
  await g('posted');
  log(/That's done/.test(await t.text()), 'Posts: marking it posted finishes the goal');
  await g('home');
  // AI answer that names an address the person never typed
  await page.fill('[data-keep="goal"]', 'book a call with Dana Okafor');
  await g('start');
  await page.waitForSelector('[data-keep="who-name"]');
  log(!JSON.stringify((await t.store()).goals).includes('made@up.com'), 'AI: a made-up address is dropped');
  log(t.errors.length === 0, 'Files: no page errors', t.errors.join(' | '));
  await t.ctx.close();
}

async function talk(browser, label, opts, ai, theme) {
  const t = await open(browser, opts, ai, theme);
  const { page, g } = t;
  const P = label + ': ';
  const ask = async (key, act, q) => {
    await page.fill(`[data-keep="${key}"]`, q);
    await g(act);
    await page.waitForFunction(() => { const n = document.querySelectorAll('.guide-turn').length; return n && !document.querySelector('.is-thinking'); });
  };
  const last = () => page.locator('.guide-turn').last().innerText();
  await page.click('#guideFab');
  await page.waitForTimeout(500);
  await ask('goal', 'start', 'how do I add a client?');
  log(/New client/.test(await last()), P + 'answers a question', await last());
  await t.shot(label + '-1-answer');
  await page.locator('.guide-turn [data-g="chat-go"]').last().click();
  await page.waitForTimeout(1100);
  const spot = await page.evaluate(() => {
    const b = document.getElementById('addClientBtn'); const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { tab: document.documentElement.dataset.tab, seen: !!top && (top === b || b.contains(top)) };
  });
  log(spot.tab === 'clients' && spot.seen, P + 'takes them to the right button, in plain view', JSON.stringify(spot));
  await t.shot(label + '-2-shown');
  if (!await page.locator('#guidePanel').isVisible()) { await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(500); await page.click('#guideFab'); await page.waitForTimeout(500); }
  if (ai) {
    await ask('goal', 'start', 'what about nonsense?');
    log(!/sent it for you/.test(await last()), P + 'an unreadable answer is replaced', await last());
    await ask('goal', 'start', 'what is madeup?');
    log(!/fake@nowhere/.test(await last()), P + 'a made-up address is never shown', await last());
    await ask('goal', 'start', 'how should I begin?');
    log(/Start with one person/.test(await last()) && await page.locator('.guide-turn').last().locator('[data-g="chat-go"]').count() === 0, P + 'an unknown place gets no button');
    await page.locator('.guide-turn').last().locator('[data-g="chat-goal"]').click();
  } else {
    await page.fill('[data-keep="goal"]', 'Book a call with Dana Okafor on Instagram');
    await g('start');
  }
  await page.waitForSelector('[data-keep="who-contact"]');
  log(await page.locator('.guide-turn').count() === 0, P + 'a goal starts with a clean chat');
  await page.fill('[data-keep="who-contact"]', '@danaokafor');
  await ask('ask', 'ask', 'what do I do here?');
  log(await page.inputValue('[data-keep="who-contact"]') === '@danaokafor', P + 'asking keeps what was typed in the step');
  await g('who-save');
  await g(ai ? 'write-ai' : 'write-starter');
  await page.waitForSelector('[data-keep^="message-"]');
  await page.fill('[data-keep^="message-"]', 'Up for a quick call?');
  await g('approve'); await g('send'); await g('sent');
  await ask('ask', 'ask', "She said she's busy, what now?");
  await t.shot(label + '-3-step');
  await page.locator('.guide-turn [data-g="replied"]').last().click();
  log((await t.store()).leads[0].stage === 'replied', P + 'the answer can move the step on');
  if (ai) {
    await page.evaluate(() => { const real = window.fetch; window.fetch = (u, o) => (String(u).includes('/api/ai/run') ? Promise.reject(new Error('down')) : real(u, o)); });
    await ask('ask', 'ask', 'how do I connect Gmail?');
    log(/built-in help/.test(await last()) && /Connect Gmail/.test(await last()), P + 'help still works when the AI is down', await last());
  }
  const wide = await page.evaluate(() => document.getElementById('guidePanel').scrollWidth - document.getElementById('guidePanel').clientWidth);
  log(wide <= 0 && t.errors.length === 0, P + 'no errors, nothing off the side', t.errors.join(' | '));
  await t.ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
  try {
    await bookACall(browser, 'desktop-ai', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }, true, 'light');
    await bookACall(browser, 'phone-noai', phone, false, 'ash');
    await filesAndPosts(browser);
    await talk(browser, 'talk-phone', phone, true, 'ash');
    await talk(browser, 'talk-desktop-noai', { viewport: { width: 1440, height: 900 } }, false, 'light');
  } catch (e) { log(false, 'Run stopped', String(e).slice(0, 700)); }
  await browser.close();
  console.log(failed ? `\n${failed} failed` : '\nAll guide checks passed');
  process.exit(failed ? 1 : 0);
})();
