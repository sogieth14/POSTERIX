// The private client link in real browsers: the agency's app in one, the client's page in another (needs Playwright).
//   PORT=8083 node server.js &
//   node tests/client-link.e2e.cjs http://localhost:8083 [folder for screenshots]
const { chromium } = require('playwright');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:8083';
const SHOTS = process.argv[3] || '';
const KEY = 'client-e2e-' + Date.now();
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail ? ' :: ' + detail : '')); };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => { p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); }); };
  const shot = (p, name, o) => (SHOTS ? p.screenshot({ path: path.join(SHOTS, name + '.png'), ...o }) : null);

  const app = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
  watch(app);
  const D = () => app.evaluate(() => window.Posterix.getData());
  const tab = (name) => app.click(`.tab[data-tab="${name}"]:visible, .sb-item[data-sb-tab="${name}"]:visible`);
  const post = (n, clientId, content, date) => ({ id: 'd' + n, clientId, content, status: 'keep', scheduledDate: date || '', createdAt: `2026-12-2${n % 2}T0${n}:00:00.000Z`, updatedAt: '2026-12-21T09:00:00.000Z' });
  const now = '2026-12-21T09:00:00.000Z';
  const seed = {
    clients: [{ id: 'c1', name: 'Marlow Coffee', voiceProfile: 'SECRET-VOICE', createdAt: now, updatedAt: now }, { id: 'c2', name: 'SECRET-CLIENT', createdAt: now, updatedAt: now }],
    leads: [{ id: 'l1', name: 'SECRET-LEAD', createdAt: now, updatedAt: now }],
    drafts: [
      post(1, 'c1', 'We roast on Tuesdays, so the bag you open on Friday is three days old.\n\nThat is the whole trick.', '2026-12-23'),
      post(2, 'c1', 'Three things we stopped doing this year:\n\n1. Flavoured beans\n2. Plastic lids\n3. Opening before the ovens are warm', '2026-12-27'),
      post(3, 'c1', 'Our Peckham shop turns five in January. Bring the oldest loyalty card you can find.', ''),
      post(4, 'c1', 'SECRET-UNSENT', ''),
      { ...post(5, 'c1', 'New on the shelf: a washed Ethiopian that tastes like apricot jam on toast.', ''), publishedAt: '2026-12-18T09:00:00.000Z', posts: [{ status: 'published', platform: 'bluesky', url: 'https://bsky.app/profile/x/post/1', at: '2026-12-18T09:00:00.000Z', stats: { likes: 41, comments: 6, shares: 9 } }] }
    ],
    reports: [{ id: 'w1', clientId: 'c1', from: '2026-12-14', to: '2026-12-20', text: 'Your post about the Ethiopian beans did best this week. People asked where to buy it, so next week starts with a post that answers that.', status: 'approved', createdAt: now, updatedAt: now }]
  };
  await fetch(`${BASE}/api/data?key=${KEY}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: seed }) });

  await app.goto(BASE + '/posterix.html');
  await app.waitForTimeout(600);
  await tab('accounts');
  await app.fill('#syncWorkspaceInput', KEY);
  await app.click('#saveSyncSettingsBtn');
  await app.waitForFunction(() => window.Posterix.getData().clients.length === 2, null, { timeout: 10000 });

  // Agency: make the link
  await tab('clients');
  await app.click('.client-card[data-client-id="c1"]');
  await app.click('#shareClientBtn');
  await app.waitForSelector('#clientLinkUrl');
  const url = await app.inputValue('#clientLinkUrl');
  log(/\/client\.html#[a-f0-9]{48}$/.test(url), 'Agency creates a private link', url);
  await app.click('[data-link-act="copy"]');
  log((await app.evaluate(() => navigator.clipboard.readText())) === url, 'Copy link copies it');

  // Agency: name, logo, results
  await app.fill('#agencyNameInput', 'North Studio');
  await app.setInputFiles('#agencyLogoInput', path.join(__dirname, '..', 'icon-192.png'));
  await app.waitForSelector('#agencyLogoPreview:not([hidden])');
  await app.click('#saveAgencyBtn');
  await app.waitForTimeout(500);
  await app.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text', 'Followers\t4,820\t4,512\nViews\t38.4k\t29,100\nReplies\t212\t240');
    document.querySelector('#resultRows input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  log((await app.$$('#resultRows .result-row')).length === 3, 'Results paste in from a spreadsheet');
  await app.fill('#resultNote', 'Short posts about how you work keep beating product shots.');
  await app.click('#saveResultBtn');
  const saved = (await D()).clientResults[0];
  log(saved && saved.numbers[1].value === 38400 && saved.numbers[0].previous === 4512, 'Results are saved with the right numbers', JSON.stringify(saved));
  await app.evaluate(() => document.getElementById('clientLinkPanel').scrollIntoView());
  await app.waitForTimeout(4000);
  if (SHOTS) await (await app.$('#clientLinkPanel')).screenshot({ path: path.join(SHOTS, 'app-link.png') });

  // Agency: send three posts
  await tab('drafts');
  for (const id of ['d1', 'd2', 'd3']) await app.click(`[data-action="client-send"][data-id="${id}"]`);
  await app.waitForTimeout(2500);

  // Agency: see what the client sees, without being able to answer for them
  await tab('clients');
  await app.click('.client-card[data-client-id="c1"]');
  const [peek] = await Promise.all([app.context().waitForEvent('page'), app.click('#previewClientBtn')]);
  watch(peek);
  await peek.waitForSelector('#approveBtn');
  log(/this is what Marlow Coffee sees/.test(await peek.textContent('#previewBar')) && await peek.isDisabled('#approveBtn') && await peek.isDisabled('#askBtn'), 'Preview shows the client\'s page with answering switched off');
  log((await (await fetch(`${BASE}/api/client/links?key=${KEY}`)).json()).links.c1.lastSeenAt === '', 'A preview does not count as the client opening it');
  await shot(peek, 'app-preview');
  await peek.close();
  await app.evaluate(() => window.scrollTo(0, 0));
  await app.waitForTimeout(300);
  await shot(app, 'app-client-buttons');
  await tab('drafts');

  // Client: phone, no account
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  watch(phone);
  const requested = [];
  phone.on('request', (r) => requested.push(r.url()));
  await phone.goto(url);
  await phone.waitForSelector('#approveBtn');
  log(!requested.some((u) => u.includes(url.split('#')[1])), 'The secret is never part of a requested address');
  log((await phone.textContent('#headline')) === '3 posts are waiting for your yes', 'Client sees three posts waiting', await phone.textContent('#headline'));
  log(!/SECRET/.test(await phone.content()), 'Nothing private is on the page');
  log((await phone.textContent('#agencyName')) === 'North Studio' && await phone.isVisible('#agencyLogo'), 'Agency name and logo show');
  log(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No sideways scrolling on a phone');
  const small = await phone.$$eval('button, input, summary', (els) => els.filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.textContent || e.id));
  log(!small.length, 'Everything to tap is at least 44px tall', small.join(', '));
  await phone.fill('#nameInput', 'Dana');
  await shot(phone, 'client-phone');
  await phone.click('#approveBtn');
  await phone.waitForSelector('.stamp');
  await phone.waitForTimeout(300);
  await shot(phone, 'client-phone-stamp');
  await phone.waitForFunction(() => /^2 posts/.test(document.getElementById('headline').textContent));
  await phone.click('#askBtn');
  await phone.click('#sendNote');
  log(await phone.isVisible('.problem'), 'Asking for changes needs a note');
  await phone.fill('#noteInput', 'Take out the bit about lids. <img src=x onerror=alert(1)>');
  await shot(phone, 'client-phone-changes');
  await phone.click('#sendNote');
  await phone.waitForFunction(() => /^One post/.test(document.getElementById('headline').textContent));

  // Desktop view of the same page
  const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  watch(desk);
  await desk.goto(url);
  await desk.waitForSelector('#approveBtn');
  await desk.waitForTimeout(400);
  await shot(desk, 'client-desktop', { fullPage: true });
  await desk.emulateMedia({ colorScheme: 'dark' });
  await shot(desk, 'client-desktop-dark', { fullPage: true });

  // Agency: answers arrive on their own
  await app.waitForFunction(() => window.Posterix.getData().approvals.filter((a) => a.answeredAt).length === 2, null, { timeout: 20000 });
  const text = await app.textContent('#draftsList');
  log(/Approved by Dana/.test(text) && /Dana asked for changes/.test(text), 'Answers appear on the agency\'s drafts');
  log((await app.$$('#draftsList img')).length === 0, 'A note with HTML in it stays text');
  await app.waitForTimeout(500);
  if (SHOTS) await (await app.$('#draftsList')).screenshot({ path: path.join(SHOTS, 'app-drafts.png') });

  // Client changes their mind
  await phone.click('.row .link:text("Change my answer")');
  await phone.waitForSelector('#approveBtn');
  log((await phone.textContent('#headline')) === 'Change your answer', 'Client can change an answer');
  await phone.click('#approveBtn');
  await phone.waitForFunction(() => /^One post/.test(document.getElementById('headline').textContent));

  // Offline: the stamp comes off and the post stays
  await phone.context().setOffline(true);
  await phone.click('#approveBtn');
  await phone.waitForSelector('.problem:visible');
  log(!(await phone.$('.stamp')) && !(await phone.isDisabled('#approveBtn')), 'With no connection the answer is not shown as saved');
  await phone.context().setOffline(false);

  // Post taken back while the client is looking at it
  await app.click('[data-action="client-withdraw"][data-id="d3"]');
  await app.waitForTimeout(2500);
  await phone.click('#approveBtn');
  await phone.waitForFunction(() => document.getElementById('headline').textContent === 'You are all caught up');
  log(/updated this post/.test(await phone.textContent('#subline')), 'A post taken back cannot be approved', await phone.textContent('#subline'));
  await phone.reload();
  await phone.waitForSelector('#record section');
  await shot(phone, 'client-phone-done', { fullPage: true });

  // Replace, then turn off
  await tab('clients');
  await app.click('.client-card[data-client-id="c1"]');
  await app.waitForSelector('[data-link-act="reset"]');
  await app.click('[data-link-act="reset"]');
  await app.click('[data-link-act="reset-yes"]');
  await app.waitForFunction((old) => document.getElementById('clientLinkUrl')?.value && document.getElementById('clientLinkUrl').value !== old, url);
  const url2 = await app.inputValue('#clientLinkUrl');
  await phone.reload();
  await phone.waitForFunction(() => document.getElementById('closedTitle').textContent === 'This link is not active');
  log(true, 'The replaced link stops working');
  await shot(phone, 'client-closed');
  await phone.goto(url2);
  await phone.waitForFunction(() => !document.getElementById('page').hidden);
  await app.click('[data-link-act="revoke"]');
  await app.click('[data-link-act="revoke-yes"]');
  await app.waitForSelector('[data-link-act="create"]');
  await phone.reload();
  await phone.waitForFunction(() => document.getElementById('closedTitle').textContent === 'This link is not active');
  log(true, 'Turning the link off closes the page');

  // App at phone size
  await app.setViewportSize({ width: 390, height: 844 });
  await app.waitForTimeout(400);
  log(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Link controls fit a phone');
  if (SHOTS) await (await app.$('#clientLinkPanel')).screenshot({ path: path.join(SHOTS, 'app-link-phone.png') });

  log(!errors.length, 'No script or security-policy errors', errors.join(' | '));
  await browser.close();
  console.log(failed ? failed + ' failed' : 'All passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
