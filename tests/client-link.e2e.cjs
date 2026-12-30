// The private client link in real browsers: the agency's app in one, the client's page in another (needs Playwright).
//   PORT=8083 node server.js &
//   node tests/client-link.e2e.cjs http://localhost:8083 [folder for screenshots]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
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
    leads: [
      { id: 'l1', name: 'SECRET-LEAD', createdAt: now, updatedAt: now },
      { id: 'l2', listId: 'g1', name: 'Ada Bell', company: 'Bell Bikes', platform: 'Instagram', handle: 'SECRET-HANDLE', email: 'secret@mail.test', notes: 'SECRET-NOTE', dmDraft: 'SECRET-DM', stage: 'replied', createdAt: now, updatedAt: now },
      { id: 'l3', listId: 'g1', name: 'Cal Dow', company: 'Dow Interiors', platform: 'LinkedIn', stage: 'warm', createdAt: now, updatedAt: now },
      { id: 'l4', listId: 'g1', name: 'SECRET-NEW', stage: 'new', createdAt: now, updatedAt: now },
      { id: 'l5', listId: 'g2', name: 'SECRET-AGENCY-LEAD', stage: 'replied', createdAt: now, updatedAt: now }
    ],
    leadLists: [{ id: 'g1', name: 'Wholesale shops', createdAt: now, updatedAt: now }, { id: 'g2', name: 'Our own prospects', createdAt: now, updatedAt: now }],
    outbox: [['o1', 'l2', 'sent', 'Hi Ada, would your riders like a proper coffee while they wait for a repair?'], ['o2', 'l2', 'draft', 'SECRET-UNSENT-DM'], ['o3', 'l3', 'sent', 'Hi Cal, we roast for three studios on your street. Can I drop a bag in?'], ['o4', 'l5', 'sent', 'SECRET-AGENCY-DM']].map(([id, leadId, status, message]) => ({ id, leadId, status, message, channel: 'Instagram DM', recipient: 'SECRET-HANDLE', sentAt: status === 'sent' ? new Date(Date.now() - 2 * 864e5).toISOString() : '', repliedAt: id === 'o1' ? new Date(Date.now() - 864e5).toISOString() : '', createdAt: now, updatedAt: now })),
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

  // Accounts from the results dashboard: one of the client's own, one competitor.
  const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(__dirname, '..', 'posterix-data-~results_' + KEY + '_c1.json'), JSON.stringify({
    profiles: [{ id: 'x1', kind: 'own', platform: 'linkedin', handle: 'marlow' }, { id: 'x3', kind: 'own', platform: 'facebook', handle: 'marlow' }, { id: 'x2', kind: 'competitor', platform: 'linkedin', handle: 'SECRET-RIVAL' }],
    followers: { x1: { [daysAgo(28)]: 2200, [daysAgo(12)]: 2280, [daysAgo(1)]: 2415 }, x3: { [daysAgo(28)]: 5200, [daysAgo(1)]: 5120 }, x2: { [daysAgo(1)]: 9 } },
    // A busy account: its posts are only known for the last nine days.
    cover: { x1: { from: daysAgo(9), to: daysAgo(0) } },
    posts: { x1: [2, 4, 6].map((n) => ({ id: 'p' + n, at: new Date(Date.now() - n * 864e5).toISOString(), text: 'Post ' + n, likes: 10 * n, views: 900 })) }
  }));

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
  log((await phone.textContent('#view h1')) === '3 posts are waiting for your yes', 'Client sees three posts waiting', await phone.textContent('#view h1'));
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
  await phone.waitForFunction(() => /^2 posts/.test(document.querySelector('#view h1').textContent));
  await phone.click('#askBtn');
  await phone.click('#sendNote');
  log(await phone.isVisible('.problem'), 'Asking for changes needs a note');
  await phone.fill('textarea[id^="f-note-"]', 'Take out the bit about lids. <img src=x onerror=alert(1)>');
  await shot(phone, 'client-phone-changes');
  await phone.click('#sendNote');
  await phone.waitForFunction(() => /^One post/.test(document.querySelector('#view h1').textContent));

  // Desktop view of the same page
  const desk = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  watch(desk);
  await desk.goto(url);
  await desk.waitForSelector('#approveBtn');
  await desk.waitForTimeout(400);
  await shot(desk, 'client-desktop', { fullPage: true });
  await desk.emulateMedia({ colorScheme: 'dark' });
  await shot(desk, 'client-desktop-dark', { fullPage: true });

  // Client: comment without deciding, ask for a post with a photo, look at the other pages
  await phone.fill('textarea[id^="f-comment-"]', 'Could this one go out in the morning?');
  await phone.click('.sheet .say button');
  await phone.waitForSelector('.sheet .said .is-me');
  log(/^One post/.test(await phone.textContent('#view h1')), 'A comment does not answer the post');
  await phone.click('[data-tab="requests"]');
  await phone.setInputFiles('#filePick', path.join(__dirname, '..', 'icon-512.png'));
  await phone.waitForSelector('.file:has-text("ready to send")');
  await phone.fill('#f-wish', 'Can we do a post about the cardamom bun?');
  await phone.click('[data-key="when-day"]');
  await phone.click('.when .cal-day:not(:disabled):not(.is-out) >> nth=-1');
  await shot(phone, 'client-phone-request', { fullPage: true });
  await phone.click('#sendWish');
  await phone.waitForSelector('.request:has-text("cardamom bun")');
  log(/icon-512\.jpg/.test(await phone.textContent('.request')) && /Needed by/.test(await phone.textContent('.request')), 'A request goes out with its photo and day', await phone.textContent('.request'));
  await phone.click('[data-tab="calendar"]');
  log((await phone.$$('.cal-main .cal-day.has-any')).length > 0, 'The calendar shows the client\'s posts');
  await phone.click('[data-tab="results"]');
  await phone.waitForSelector('.chart svg');
  const seenText = await phone.textContent('#view');
  log(/LinkedIn/.test(seenText) && !/SECRET/.test(seenText), 'Results compare the client\'s own accounts and leave competitors out');
  log(/Posts are only known since [\w ]+ for LinkedIn/.test(seenText) && /Part of 30 days/.test(seenText), 'A busy account says from when its posts are known');
  log(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Results fit a phone');
  await shot(phone, 'client-phone-results', { fullPage: true });
  await phone.evaluate(() => { window.print = () => { window.printed = document.title; }; });
  await phone.click('#reportBtn');
  await phone.click('#savePdf');
  log(/^Marlow Coffee \d{4}-/.test(await phone.evaluate(() => window.printed)), 'The report opens and saves under the client\'s name');
  await phone.click('#reportDialog [aria-label="Close"]');
  await phone.click('[data-tab="posts"]');

  // Agency: the request and the comment arrive, with the photo
  await tab('clients');
  await app.waitForSelector('.inbox-item:has-text("cardamom bun") img', { timeout: 20000 });
  await app.waitForFunction(() => [...document.querySelectorAll('.inbox-files img')].every((i) => i.naturalWidth > 0));
  log(/commented on a post/.test(await app.textContent('#clientInboxBody')), 'Requests, comments and photos reach the agency');
  await app.evaluate(() => window.scrollTo(0, 0));
  await shot(app, 'app-inbox');
  await app.fill('.inbox-item:has-text("morning") [data-client-reply]', 'Yes, moved to 8am.');
  await app.click('.inbox-item:has-text("morning") [data-inbox="reply"]');
  await app.click('.inbox-item:has-text("cardamom bun") [data-inbox="draft"]');
  await app.waitForTimeout(600);
  const made = (await D()).drafts.find((d) => /cardamom/.test(d.content));
  log(!!made && made.clientId === 'c1' && /^\d{4}-/.test(made.scheduledDate), 'A request becomes a draft with its day');
  await app.keyboard.press('Escape');
  await app.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  await app.waitForTimeout(3000);
  await phone.reload();
  await phone.waitForSelector('.said li:not(.is-me)');
  log(/moved to 8am/.test(await phone.textContent('.sheet')), 'The reply shows on the client\'s page');
  await phone.click('[data-tab="requests"]');
  log(/Being made/.test(await phone.textContent('.request')), 'The client sees the request is being made');
  await phone.click('[data-tab="posts"]');
  await tab('drafts');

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
  log((await phone.textContent('#view h1')) === 'Change your answer', 'Client can change an answer');
  await phone.click('#approveBtn');
  await phone.waitForFunction(() => /^One post/.test(document.querySelector('#view h1').textContent));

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
  await phone.waitForFunction(() => document.querySelector('#view h1').textContent === 'You are all caught up');
  log(/updated this post/.test(await phone.textContent('.greet-sub')), 'A post taken back cannot be approved', await phone.textContent('.greet-sub'));
  await phone.reload();
  await phone.waitForSelector('.rows .row');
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

  // From the top bar, on any screen
  await app.evaluate(() => { const el = document.getElementById('globalClientSelect'); el.value = ''; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await tab('today');
  await app.click('#clientPageBtn');
  log(/Marlow Coffee/.test(await app.innerText('.mn-list')), 'With no active client the top bar asks whose page');
  await app.click('.mn-item:has-text("Marlow Coffee")');
  await app.waitForSelector('.mn-item:has-text("Share a page with Marlow Coffee")');
  await app.waitForTimeout(400);
  await shot(app, 'app-top-menu');
  await app.click('.mn-item:has-text("Share a page")');
  await app.waitForSelector('dialog.ask');
  await app.waitForTimeout(500);
  await shot(app, 'app-top-ready');
  await app.click('.ask-yes');
  await app.waitForTimeout(400);
  const topUrl = await app.evaluate(() => navigator.clipboard.readText());
  await phone.goto('about:blank');
  await phone.goto(topUrl);
  await phone.waitForFunction(() => !document.getElementById('page').hidden);
  log(topUrl !== url2, 'The top bar makes a link, copies it, and the client can open it');
  await app.click('#clientPageBtn');
  const [look] = await Promise.all([app.context().waitForEvent('page'), app.click('.mn-item:has-text("See what Marlow Coffee sees")')]);
  await look.waitForSelector('#previewBar:visible');
  log(/this is what Marlow Coffee sees/.test(await look.textContent('#previewBar')), 'The top bar opens what the client sees');
  await look.close();
  await app.click('#clientPageBtn');
  await app.click('.mn-item:has-text("Link settings")');
  await app.waitForSelector('#clientLinkUrl:visible');
  log(await app.inputValue('#clientLinkUrl') === topUrl, 'Link settings opens the same link in Clients');

  // Outreach on the client's page: off, totals only, or the outreach itself
  const clientSees = async (settled) => {
    await phone.goto('about:blank');
    await phone.goto(topUrl);
    await phone.waitForFunction(() => !document.getElementById('page').hidden);
    await phone.click('[data-tab="results"]:visible');
    await phone.waitForTimeout(settled || 300);
    return phone.innerText('body');
  };
  const pickShow = (show) => app.click(`#clientOutreachBody [data-show="${show}"]`);
  const settle = () => app.waitForFunction(() => !document.querySelector('#clientOutreachBody [aria-busy="true"]'));
  await app.waitForSelector('#clientOutreachBody [data-show="off"][aria-pressed="true"]');
  log(!/Outreach|Ada Bell/.test(await clientSees()), 'Outreach starts off');
  await pickShow('totals');
  await settle();
  log(/Tick/.test(await app.innerText('#clientOutreachBody')) && !/Outreach/.test(await clientSees()), 'With no list ticked nothing shows, and the app says so');
  await app.check('#clientOutreachBody input[value="g1"]');
  await settle();
  let sees = await clientSees();
  log(/People contacted\s*2/i.test(sees.replace(/\n/g, ' ')) && !/Ada|Hi Cal|Bell Bikes/.test(sees), 'Totals only shows numbers and no names', sees);
  await phone.locator('#outreachCard').scrollIntoViewIfNeeded();
  await shot(phone, 'client-outreach-totals');
  await pickShow('full');
  await app.waitForSelector('dialog.ask');
  await app.waitForTimeout(400);
  await shot(app, 'app-outreach-ask');
  await app.click('.ask-no');
  await app.waitForTimeout(300);
  log(await app.getAttribute('#clientOutreachBody [data-show="totals"]', 'aria-pressed') === 'true' && !/Ada/.test(await clientSees()), 'Saying no keeps names off the page');
  await pickShow('full');
  await app.click('.ask-yes');
  await app.waitForSelector('#clientOutreachBody [data-show="full"][aria-pressed="true"]');
  await settle();
  await app.locator('#clientOutreachBody').scrollIntoViewIfNeeded();
  await shot(app, 'app-outreach');
  sees = await clientSees();
  log(/Ada Bell/.test(sees) && /Bell Bikes/.test(sees) && /Replied/.test(sees), 'The outreach itself shows who was contacted', sees);
  await phone.click('.person summary');
  log(await phone.isVisible('text=proper coffee while they wait'), 'Opening a person shows the message sent', await phone.$eval('#outreachCard', (e) => e.outerHTML.slice(0, 1500)));
  const all = await D();
  await fetch(`${BASE}/api/data?key=${KEY}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { ...all, leads: all.leads.map((l) => (l.id === 'l3' ? { ...l, stage: 'won', updatedAt: new Date().toISOString() } : l)) } }) });
  await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await phone.waitForSelector('text=Said yes >> nth=1');
  log(await phone.isVisible('text=proper coffee while they wait'), 'A person stays open when the page brings in something new');
  log(!/SECRET|secret@/.test(await phone.evaluate(() => document.documentElement.innerHTML)), 'Nothing private is on the page with outreach on');
  await phone.locator('#outreachCard').scrollIntoViewIfNeeded();
  await shot(phone, 'client-outreach-full');
  await phone.setViewportSize({ width: 1280, height: 900 });
  await phone.waitForTimeout(300);
  await phone.locator('#outreachCard').scrollIntoViewIfNeeded();
  await shot(phone, 'client-outreach-wide');
  await phone.setViewportSize({ width: 390, height: 844 });
  log(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The outreach card fits a phone');
  await app.reload();
  await app.waitForTimeout(800);
  await tab('clients');
  await app.click('.client-card[data-client-id="c1"]');
  await app.waitForSelector('#clientOutreachBody [data-show="full"][aria-pressed="true"]');
  log(await app.isChecked('#clientOutreachBody input[value="g1"]') && !(await app.isChecked('#clientOutreachBody input[value="g2"]')), 'The choice is still there after a reload');
  await app.click('.client-card[data-client-id="c2"]');
  await app.waitForSelector('#clientOutreachBody [data-show="off"][aria-pressed="true"]');
  await pickShow('totals');
  await settle();
  log(await app.isDisabled('#clientOutreachBody input[value="g1"]') && /Marlow Coffee/.test(await app.innerText('#clientOutreachBody')), 'A list that belongs to another client cannot be ticked');
  await pickShow('off');
  await settle();
  await app.click('.client-card[data-client-id="c1"]');
  await app.waitForSelector('#clientOutreachBody [data-show="full"][aria-pressed="true"]');
  await app.route('**/api/client/outreach*', (x) => x.abort());
  await pickShow('off');
  await settle();
  log(await app.getAttribute('#clientOutreachBody [data-show="full"]', 'aria-pressed') === 'true', 'If saving fails, the switch shows what is really on');
  await app.unroute('**/api/client/outreach*');
  await pickShow('off');
  await settle();
  sees = await clientSees();
  log(!/Outreach|Ada Bell/.test(sees), 'Switching it off takes it off the page');

  // App at phone size
  await app.setViewportSize({ width: 390, height: 844 });
  await app.waitForTimeout(600);   // the sidebar slides away first
  await tab('today');
  await app.waitForTimeout(500);
  await app.click('#headMoreBtn');
  await app.waitForSelector('.mn-item:has-text("See what Marlow Coffee sees")');
  await app.waitForTimeout(500);
  await shot(app, 'app-top-phone');
  await app.click('.mn-item:has-text("Copy link for Marlow Coffee")');
  await app.waitForTimeout(500);
  log(!(await app.isVisible('#clientPageBtn')) && (await app.evaluate(() => navigator.clipboard.readText())) === topUrl, 'On a phone the same actions are under More');
  // Off again, so sharing from the client sheet has to make the link.
  await fetch(`${BASE}/api/client/revoke?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: 'c1' }) });
  await tab('clients').catch(() => app.evaluate(() => document.querySelector('.tab[data-tab="clients"]').click()));
  await app.setViewportSize({ width: 390, height: 844 });
  await app.waitForTimeout(400);
  await app.click('.client-card[data-client-id="c1"]');
  await app.waitForSelector('#shareClientBtn:visible');
  await app.waitForTimeout(600);
  await app.click('#shareClientBtn');
  await app.waitForSelector('#clientLinkPanel [data-link-act="copy"]:visible');
  await app.waitForTimeout(600);
  log(await app.evaluate(() => {
    const box = document.getElementById('clientLinkPanel');
    const shown = [...box.querySelectorAll('button, input, select')].filter((el) => el.offsetWidth > 2 && !el.matches('.pk-native'));
    const link = document.getElementById('clientLinkUrl').getBoundingClientRect();
    return shown.length > 3 && link.top > 60 && link.bottom < innerHeight && document.documentElement.scrollWidth <= innerWidth
      && shown.every((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; });
  }), 'Sharing works from the client sheet on a phone, and its controls fit');
  await shot(app, 'app-link-phone');

  log(!errors.length, 'No script or security-policy errors', errors.join(' | '));
  await browser.close();
  console.log(failed ? failed + ' failed' : 'All passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
