// Posterix Gmail sending checks against a mock Google (needs Playwright).
//   node tests/mock-google.cjs 9090 &
//   POSTERIX_AUTH=off GOOGLE_CLIENT_ID=test GOOGLE_CLIENT_SECRET=test POSTERIX_GOOGLE_MOCK_BASE=http://localhost:9090 \
//     POSTERIX_DAILY_EMAIL_CAP=2 PORT=8081 node server.js &
//   node tests/gmail.e2e.cjs http://localhost:8081 http://localhost:9090
const { chromium } = require('playwright');
const { autoAnswer } = require('./questions.cjs');
const BASE = process.argv[2] || 'http://localhost:8081';
const MOCK = process.argv[3] || 'http://localhost:9090';
const KEY = 'gmail-e2e-' + Date.now();
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); };
const getJson = async (u, init) => (await fetch(u, init)).json();

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await autoAnswer(page);
  await page.goto(BASE + '/posterix.html');
  await page.waitForTimeout(600);
  const D = () => page.evaluate(() => window.Posterix.getData());
  const tab = (name) => page.click(`.tab[data-tab="${name}"]:visible, .sb-item[data-sb-tab="${name}"]:visible`);

  await tab('accounts');
  await page.fill('#syncWorkspaceInput', KEY);
  await page.click('#saveSyncSettingsBtn');
  await page.waitForTimeout(1500);
  log(await page.isVisible('#connectGmailBtn'), 'Connect Gmail button shows once sync is on');

  // Connect (mock Google approves immediately).
  await page.click('#connectGmailBtn');
  await page.waitForURL(/posterix\.html/, { timeout: 10000 });
  await page.waitForTimeout(1800);
  log(!page.url().includes('gmail='), 'Return URL is cleaned up', page.url());
  log((await page.textContent('#gmailPill')) === 'Connected', 'Gmail shows Connected');
  log((await page.textContent('#gmailStatusText')).includes('me@agency.test'), 'Shows the connected address');
  const status = await getJson(BASE + '/api/google/status?key=' + KEY);
  log(status.connected && !('refreshToken' in status) && !JSON.stringify(status).includes('rt-1'), 'Status never exposes the Google token');

  // Lead + approved email.
  await tab('outreach');
  await page.click('#addLeadBtn');
  await page.fill('#leadNameInput', 'Dana Okafor');
  await page.fill('#leadHandleInput', 'dana@example.com');
  await page.fill('#leadPlatformInput', 'Email');
  await page.click('#saveLeadBtn');
  await page.click('#leadMessageBtn');
  await page.fill('#outboxSubjectInput', 'Quick idea for Dana — ünïcode');
  await page.fill('#outboxMessageInput', 'Hi Dana,\n\nOne idea for your launch.\n\nSam');
  await page.selectOption('#outboxFollowUpSelect', '3');
  await page.click('#saveOutboxApprovedBtn');
  let d = await D();
  const first = d.outbox[0];

  // Drafts cannot be sent through the API.
  await page.click('#newOutboxBtn');
  await page.selectOption('#outboxChannelSelect', 'Email');
  await page.fill('#outboxRecipientInput', 'x@example.com');
  await page.fill('#outboxMessageInput', 'draft only');
  await page.click('#saveOutboxDraftBtn');
  await page.click('#syncNowBtn').catch(() => {});
  await page.waitForTimeout(1200);
  d = await D();
  const draft = d.outbox.find((m) => m.status === 'draft');
  const draftTry = await getJson(BASE + '/api/email/send?key=' + KEY, { method: 'POST', body: JSON.stringify({ id: draft.id }) });
  log(draftTry.ok === false && draftTry.code === 'NOT_APPROVED', 'Server refuses to send an unapproved email', JSON.stringify(draftTry));

  await tab('outbox');
  const btn = page.locator(`#outboxList [data-outbox-id="${first.id}"] [data-outbox-action="gmail-send"]`);
  log(await btn.isVisible(), 'Send with Gmail button on the approved email');
  await btn.click();
  await page.waitForTimeout(2500);
  d = await D();
  let m1 = d.outbox.find((m) => m.id === first.id);
  log(m1.status === 'sent' && m1.sentVia === 'gmail' && m1.gmailThreadId, 'Email marked sent via Gmail', JSON.stringify({ s: m1.status, v: m1.sentVia, t: m1.gmailThreadId }));
  log(d.leads[0].stage === 'warm', 'Lead moves to warm after the first send');
  let sent = await getJson(MOCK + '/_sent');
  const raw = sent[0].raw;
  log(/^To: dana@example\.com$/m.test(raw) && /^From: me@agency\.test$/m.test(raw), 'Gmail got the right To and From');
  log(/^Subject: =\?UTF-8\?B\?/m.test(raw), 'Non-English subject is encoded');
  const bodyB64 = raw.split('\r\n\r\n')[1].replace(/\r\n/g, '');
  log(Buffer.from(bodyB64, 'base64').toString('utf8').includes('One idea for your launch.'), 'Body arrives intact');
  log((await page.textContent(`#outboxList [data-outbox-id="${first.id}"]`)).includes('Sent from me@agency.test'), 'Card shows who it was sent from');

  // Follow-up threads onto the first email.
  await page.locator(`#outboxList [data-outbox-id="${first.id}"] [data-outbox-action="follow-up"]`).click();
  await page.waitForTimeout(200);
  await page.fill('#outboxMessageInput', 'Hi Dana, bumping this. Sam');
  await page.click('#saveOutboxApprovedBtn');
  d = await D();
  const fu = d.outbox.find((m) => m.followUpOf === first.id);
  await page.locator(`#outboxList [data-outbox-id="${fu.id}"] [data-outbox-action="gmail-send"]`).click();
  await page.waitForTimeout(2500);
  sent = await getJson(MOCK + '/_sent');
  log(sent.length === 2 && sent[1].threadId === m1.gmailThreadId, 'Follow-up sent in the same Gmail thread');
  log(/^In-Reply-To: <m1@mail\.test>$/m.test(sent[1].raw), 'Follow-up carries In-Reply-To');

  // Daily cap (2 in this test).
  await page.click('#newOutboxBtn');
  await page.selectOption('#outboxChannelSelect', 'Email');
  await page.fill('#outboxRecipientInput', 'lee@example.com');
  await page.fill('#outboxSubjectInput', 'Hello');
  await page.fill('#outboxMessageInput', 'Third email');
  await page.click('#saveOutboxApprovedBtn');
  d = await D();
  const third = d.outbox.find((m) => m.message === 'Third email');
  await page.locator(`#outboxList [data-outbox-id="${third.id}"] [data-outbox-action="gmail-send"]`).click();
  await page.waitForTimeout(2500);
  d = await D();
  sent = await getJson(MOCK + '/_sent');
  log(sent.length === 2 && d.outbox.find((m) => m.id === third.id).status === 'approved', 'Daily cap stops the third send and keeps it approved');

  // Reply comes in on the thread.
  await getJson(MOCK + '/_reply?thread=' + encodeURIComponent(m1.gmailThreadId));
  await tab('accounts');
  await page.click('#checkRepliesBtn');
  await page.waitForTimeout(2500);
  d = await D();
  const fu2 = d.outbox.find((m) => m.id === fu.id);
  log(fu2.repliedAt && d.outbox.find((m) => m.id === first.id).repliedAt, 'Reply marks the follow-up and the original as replied');
  log(d.leads[0].stage === 'replied', 'Lead moves to Replied automatically');

  // Bounce
  const st = await getJson(BASE + '/api/google/status?key=' + KEY);
  log(st.sentToday === 2 && st.dailyCap === 2, 'Status counts sends today', JSON.stringify(st));

  // Disconnect
  await page.click('#disconnectGmailBtn');
  await page.waitForTimeout(1200);
  log((await page.textContent('#gmailPill')) === 'Not connected', 'Disconnect works');
  const after = await getJson(BASE + '/api/email/send?key=' + KEY, { method: 'POST', body: JSON.stringify({ id: third.id }) });
  log(after.code === 'NOT_CONNECTED', 'Sending after disconnect is refused');

  log(errors.length === 0, 'No page errors', errors.join(' | '));
  await browser.close();
  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
