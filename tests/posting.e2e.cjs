// Posterix posting + stats in the real app (works with logins off, or on via POSTERIX_EMAIL_LINK_DEV=1), against stand-in Zernio/Bluesky (needs Playwright).
//   node tests/mock-social.cjs 9191 &
//   ZERNIO_API_KEY=zk_test POSTERIX_ZERNIO_MOCK_BASE=http://localhost:9191 POSTERIX_BSKY_MOCK_BASE=http://localhost:9191 \
//     PORT=8082 node server.js &
//   node tests/posting.e2e.cjs http://localhost:8082
const { chromium } = require('playwright');
const { autoAnswer, askedTexts } = require('./questions.cjs');
const fs = require('fs');
const os = require('os');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:8082';
const SHOTS = process.argv[3] || '';
const KEY = 'posting-e2e-' + Date.now();
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await autoAnswer(page);
  await page.goto(BASE + '/posterix.html');
  await page.waitForTimeout(600);
  const D = () => page.evaluate(() => window.Posterix.getData());
  const tab = (name) => page.click(`.tab[data-tab="${name}"]:visible, .sb-item[data-sb-tab="${name}"]:visible`);

  const logins = await page.isVisible('#authGate.is-open');
  if (logins) {
    // Real logins on: sign in with a test email link; the person's own workspace opens.
    await page.fill('#authEmailInput', 'poster@agency.test');
    await page.click('#authEmailBtn');
    await page.waitForSelector('#authDevLink', { timeout: 8000 });
    await page.click('#authDevLink');
    await page.click('button[type=submit]');
    await page.waitForURL(/posterix\.html/, { timeout: 8000 });
    await page.waitForTimeout(2500);
    log(!(await page.isVisible('#authGate.is-open')), 'Signed in with real logins');
  }
  await tab('accounts');
  if (!logins) {
    await page.fill('#syncWorkspaceInput', KEY);
    await page.click('#saveSyncSettingsBtn');
  }
  await page.waitForTimeout(1500);
  log(await page.isVisible('#postingConnect'), 'Posting card shows connect options once sync is on');
  const xOption = await page.$eval('#postingPlatformSelect option[value="twitter"]', (o) => ({ disabled: o.disabled, text: o.textContent }));
  log(xOption.disabled && /off/.test(xOption.text), 'X is shown as off because it costs money', xOption.text);

  // Bluesky
  await page.fill('#blueskyHandleInput', 'agency.bsky.social');
  await page.fill('#blueskyPasswordInput', 'abcd-efgh-ijkl-mnop');
  await page.click('#postingConnectBtn');
  await page.waitForTimeout(900);
  log((await page.textContent('#postingAccounts')).includes('@agency.bsky.social'), 'Bluesky account listed after connecting');

  // Threads through Zernio (mock consent approves straight away)
  await page.selectOption('#postingPlatformSelect', 'threads');
  await page.click('#postingConnectBtn');
  await page.waitForURL(/posterix\.html/, { timeout: 10000 });
  await page.waitForTimeout(1800);
  log(!page.url().includes('social='), 'Return URL is cleaned up', page.url());
  log((await page.textContent('#postingAccounts')).includes('@threads_user'), 'Threads account listed after Zernio sign-in');
  log((await page.textContent('#postingPill')) === '2 connected', 'Pill shows 2 connected');
  if (SHOTS) await page.locator('#postingCard').screenshot({ path: path.join(SHOTS, 'posting-card.png') });

  // Draft -> Post
  await tab('drafts');
  await page.fill('#draftResultsInput', 'Posterix posts for real now. Try it https://posterix.app');
  await page.click('#saveDraftsBtn');
  await page.waitForTimeout(500);
  await page.click('[data-action="publish-open"]');
  const targets = await page.$$eval('.publish-target input', (els) => els.map((e) => ({ checked: e.checked, disabled: e.disabled })));
  log(targets.length === 2 && targets.every((t) => t.checked), 'Publish panel lists both accounts, ticked');
  if (SHOTS) { await page.waitForTimeout(1500); await page.locator('.draft-card').first().screenshot({ path: path.join(SHOTS, 'publish-panel.png') }); }
  await page.click('[data-action="publish-go"]');
  await page.waitForTimeout(2500);
  log((await askedTexts(page)).some((m) => m.includes('Post this now?') && m.includes('Bluesky') && m.includes('Threads')), 'Asks to confirm, naming every destination');
  let d = await D();
  const draft = d.drafts[0];
  log(draft.posts && draft.posts.length === 2 && draft.posts.every((p) => p.status === 'published'), 'Draft records both posts', JSON.stringify(draft.posts));
  log((await page.textContent('.draft-posting')).includes('View post'), 'Draft card links to the live posts');

  // Stats
  await page.click('[data-action="stats"]');
  await page.waitForTimeout(1800);
  const statsText = await page.textContent('.draft-posting');
  log(statsText.includes('12 likes') && statsText.includes('1.2k impressions'), 'Stats show on the draft', statsText);

  // Free X stats via X's export
  const csv = [
    'Post id,Date,Post text,Post Link,Impressions,Likes,Engagements,Bookmarks,Shares,New follows,Replies,Reposts,Profile visits,Detail Expands,URL Clicks,Hashtag Clicks,Permalink Clicks',
    '1870000000000000001,"Thu, Dec 18, 2026","Posterix posts for real now. Try it https://t.co/abc",https://x.com/agency/status/1870000000000000001,"12,400",310,880,12,4,9,21,33,40,100,55,0,7',
    '1870000000000000002,"Wed, Dec 17, 2026","Something posted by hand, not in Posterix",https://x.com/agency/status/1870000000000000002,500,5,20,0,0,0,1,1,2,3,0,0,1'
  ].join('\n');
  const file = path.join(os.tmpdir(), 'x-export-' + Date.now() + '.csv');
  fs.writeFileSync(file, csv);
  await tab('accounts');
  await page.setInputFiles('#xAnalyticsFile', file);
  await page.waitForTimeout(800);
  log((await page.textContent('#xImportMeta')).includes('2 X posts') && (await page.textContent('#xImportMeta')).includes('13k impressions'), 'X export summary', await page.textContent('#xImportMeta'));
  d = await D();
  log(d.drafts[0].xStats && d.drafts[0].xStats.impressions === 12400, 'X export row matched to its draft by its opening words');
  log(d.postStats.length === 2, 'Every X row kept for reports');
  await tab('drafts');
  log((await page.textContent('.draft-posting')).includes('X, from your export'), 'Draft shows X numbers from the export');
  if (SHOTS) { await page.waitForTimeout(1500); await page.locator('.draft-card').first().screenshot({ path: path.join(SHOTS, 'draft-with-stats.png') }); }

  // Sync keeps it on another device
  await page.waitForTimeout(16000);
  const page2 = logins ? await ctx.newPage() : await browser.newPage();
  await page2.goto(BASE + '/posterix.html');
  if (logins) {
    await page2.evaluate(() => localStorage.removeItem('posterix_data'));
  } else {
    await page2.evaluate((k) => { localStorage.setItem('posterix_settings', JSON.stringify({ workspaceKey: k, syncUrl: '', syncEnabled: true })); }, KEY);
  }
  await page2.reload();
  await page2.waitForTimeout(2500);
  const d2 = await page2.evaluate(() => window.Posterix.getData());
  log(d2.drafts[0] && d2.drafts[0].posts.length === 2 && d2.drafts[0].xStats && d2.postStats.length === 2, 'Posts, stats and X export reach a second device');

  log(errors.length === 0, 'No page errors', errors.join(' | '));
  await browser.close();
  console.log(failed ? `\n${failed} failed` : '\nAll passed');
  process.exit(failed ? 1 : 0);
})();
