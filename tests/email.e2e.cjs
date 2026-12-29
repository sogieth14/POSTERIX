// Posterix email outreach checks (needs Playwright). Start `node server.js`, then: node tests/email.e2e.cjs http://localhost:8080
const { chromium } = require('playwright');
const { autoAnswer, setAnswers } = require('./questions.cjs');
const BASE = process.argv[2] || 'http://localhost:8080';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const errors = [];
  const opened = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await autoAnswer(page);
  await page.addInitScript(() => {
    window.__opened = [];
    window.open = (u) => { window.__opened.push(String(u)); return null; };
    // Record mailto navigations instead of leaving the page.
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href^="mailto:"]');
      if (a) { window.__opened.push(a.href); e.preventDefault(); }
    }, true);
  });
  await page.goto(BASE + '/posterix.html');
  await page.waitForTimeout(600);
  const D = () => page.evaluate(() => window.Posterix.getData());
  const tab = (name) => page.click(`.tab[data-tab="${name}"]:visible, .sb-item[data-sb-tab="${name}"]:visible`);

  // Lead with an email address.
  await tab('outreach');
  await page.click('#addLeadBtn');
  await page.fill('#leadNameInput', 'Dana Okafor');
  await page.fill('#leadHandleInput', 'dana@example.com');
  await page.fill('#leadPlatformInput', 'Email');
  await page.click('#saveLeadBtn');
  await page.click('#leadMessageBtn');
  await page.waitForTimeout(300);
  log(await page.inputValue('#outboxChannelSelect') === 'Email', 'Lead with email opens an Email message');
  log(await page.isVisible('#outboxSubjectInput'), 'Subject field shows for email');

  // Starter template fills the lead's first name.
  await page.selectOption('#outboxTemplateSelect', 'starter-intro-email');
  await page.waitForTimeout(150);
  const subject = await page.inputValue('#outboxSubjectInput');
  const body = await page.inputValue('#outboxMessageInput');
  log(subject === 'Quick idea for Dana', 'Template fills subject with first name', subject);
  log(body.startsWith('Hi Dana,'), 'Template fills body with first name');

  // Approving with unfilled [brackets] is blocked.
  await page.click('#saveOutboxApprovedBtn');
  let d = await D();
  log(d.outbox.length === 0, 'Approve blocked while template blanks are unfilled');

  await page.fill('#outboxMessageInput', 'Hi Dana,\n\nLoved your launch thread & the demo.\n\nThanks,\nSam');
  await page.selectOption('#outboxFollowUpSelect', '3');
  await page.click('#saveOutboxApprovedBtn');
  d = await D();
  const m = d.outbox[0];
  log(m && m.status === 'approved' && m.subject === 'Quick idea for Dana' && m.followUpDays === 3, 'Email saved approved with subject + follow-up', JSON.stringify(m && { s: m.status, sub: m.subject, f: m.followUpDays }));
  log(m && m.leadId === d.leads[0].id, 'Message is linked to the lead');

  // Card shows visible mail links with subject and body encoded.
  await tab('outbox');
  const card = page.locator(`#outboxList [data-outbox-id="${m.id}"]`);
  const mailHref = await card.locator('a[data-outbox-open="mail"]').getAttribute('href');
  log(!!mailHref && mailHref.startsWith('mailto:dana@example.com?subject=Quick%20idea%20for%20Dana&body=Hi%20Dana'), 'Mail app link is there with subject and body', mailHref);
  log(mailHref.includes('%26'), 'Ampersand in body is encoded');
  const gmail = await card.locator('a', { hasText: 'Gmail' }).getAttribute('href');
  log(gmail.includes('mail.google.com') && gmail.includes('su=Quick%20idea'), 'Gmail compose link present');

  // On a computer, Start sending opens a Gmail draft, never the system mail app.
  await card.locator('[data-outbox-action="start-send"]').click();
  await page.waitForTimeout(200);
  const op = await page.evaluate(() => window.__opened);
  log(op.length === 1 && op[0].startsWith('https://mail.google.com/mail/?view=cm') && op[0].includes('to=dana%40example.com&su=Quick%20idea%20for%20Dana&body=Hi%20Dana') && op[0].includes('%26'), 'Start sending opens a filled-in Gmail draft', op.join(' | '));

  // Phones and iPads keep the mail app. A Windows laptop with a touch screen is still a computer.
  for (const [name, userAgent, points, want] of [
    ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15', 5, 'mailto:'],
    ['iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 5, 'mailto:'],
    ['Android', 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Mobile', 5, 'mailto:'],
    ['Windows touch laptop', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 10, 'https://mail.google.com/']
  ]) {
    const c = await browser.newContext({ userAgent });
    await c.addInitScript((n) => Object.defineProperty(navigator, 'maxTouchPoints', { get: () => n }), points);
    const p = await c.newPage();
    // The standalone sender page, with its queue answered here.
    await p.route('**/api/send-queue**', (r) => r.fulfill({ json: { items: [{ id: 'q1', status: 'approved', channel: 'Email', recipient: 'dana@example.com', subject: 'Hi & hello', message: 'Body' }] } }));
    await p.goto(BASE + '/sender.html?key=test-key');
    const href = await p.locator('.queue-actions a').getAttribute('href');
    log(href.startsWith(want) && href.includes('Hi%20%26%20hello'), 'Sender page on ' + name + ' opens ' + want, href);
    await c.close();
  }

  // Mark sent: lead moves to warm, follow-up not due yet.
  await page.locator(`#outboxList [data-outbox-id="${m.id}"] [data-outbox-action="sent"]`).click();
  d = await D();
  log(d.outbox[0].status === 'sent' && d.leads[0].stage === 'warm', 'Mark sent moves a new lead to warm', d.leads[0].stage);
  await page.locator(`#outboxList [data-outbox-id="${m.id}"]`, { hasText: 'if no reply' }).waitFor({ timeout: 3000 }).catch(() => {}); // the button celebrates first, then the card redraws
  log(await page.locator(`#outboxList [data-outbox-id="${m.id}"]`).textContent().then((t) => t.includes('if no reply')), 'Sent card shows when to follow up');

  // Pretend 4 days passed: follow-up becomes due.
  await page.evaluate((id) => {
    const data = window.Posterix.getData();
    const item = data.outbox.find((x) => x.id === id);
    item.sentAt = new Date(Date.now() - 4 * 864e5).toISOString();
    window.Posterix.setData ? window.Posterix.setData(data) : null;
  }, m.id);
  const hasSet = await page.evaluate(() => typeof window.Posterix.setData === 'function');
  if (!hasSet) {
    await page.evaluate((id) => {
      const raw = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /posterix/i.test(k) && localStorage.getItem(k).includes(id))));
      raw.outbox.find((x) => x.id === id).sentAt = new Date(Date.now() - 4 * 864e5).toISOString();
      localStorage.setItem(Object.keys(localStorage).find((k) => /posterix/i.test(k) && localStorage.getItem(k).includes(id)), JSON.stringify(raw));
    }, m.id);
    await page.reload();
    await page.waitForTimeout(600);
    await tab('outbox');
  }
  await page.selectOption('#outboxStatusFilter', 'followup');
  await page.waitForTimeout(200);
  const dueText = await page.textContent('#outboxList');
  log(dueText.includes('Follow-up due') && dueText.includes('Dana'), 'Follow-ups due filter shows the overdue email');

  // Write follow-up: Re: subject, follow-up template, linked to parent.
  await page.locator(`#outboxList [data-outbox-id="${m.id}"] [data-outbox-action="follow-up"]`).click();
  await page.waitForTimeout(200);
  log(await page.inputValue('#outboxSubjectInput') === 'Re: Quick idea for Dana', 'Follow-up keeps the thread subject');
  const fbody = await page.inputValue('#outboxMessageInput');
  log(fbody.startsWith('Hi Dana,') && fbody.includes('bumping'), 'Follow-up template filled');
  await page.fill('#outboxMessageInput', fbody.replace('[Your name]', 'Sam'));
  await page.click('#saveOutboxApprovedBtn');
  d = await D();
  const fu = d.outbox.find((x) => x.followUpOf === m.id);
  const parent = d.outbox.find((x) => x.id === m.id);
  log(fu && fu.followUpStep === 1 && fu.status === 'approved', 'Follow-up saved as step 1');
  log(parent.followUpClosedAt && !(await page.evaluate(() => 0)), 'Original stops reminding once the follow-up exists');

  // Got a reply moves the lead to Replied.
  await page.selectOption('#outboxStatusFilter', 'all');
  await page.locator(`#outboxList [data-outbox-id="${fu.id}"] [data-outbox-action="start-send"]`).click();
  await page.locator(`#outboxList [data-outbox-id="${fu.id}"] [data-outbox-action="sent"]`).click();
  await page.locator(`#outboxList [data-outbox-id="${fu.id}"] [data-outbox-action="replied"]`).click();
  d = await D();
  log(d.leads[0].stage === 'replied' && d.outbox.find((x) => x.id === fu.id).repliedAt, 'Got a reply moves the lead to Replied');

  // Save a custom template and reuse it.
  await page.click('#newOutboxBtn');
  await page.selectOption('#outboxChannelSelect', 'Email');
  await page.fill('#outboxSubjectInput', 'Hello {first_name}');
  await page.fill('#outboxMessageInput', 'Hey {first_name}, saw {handle}.');
  await setAnswers(page, { text: 'My intro' });
  await page.click('#saveOutboxTemplateBtn');
  d = await D();
  log(d.templates.length === 1 && d.templates[0].name === 'My intro' && d.templates[0].subject === 'Hello {first_name}', 'Save as template');
  await page.fill('#outboxRecipientInput', 'dana@example.com');
  await page.fill('#outboxMessageInput', '');
  await page.selectOption('#outboxTemplateSelect', d.templates[0].id);
  await page.waitForTimeout(150);
  log(await page.inputValue('#outboxMessageInput') === 'Hey Dana, saw dana@example.com.', 'Saved template finds the lead by email and fills it', await page.inputValue('#outboxMessageInput'));

  // Email without an address is refused.
  await page.fill('#outboxRecipientInput', 'Dana');
  await page.click('#saveOutboxDraftBtn');
  d = await D();
  log(d.outbox.length === 2, 'Email draft without an address is refused');

  log(errors.length === 0, 'No page errors', errors.join(' | '));
  await browser.close();
  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
