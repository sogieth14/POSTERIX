// Built-in AI in the app, against a mock Claude API (needs Playwright).
//   node tests/mock-anthropic.cjs 9191 &
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://localhost:9191 PORT=8082 node server.js &
//   node tests/ai.e2e.cjs http://localhost:8082
const { chromium } = require('playwright');
const { autoAnswer } = require('./questions.cjs');
const BASE = process.argv[2] || 'http://localhost:8082';
const KEY = 'ai-e2e-' + Date.now();
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await autoAnswer(page);
  ctx.on('page', (p) => p.close());
  await page.addInitScript((key) => {
    if (!localStorage.getItem('posterix_settings')) {
      localStorage.setItem('posterix_settings', JSON.stringify({ workspaceKey: key, syncUrl: '', syncEnabled: true }));
    }
  }, KEY);
  await page.goto(BASE + '/posterix.html');
  await page.waitForFunction(() => document.body.classList.contains('ai-on'), null, { timeout: 15000 }).catch(() => {});
  log(await page.evaluate(() => document.body.classList.contains('ai-on')), 'AI shows as switched on');

  // Opener in today's queue
  await page.click('.tab[data-tab="outreach"]:visible, .sb-item[data-sb-tab="outreach"]:visible');
  await page.click('#emptyAddLeadListBtn');
  await page.fill('#listNameInput', 'Studios');
  await page.fill('#listOfferInput', '5 free clips');
  await page.click('#saveLeadListBtn');
  await page.click('#listImportBtn');
  await page.fill('#listImportInput', 'name,handle,platform,signal\nDana Okafor,@dana,Instagram,you opened a second studio');
  await page.click('#leadImportReadBtn');
  await page.click('#leadImportSaveBtn');
  await page.locator('.dm-row [data-queue-action="ai"]').first().click();
  await page.waitForFunction(() => /Congrats on the second studio/.test(document.querySelector('.dm-message')?.value || ''), null, { timeout: 15000 }).catch(() => {});
  log(/Congrats on the second studio/.test(await page.locator('.dm-message').first().inputValue()), 'Write with AI fills the opener');

  // Reply coach
  await page.locator('.dm-row [data-queue-action="sent"]').first().click();
  await page.locator('[data-lead-id]').first().click();
  await page.fill('#leadReplyInput', 'Sounds good, send them over!');
  await page.click('#leadReplyBtn');
  await page.waitForFunction(() => /^Interested/.test(document.getElementById('leadReplyOutput').value), null, { timeout: 15000 }).catch(() => {});
  log(/^Interested/.test(await page.inputValue('#leadReplyOutput')), 'Reply coach labels the reply and drafts the next message');
  await page.click('#leadReplyUseBtn');
  await page.waitForTimeout(300);
  log(/send the 5 clips/.test(await page.inputValue('#outboxMessageInput')), 'Use in a message opens the composer with the draft');

  // Campaign brief + caption
  await page.click('.tab[data-tab="campaigns"]:visible, .sb-item[data-sb-tab="campaigns"]:visible');
  await page.click('#addCampaignBtn');
  await page.selectOption('#campaignTypeInput', 'ugc');
  await page.fill('#campaignNameInput', 'Glow UGC');
  await page.click('#campaignBriefAiBtn');
  await page.waitForFunction(() => /Key message/.test(document.getElementById('campaignBriefInput').value), null, { timeout: 15000 }).catch(() => {});
  log(/Key message/.test(await page.inputValue('#campaignBriefInput')), 'Draft with AI fills the brief');
  await page.click('#saveCampaignBtn');
  await page.click('#addCampaignItemBtn');
  await page.locator('.campaign-item [data-item-ai]').first().click();
  await page.waitForSelector('.campaign-item-caption textarea', { timeout: 15000 }).catch(() => {});
  const caption = await page.locator('.campaign-item-caption textarea').first().inputValue().catch(() => '');
  log(/^Hook:/.test(caption), 'AI caption is added to the item and saved', caption.split('\n')[0]);
  await page.reload();
  await page.waitForTimeout(800);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('posterix_data')).campaignItems.some((i) => /^Hook:/.test(i.caption)));
  log(kept, 'Caption is still there after reload');

  log(errors.length === 0, 'No page errors', errors.join(' | '));
  await browser.close();
  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
