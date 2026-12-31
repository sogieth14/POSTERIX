// Setup with Posty, from an empty workspace to the first post and DM, on desktop and phone (needs Playwright). Made-up people only.
//   node tests/mock-anthropic.cjs 9191 &
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://localhost:9191 PORT=8082 node server.js &   (with AI)
//   PORT=8083 node server.js &                                                                  (without)
//   node tests/start.e2e.cjs http://localhost:8082 http://localhost:8083 [screenshot folder] [desktop|phone]
const { chromium } = require('playwright');
const { autoAnswer } = require('./questions.cjs');
const AI = process.argv[2] || 'http://localhost:8082';
const PLAIN = process.argv[3] || 'http://localhost:8083';
const SHOTS = process.argv[4] || '';
const ONLY = process.argv[5] || '';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok ? ' :: ' + JSON.stringify(detail) : '')); };
const CSV = 'Name,Platform,Handle,Company,DM text\nNorthlight,X,@northlight_ex,Northlight,Hi Northlight team. Open to a quick chat?\nPebble Post,Instagram,pebblepost_ex,Pebble,Hi Pebble team. Open to a quick chat?';
const POSTS = 'Slow mornings, good coffee.\n\nWe opened late today. The croissants were worth it.';

async function run(browser, label, opts) {
  const errors = [];
  const open = async (base, seed) => {
    const c = await browser.newContext(opts);
    await c.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
    const p = await c.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('dialog', (d) => { errors.push('browser pop-up: ' + d.message()); d.accept(); });
    await autoAnswer(p);
    await p.addInitScript(([d, theme]) => {
      sessionStorage.setItem('px-intro-seen', '1');
      window.open = () => null;
      if (theme && !localStorage.getItem('posterix-theme')) localStorage.setItem('posterix-theme', theme);
      if (d && !localStorage.getItem('posterix_data')) {
        localStorage.setItem('posterix_settings', JSON.stringify({ workspaceKey: 'e2e-' + Math.random().toString(36).slice(2), syncEnabled: true }));
        localStorage.setItem('posterix_data', JSON.stringify(d));
      }
    }, [seed || null, label === 'phone' ? 'light' : '']);
    await p.goto(base + '/posterix.html');
    await p.waitForTimeout(1200);
    return p;
  };
  let p;
  const shot = async (name) => { if (SHOTS) { await p.waitForTimeout(1100); await p.screenshot({ path: `${SHOTS}/${label}-${name}.png` }); } };
  const data = () => p.evaluate(() => window.Posterix.getData());
  const report = () => p.evaluate(() => window.Posterix.onboarding());
  const seen = (sel) => p.locator(sel).first().isVisible();
  const say = () => p.locator("#setupSay").innerText({ timeout: 1000 });
  const title = () => p.locator('#setupTitle').innerText();
  const until = async (fn, want) => { for (let i = 0; i < 12; i += 1) { const v = await fn().catch(() => ''); if (want(v)) return v; await p.waitForTimeout(250); } return fn().catch(() => "(nothing said)"); };
  const press = async (act) => { // to the middle first: the phone's bottom bar covers the page's edge
    const b = p.locator(`#startCard [data-setup="${act}"]`);
    await b.evaluate((x) => x.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await b.click();
  };
  const go = (t) => p.evaluate((x) => document.querySelector(`.tab[data-tab="${x}"]`).click(), t);
  const step = () => p.locator('#setupBar').getAttribute('aria-label');
  const fits = () => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  // ----- running clients' accounts, with AI -----
  p = await open(AI);
  log(await title() === 'What do you mostly do?' && /step 2 of 6/.test(await step()), label + ': an empty workspace opens on the question', [await title(), await step()]);
  log(!(await seen('.kpi-row')) && !(await seen('.greet')) && !(await seen('#guideFab')), label + ': nothing else is on the page');
  await shot('2-ask');
  await p.click('[data-path="accounts"]');
  log(/just you/.test(await say()) && await seen('[data-team="solo"]'), label + ': then it asks about a team', await say());
  await shot('2b-team');
  await p.click('[data-team="team"]');
  log(await title() === 'Add your first client', label + ': then the first client', await title());
  await shot('3-client');
  await p.fill('#setupName', 'Bloom Coffee');
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.waitForTimeout(300);
  log(await p.inputValue('#setupName') === 'Bloom Coffee', label + ': a redraw keeps what is being typed');
  await p.fill('#setupHandle', '@bloomcoffee');
  await p.fill('#setupAbout', 'A small coffee shop in Leeds');
  await p.fill('#setupPosts', POSTS);
  await p.click('[data-setup-form="client"] button[type="submit"]');
  log(await until(say, (v) => /They sound warm, short and a little funny\. Right\?/.test(v)) && /Right\?/.test(await say()), label + ': Posty reads the posts and says how they sound', await say());
  await shot('3b-voice');
  await p.fill('#setupVoice', 'warm and dry');
  await p.click('[data-setup-form="voice"] button[type="submit"]');
  await until(say, (v) => /Here's a first post for Bloom Coffee/.test(v));
  let d = await data();
  log(d.clients[0].voiceSummary === 'warm and dry' && d.clients[0].handle === '@bloomcoffee' && d.clients[0].about.includes('Leeds'), label + ': the edited line is what is saved', d.clients[0]);
  log(/Here's a first post/.test(await say()) && await seen('.setup-form .need-ai') && d.drafts.length === 1 && d.drafts[0].status === 'review', label + ': Posty writes a first post, marked as his', [await say(), d.drafts]);
  await shot('4a-post');
  const text = await p.inputValue('[name="post"]');
  await p.fill('[name="post"]', text + '\nSee you at seven.');
  await p.click('[data-setup-form="post"] button[type="submit"]');
  await p.waitForTimeout(400);
  d = await data();
  log(d.drafts[0].status === 'keep' && /See you at seven/.test(d.drafts[0].content), label + ': keeping it saves the edit');
  log(await title() === 'Connect where you post' && await p.locator('#setupPosty .posty').getAttribute('data-pose') === 'megaphone', label + ': connecting is next, with the post waiting', await title());
  await shot('5-connect');
  await press('connect');
  await p.waitForTimeout(600);
  log(await seen('#setupBack') && /step 5 of 6/.test(await p.innerText('#setupBack')), label + ': leaving for Accounts leaves one way back');
  if (SHOTS) await p.waitForTimeout(1500); // the page glides to the form
  await shot('5b-way-back');
  await p.click('#setupBackBtn');
  await press('skip');
  log(await title() === "You're set up", label + ': Later goes to the last screen', await title());
  log(await p.getAttribute('.setup-night [role="switch"]', 'aria-checked') === 'false', label + ': nightly work is off until they switch it on');
  await shot('6-set');
  await press('night');
  await until(say, (v) => /Good night/.test(v));
  log(/Good night/.test(await say()) && await p.locator('#setupPosty .posty').getAttribute('data-pose') === 'sleeping', label + ': switched on, Posty signs off', await say());
  await p.waitForTimeout(1500);
  await shot('6b-good-night');
  log(/Invite your team/.test(await p.innerText('.setup-next')), label + ': someone with a team is offered the invite');
  await press('finish');
  log(!(await seen('#startCard')) && await seen('.kpi-row'), label + ': then Today is Today');
  const r = await report();
  log(r.first['saw-ask'] && r.first['post-kept'] && r.counts['post-edited'] === 1 && r.counts['voice-changed'] === 1 && r.counts['skip-connect'] === 1 && r.first['night-on'] && r.minutesToFirstValue !== null, label + ': the counts are there', r);
  await p.reload(); await p.waitForTimeout(1200);
  log(!(await seen('#startCard')), label + ': and setup stays closed');

  // ----- the next morning -----
  const night = await p.evaluate(() => {
    const day = 864e5, d = JSON.parse(localStorage.getItem('posterix_data'));
    const s = d.onboarding.find((x) => x.id === 'setup');
    s.startedAt = s.doneAt = new Date(Date.now() - day).toISOString();
    s.updatedAt = new Date(Date.now() + 1000).toISOString();
    localStorage.setItem('posterix_data', JSON.stringify(d));
    localStorage.setItem('posterix_pending_push', '1');
    return true;
  });
  await p.route('**/api/prepare/status*', (route) => route.fulfill({ json: { ok: true, configured: true, on: true, running: false, lastRunAt: new Date().toISOString(), made: { followups: 0, posts: 2, reports: 0 }, note: '', dueNow: false } }));
  await p.reload();
  const hello = await until(say, (v) => /I got 2 posts ready for you/.test(v));
  log(night && /I got 2 posts ready for you/.test(hello) && await p.locator('#setupPosty .posty').getAttribute('data-pose') === 'wave', label + ': the next morning Posty wakes up and hands over', hello);
  await shot('7-morning');
  await press('morning');
  await p.waitForTimeout(400);
  log(await p.evaluate(() => document.getElementById('clearDay').open), label + ': into Clear your day');
  const r2 = await report();
  log(r2.first['back-day-1'] && r2.first['clear-day-next-morning'], label + ': coming back is counted', r2.first);

  // ----- outreach, with AI: one person, an offer, a DM -----
  p = await open(AI);
  await p.click('[data-path="outreach"]');
  await p.click('[data-team="solo"]');
  log(/messaging people for/.test(await title()), label + ': the outreach path asks in its own words');
  await p.fill('#setupName', 'My Studio');
  await p.click('[data-setup-form="client"] button[type="submit"]');
  log(await title() === 'Who do you want to message?' && /First DM/.test(await p.innerText('.setup-stop.is-now')), label + ': and goes to people, not posts', await title());
  await shot('4b-people');
  await press('one');
  await p.fill('#startLeadName', 'Tomi Adeyemi');
  await p.fill('#startLeadHandle', '@tomibakes');
  await shot('4b-one');
  await p.click('[data-setup-form="lead"] button[type="submit"]');
  log(/offering Tomi/.test(await title()), label + ': Posty asks what is on offer', await title());
  await p.fill('#setupOffer', '3 free clips');
  await p.click('[data-setup-form="offer"] button[type="submit"]');
  await until(say, (v) => /Tomi is ready/.test(v));
  log(/Copy this, send it in Instagram/.test(await say()) && /Congrats on the second studio/.test(await p.inputValue('[name="dm"]')) && await seen('.setup-dm .posty-peek'), label + ': then writes the DM', await say());
  await shot('4b-dm');
  await press('copy-dm');
  await p.waitForTimeout(300);
  log(await p.locator('#setupPosty .posty').getAttribute('data-pose') === 'phone', label + ': and waits while it is sent by hand');
  await shot('4b-waiting');
  await p.click('[data-setup-form="dm"] button[type="submit"]');
  await p.waitForTimeout(400);
  log(await title() === 'Your first DM is out' && await p.locator('#setupPosty .posty').getAttribute('data-pose') === 'cheer' && !(await seen('.moment')), label + ': the first DM gets the cheer, once', await title());
  await shot('4b-sent');
  await press('continue');
  log(await title() === 'Connect your email', label + ': outreach is offered Gmail', await title());
  await press('skip');
  await press('finish');
  // the first reply
  await p.waitForTimeout(3500); // the "logged as sent" note goes first
  await go('outreach');
  await p.waitForTimeout(400);
  await p.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('posterix_data'));
    const m = d.outbox[0];
    m.repliedAt = m.updatedAt = new Date(Date.now() + 1000).toISOString();
    localStorage.setItem('posterix_data', JSON.stringify(d));
    localStorage.setItem('posterix_pending_push', '1');
  });
  await p.reload();
  await p.waitForSelector('.moment');
  log(/Tomi replied\. Want me to help you answer\?/.test(await p.innerText('.moment')), label + ': the first reply gets the big moment', await p.innerText('.moment'));
  await shot('8-first-reply');
  await p.click('.moment .btn-primary');
  await p.waitForTimeout(900);
  log(await seen('#leadReplyInput'), label + ': which opens the reply helper');
  await p.reload(); await p.waitForTimeout(2200);
  log(!(await seen('.moment')), label + ': and never comes twice');
  log(await fits() <= 0, label + ': nothing runs off the side');

  // ----- no AI, both paths, a sheet -----
  p = await open(PLAIN);
  await p.click('[data-path="both"]');
  await p.click('[data-team="solo"]');
  await p.fill('#setupName', 'Acme');
  await p.fill('#setupPosts', 'One post.');
  await p.keyboard.press('Tab');
  await p.click('[data-setup-form="client"] button[type="submit"]');
  await until(say, (v) => /can't read those right now/.test(v));
  log(/They're saved/.test(await say()), label + ': with no AI, Posty says so and the posts are kept', await say());
  await p.click('[data-setup-form="voice"] button[type="submit"]');
  log(/here's a blank draft/.test(await say()) && await p.inputValue('[name="post"]') === '', label + ': and offers a blank draft', await say());
  await shot('4a-blank');
  await press('skip');
  log(await title() === 'Who do you want to message?' && /step 5 of 7/.test(await step()), label + ': skipping goes on to people', await step());
  log(await seen('.setup-stop.is-skipped button'), label + ': a skipped step can be reopened');
  await press('import');
  await p.waitForTimeout(500);
  log((await p.getAttribute('#leadImportBlank', 'href')).includes('Name%2CPlatform'), label + ': a blank sheet can be downloaded');
  await p.setInputFiles('#leadImportFile', { name: 'my-leads.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await p.waitForSelector('#leadImportSaveBtn');
  await p.click('#leadImportSaveBtn');
  await p.waitForTimeout(700);
  log(/Northlight is ready/.test(await say()) && /1 more person/.test(await p.innerText('.setup-dm')), label + ': after the sheet it comes back with the first person', await say());
  await press('self');
  await p.waitForTimeout(800);
  log(await p.locator('.dm-row').count() === 2 && await seen('#setupBack'), label + ': Do it myself opens the real queue');
  await p.click('.dm-row:first-child [data-queue-action="sent"]');
  await p.waitForSelector('.moment');
  log(/Your first message to Northlight is out/.test(await p.innerText('.moment')), label + ': a first DM sent there is a first too', await p.innerText('.moment'));
  await p.click('.moment .btn-ghost');
  await go('today');
  await press('skip');
  log(!(await p.locator('.setup-night').count()) && /press Ask Posty/.test(await say()), label + ': no nightly switch when there is no AI', await say());

  // ----- put away, back again, and someone already up and running -----
  p = await open(PLAIN);
  await press('away');
  log(!(await seen('#startCard')) && await seen('.kpi-row'), label + ': Posty can be put away at once');
  await go('clients'); await shot('9-empty-clients');
  await go('outreach');
  log(await seen('#emptyImportBtn') && !(await seen('#outreachLayout')), label + ': empty Outreach has one button');
  await shot('9-empty-outreach');
  await go('drafts'); await shot('9-empty-drafts');
  await go('today');
  await p.reload(); await p.waitForTimeout(1200);
  log(!(await seen('#startCard')), label + ': and stays away');
  await p.click('#guideFab');
  await p.click('[data-g="begin"]');
  await p.waitForTimeout(1200);
  log(await seen('#startCard'), label + ': Ask Posty brings setup back');
  await press('skip'); await press('skip');
  log(await title() === 'Connect where you post', label + ': no client means no post to write', await title());

  const at = new Date(Date.now() - 9 * 864e5).toISOString();
  p = await open(AI, { version: 2, updatedAt: at, clients: [{ id: 'c', name: 'Old Client', createdAt: at, updatedAt: at }], drafts: [{ id: 'd', clientId: 'c', content: 'Hi', status: 'review', createdAt: at, updatedAt: at }], leads: [], outbox: [], accounts: [] });
  log(!(await seen('#startCard')) && !(await data()).onboarding.length, label + ': a workspace in use never sees setup', (await data()).onboarding);
  await p.evaluate(() => { const x = JSON.parse(localStorage.getItem('posterix_data')); x.drafts = []; x.deleted = { d: new Date().toISOString() }; localStorage.setItem('posterix_data', JSON.stringify(x)); localStorage.setItem('posterix_pending_push', '1'); });
  await p.reload(); await p.waitForTimeout(1200);
  await p.evaluate(() => { const b = document.querySelector('#startCard:not([hidden]) [data-setup="away"]'); if (b) b.click(); });
  await go('drafts');
  await p.waitForTimeout(400);
  await p.locator('#draftsList [data-wake="draft"]').evaluate((x) => x.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await p.click('#draftsList [data-wake="draft"]');
  await p.waitForSelector('#draftsList .draft-card');
  log((await data()).drafts[0].preparedBy === 'ai', label + ': the empty Drafts button writes a real post');
  log(errors.length === 0, label + ': no errors', errors);
}

(async () => {
  const browser = await chromium.launch();
  const all = [
    ['desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 }],
    ['phone', { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1 }]
  ].filter((x) => !ONLY || x[0] === ONLY);
  await Promise.all(all.map((x) => run(browser, ...x).catch((e) => log(false, x[0] + ': stopped', String(e).slice(0, 3000)))));
  await browser.close();
  console.log(failed ? `${failed} FAILED` : 'All passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
