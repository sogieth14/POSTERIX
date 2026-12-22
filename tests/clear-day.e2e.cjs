// Clear your day in a real browser, on phone and desktop, against a mock AI (needs Playwright).
//   node tests/mock-anthropic.cjs 9191 &
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://localhost:9191 PORT=8083 node server.js &
//   node tests/clear-day.e2e.cjs http://localhost:8083 [folder for screenshots]
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8083';
const SHOTS = process.argv[3] || '';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail && !ok ? ' :: ' + detail : '')); };
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();

function seed() {
  const now = Date.now();
  const d = new Date(now);
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * DAY;
  const old = iso(now - 5 * DAY);
  return {
    clients: [{ id: 'c1', name: 'Glow Studio', goal: 'More bookings', voiceProfile: 'Short. Dry. Honest.', createdAt: old, updatedAt: old }],
    leads: [{ id: 'l1', name: 'Dana Okafor', handle: '@danaglow', platform: 'Instagram', stage: 'warm', createdAt: old, updatedAt: old }],
    outbox: [
      { id: 'm1', leadId: 'l1', recipient: '@danaglow', channel: 'Instagram DM', message: 'Hey Dana! Congrats on the second studio. Want 5 free clips from your last live to test?', status: 'sent', sentAt: iso(now - 4 * DAY), followUpDays: 3, createdAt: old, updatedAt: old },
      { id: 'm2', recipient: 'Ife <ife@example.com>', channel: 'Email', subject: '', message: 'Hi Ife, here is the plan we talked about.', status: 'draft', createdAt: iso(now - DAY), updatedAt: iso(now - DAY) }
    ],
    drafts: [
      { id: 'd1', clientId: 'c1', content: 'One', status: 'keep', publishedAt: iso(monday - 3 * DAY), posts: [{ platform: 'threads', stats: { views: 1000, likes: 60 } }], createdAt: old, updatedAt: old },
      { id: 'd2', clientId: 'c1', content: 'Two', status: 'keep', publishedAt: iso(monday - 2 * DAY), posts: [{ platform: 'threads', stats: { views: 840, likes: 36 } }], createdAt: old, updatedAt: old },
      { id: 'd3', clientId: 'c1', content: 'Three', status: 'keep', createdAt: old, updatedAt: old }
    ]
  };
}

async function run(browser, label, options, theme) {
  const key = 'clear-' + label + '-' + Date.now();
  await fetch(BASE + '/api/data?key=' + key, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: seed() }) });
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(([k, t]) => {
    if (!localStorage.getItem('posterix_settings')) {
      localStorage.setItem('posterix_settings', JSON.stringify({ workspaceKey: k, syncUrl: '', syncEnabled: true }));
      localStorage.setItem('posterix-theme', t);
    }
  }, [key, theme]);
  const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: SHOTS + '/' + label + '-' + name + '.png' }); } };
  const server = async () => (await (await fetch(BASE + '/api/data?key=' + key)).json()).data;
  const top = page.locator('#cdStack .cd-card.is-top');
  const left = () => page.locator('#cdCount').textContent();
  const settle = () => page.waitForTimeout(500);
  const answer = async (which) => { await page.click('.cd-actions [data-cd="' + which + '"]'); await settle(); };

  await page.goto(BASE + '/posterix.html');
  await page.waitForFunction(() => Posterix.getData().clients.length === 1 && !document.getElementById('prepRow').hidden, null, { timeout: 15000 });
  log(true, label + ': the day card loads with the AI switch');
  log(!(await server()).drafts.some((d) => d.preparedBy), label + ': nothing is prepared before someone says yes');

  // Turn it on through the question card (last in the stack).
  await page.locator('[data-clear-day]:visible').first().click();
  await page.waitForSelector('#clearDay[open]');
  while (await top.getAttribute('data-kind') !== 'setup') await answer('no');
  await shot('0-question');
  log(/Google|Anthropic/.test(await top.textContent()), label + ': the question says where the text goes');
  await answer('yes');
  await page.waitForFunction(() => { const d = Posterix.getData(); return d.reports.length === 1 && d.drafts.filter((x) => x.preparedBy === 'ai').length === 2 && d.outbox.some((m) => m.preparedBy === 'ai'); }, null, { timeout: 20000 });
  log(true, label + ': follow-up, posts and report arrive in the open stack');
  let d = await server();
  log(d.outbox.every((m) => m.status !== 'approved') && d.reports[0].status === 'review', label + ': AI approved nothing by itself');
  await page.click('#clearDay .cd-icon-btn');
  await page.evaluate(() => localStorage.removeItem('posterix-needs-snoozed'));
  await page.reload();
  await page.waitForFunction(() => !document.getElementById('prepRow').hidden, null, { timeout: 15000 });
  await page.waitForTimeout(600);
  if (SHOTS) { await page.locator('#needsYou').scrollIntoViewIfNeeded(); await shot('1-today'); }

  await page.locator('[data-clear-day]:visible').first().click();
  await settle();
  log(await left() === '5 left', label + ': five things wait', await left());
  log(await top.getAttribute('data-kind') === 'followup' && /You wrote: Hey Dana/.test(await top.textContent()), label + ': the follow-up shows what was sent before');
  await shot('2-followup');

  // Swipe right for yes.
  const box = await top.boundingBox();
  const y = box.y + 60;
  const swipe = async (dx) => {
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(box.x + box.width / 2 + (dx * i) / 8, y);
  };
  await swipe(60);
  await page.waitForTimeout(400); // a slow, short drag is not an answer
  await page.mouse.up();
  await settle();
  log(await left() === '5 left', label + ': a short drag springs back', await left());
  await swipe(box.width * 0.45);
  await shot('3-swipe');
  await page.mouse.up();
  await settle();
  log(await left() === '4 left', label + ': swiping right is a yes', await left());
  const state = () => page.evaluate(() => Posterix.getData());
  d = await state();
  log(d.outbox.find((m) => m.id === 'ai_fu_m1').status === 'approved' && !!d.outbox.find((m) => m.id === 'm1').followUpClosedAt, label + ': the follow-up is approved, not sent, and takes over the reminder');

  // Undo, then yes again.
  await page.click('#cdUndo');
  await settle();
  d = await state();
  log(await left() === '5 left' && d.outbox.find((m) => m.id === 'ai_fu_m1').status === 'draft' && !d.outbox.find((m) => m.id === 'm1').followUpClosedAt, label + ': undo brings it back');
  await answer('yes');

  // Email with no subject asks for one first.
  await answer('yes');
  log(await page.locator('#cdEditSubject').isVisible(), label + ': an email without a subject opens for editing');
  await page.fill('#cdEditSubject', 'The plan');
  await page.click('.cd-actions [data-cd="yes"]');
  await settle();
  await answer('yes');
  log((await state()).outbox.find((m) => m.id === 'm2').status === 'approved', label + ': then a yes approves it');

  // Posts: rewrite one, turn one down.
  log(await top.getAttribute('data-kind') === 'post', label + ': posts come next');
  await shot('4-post');
  await page.click('[data-cd="edit"]');
  await page.click('[data-cd-chip="Shorter"]');
  await page.waitForFunction(() => /Rewritten/.test(document.getElementById('cdSay').textContent));
  await shot('5-edit');
  await page.click('.cd-actions [data-cd="yes"]');
  await settle();
  log(await page.locator('#cdStack .is-top .cd-text').textContent() === 'Nobody books the cheapest facial. They book the one they trust.', label + ': AI rewrite is saved on the card');
  await answer('yes');
  await page.click('[data-cd="drop"]');
  await settle();
  d = await state();
  log(d.drafts.filter((x) => x.preparedBy === 'ai').map((x) => x.status).sort().join() === 'keep,skip', label + ': one post kept, one turned down');

  log(await top.getAttribute('data-kind') === 'report' && /1840 views/.test(await top.textContent()), label + ': the weekly report shows the counted numbers');
  await shot('6-report');
  await answer('yes');
  await page.waitForSelector('#clearDay.is-clear');
  log(/4 approved, 1 turned down/.test(await page.locator('#cdDoneSub').textContent()), label + ': the day is clear', await page.locator('#cdDoneSub').textContent());
  await page.waitForTimeout(1000);
  await shot('7-clear');
  d = await state();
  log(d.outbox.filter((m) => m.status === 'sent').length === 1 && d.outbox.every((m) => m.status !== 'sending'), label + ': nothing was sent');
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  log(fits, label + ': nothing spills sideways');
  await page.click('[data-cd-go="sender"]');
  log(!(await page.locator('#clearDay').isVisible()) && await page.locator('#tab-sender').isVisible(), label + ': the button leads to the messages to send');
  log(errors.length === 0, label + ': no page errors', errors.join(' | '));
  await ctx.close();
}

// The approval loop: a yes sends the post to the client, their answer comes back as a card.
async function loop(browser) {
  const key = 'clear-loop-' + Date.now();
  const at = iso(Date.now() - DAY);
  const call = async (path, body) => (await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  await call('/api/data?key=' + key, { data: { clients: [{ id: 'c1', name: 'Marlow Coffee', createdAt: at, updatedAt: at }], drafts: [{ id: 'd1', clientId: 'c1', content: 'We roast on Tuesdays, so Friday bags are three days old.', status: 'review', createdAt: at, updatedAt: at }] } });
  const made = await call('/api/client/create?key=' + key, { clientId: 'c1' });
  const token = (JSON.stringify(made).match(/[a-f0-9]{48}/) || [''])[0];
  const page = await (await browser.newContext({ ...devices['iPhone 15'], defaultBrowserType: undefined })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((k) => {
    localStorage.setItem('posterix_settings', JSON.stringify({ workspaceKey: k, syncUrl: '', syncEnabled: true }));
    localStorage.setItem('posterix-prep-asked:' + k, '1'); // the AI question has its own test above
  }, key);
  await page.goto(BASE + '/posterix.html');
  await page.waitForFunction(() => Posterix.getData().drafts.length === 1, null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  const top = page.locator('#cdStack .cd-card.is-top');
  const waiting = async (id) => { for (let i = 0; i < 20; i += 1) { const a = ((await call('/api/data?key=' + key)).data.approvals || []).filter((x) => x.state === 'waiting' && x.id !== id)[0]; if (a) return a; await page.waitForTimeout(300); } return null; };
  await page.locator('[data-clear-day]:visible, #greetReviewBtn:visible').first().click();
  await page.waitForTimeout(500);
  log(/send to client/.test(await page.locator('#cdYesLabel').textContent()), 'loop: the yes button says it goes to the client', await page.locator('#cdYesLabel').textContent());
  await page.click('.cd-actions [data-cd="yes"]');
  const first = await waiting('');
  log(!!first && first.content.startsWith('We roast'), 'loop: a yes puts the post on the client page');
  await call('/api/client/answer', { token, approvalId: first.id, state: 'changes', note: 'Can it mention the Peckham shop?', by: 'Rosa' });
  await page.waitForSelector('.cd-card[data-tone="changes"]', { timeout: 25000 });
  log(/Rosa wrote: Can it mention the Peckham shop/.test(await top.textContent()), 'loop: their words come back as a card while the stack is open');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/loop-1-change.png' }); }
  await page.click('.cd-actions [data-cd="yes"]');
  await page.fill('#cdEditText', 'We roast on Tuesdays in Peckham, so Friday bags are three days old.');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/loop-2-fix.png' });
  await page.click('.cd-actions [data-cd="yes"]');
  const second = await waiting(first.id);
  log(!!second && /in Peckham/.test(second.content), 'loop: the fix goes back to the client');
  await call('/api/client/answer', { token, approvalId: second.id, state: 'approved', by: 'Rosa' });
  await page.waitForSelector('.cd-card[data-tone="good"]', { timeout: 25000 });
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/loop-3-yes.png' }); }
  await page.click('.cd-actions [data-cd="yes"]');
  await page.waitForTimeout(600);
  const d = await page.evaluate(() => Posterix.getData());
  log(d.approvals.every((a) => a.handledAt) && d.drafts[0].status === 'keep', 'loop: their yes is noted and the post is kept');

  // What the client writes on their page lands in the stack too.
  await call('/api/client/send', { token, kind: 'request', text: 'A post about the new decaf', by: 'Rosa' });
  await page.waitForSelector('.cd-card.is-top[data-kind="client"]', { timeout: 25000 });
  log(/new decaf/.test(await top.textContent()) && /Start the post/.test(await page.locator('#cdYesLabel').textContent()), 'loop: a client request comes in as a card');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/loop-4-request.png' }); }
  await page.click('.cd-actions [data-cd="yes"]');
  await page.waitForTimeout(600);
  const afterStart = await page.evaluate(() => Posterix.getData());
  log(afterStart.drafts.some((x) => /new decaf/.test(x.content) && x.status === 'edit') && afterStart.clientMessages[0].handledAt, 'loop: a yes starts the post in Drafts');
  await call('/api/client/send', { token, kind: 'comment', approvalId: second.id, text: 'Love this one. When does it go out?', by: 'Rosa' });
  await page.waitForSelector('.cd-card.is-top[data-kind="client"]', { timeout: 25000 });
  await page.click('.cd-actions [data-cd="yes"]');
  await page.fill('#cdEditText', 'Friday morning.');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/loop-5-reply.png' });
  await page.click('.cd-actions [data-cd="yes"]');
  await page.waitForTimeout(600);
  const said = await page.evaluate(() => Posterix.getData().clientMessages);
  log(said.some((m) => m.from === 'team' && m.text === 'Friday morning.') && said.every((m) => m.handledAt), 'loop: a reply goes to the client page and clears the card');
  log(errors.length === 0, 'loop: no page errors', errors.join(' | '));
}

(async () => {
  const browser = await chromium.launch();
  await run(browser, 'desktop', { viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 }, 'ash');
  await run(browser, 'phone', { ...devices['iPhone 15'], defaultBrowserType: undefined }, 'light');
  await loop(browser);
  await browser.close();
  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
