// The first run, from an empty workspace to the first DM, on desktop and phone (needs Playwright). Made-up people only.
// Start `node server.js`, then: node tests/start.e2e.cjs http://localhost:8080 [screenshot folder]
const { chromium } = require('playwright');
const { autoAnswer } = require('./questions.cjs');
const BASE = process.argv[2] || 'http://localhost:8080';
const SHOTS = process.argv[3] || '';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok ? ' :: ' + JSON.stringify(detail) : '')); };
const CSV = 'Name,Platform,Handle,Company,DM text\nNorthlight,X,@northlight_ex,Northlight,Hi Northlight team. Open to a quick chat?\nPebble Post,Instagram,pebblepost_ex,Pebble,Hi Pebble team. Open to a quick chat?\nQuietworks,LinkedIn,quietworks-ex,Quietworks,Hi Quietworks team. Open to a quick chat?';

async function run(browser, label, opts) {
  const ctx = await browser.newContext(opts);
  const errors = [];
  const open = async () => {
    const c = await browser.newContext(opts);
    const p = await c.newPage();
    p.setDefaultTimeout(6000);
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('dialog', (d) => { errors.push('browser pop-up: ' + d.message()); d.accept(); });
    await autoAnswer(p);
    await p.addInitScript(() => { sessionStorage.setItem('px-intro-seen', '1'); window.open = () => null; });
    await p.goto(BASE + '/posterix.html');
    await p.waitForTimeout(900);
    return p;
  };
  const go = (p, t) => p.evaluate((x) => document.querySelector(`.tab[data-tab="${x}"]`).click(), t);
  const now = (p) => p.locator('.start-step.is-now .start-name').innerText();
  let p = await open();
  const shot = async (name) => { if (SHOTS) { await p.waitForTimeout(1200); await p.screenshot({ path: `${SHOTS}/${label}-${name}.png` }); } };
  const data = () => p.evaluate(() => window.Posterix.getData());
  const seen = (sel) => p.locator(sel).first().isVisible();

  log(await now(p) === 'Add your first client', label + ': an empty workspace opens on the first step');
  log(!(await seen('.kpi-row')) && !(await seen('.chart-main')), label + ': empty charts and counters stay away');
  await shot('1-start');
  await go(p, 'clients'); await shot('1b-clients');
  await go(p, 'outreach');
  log(await seen('#emptyImportBtn') && !(await seen('#outreachLayout')), label + ': empty Outreach asks one question');
  await shot('1c-outreach');
  await go(p, 'today');
  await p.fill('[data-start-form="client"] input', 'Acme Studio');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(400);
  log((await data()).clients.length === 1 && await now(p) === 'Bring in your leads', label + ': a name is enough for a client, then leads open');
  await shot('2-leads');
  await p.click('[data-start="one"]');
  await p.fill('#startLeadName', 'Half typed');
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await go(p, 'today');
  log(await p.inputValue('#startLeadName') === 'Half typed', label + ': a redraw keeps what is being typed');
  await p.click('[data-start="import"]');
  await p.waitForTimeout(500);
  log((await p.getAttribute('#leadImportBlank', 'href')).includes('Name%2CPlatform'), label + ': a blank sheet can be downloaded');
  await p.setInputFiles('#leadImportFile', { name: 'my-leads.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await p.waitForSelector('#leadImportSaveBtn');
  log((await p.innerText('#leadImportSaveBtn')) === 'Add 3 people, 3 DMs to send', label + ': the blank sheet columns are understood', await p.innerText('#leadImportSaveBtn'));
  await shot('3-import');
  await p.click('#leadImportSaveBtn');
  await p.waitForTimeout(700);
  log(await p.locator('.dm-row').count() === 3, label + ': the DMs are ready');
  await go(p, 'today');
  log(await now(p) === 'Send your first DM' && /3 people are ready today, starting with Northlight/.test(await p.innerText('.start-body')), label + ': the last step names who is first', await p.innerText('.start-body'));
  await shot('4-dm');
  await p.click('[data-start="dms"]');
  await p.waitForTimeout(900);
  const queueTop = (await p.locator('.dm-row').first().boundingBox()).y, setTop = (await p.locator('#listSettings').boundingBox()).y;
  log(queueTop < setTop && queueTop > 0 && queueTop < opts.viewport.height, label + ': it lands on the first DM, above the settings', { queueTop, setTop });
  await shot('5-queue');
  await p.click('.dm-row:first-child [data-queue-action="sent"]');
  await p.waitForTimeout(400);
  await go(p, 'today');
  await p.waitForTimeout(400);
  log(/You're set up/.test(await p.innerText('#startCard')) && /Acme Studio/.test(await p.innerText('.start-next')), label + ': then it offers what is next');
  await shot('6-done');
  await p.click('[data-start="share"]');
  await p.waitForTimeout(900);
  log(await seen('#shareClientBtn') || await seen('#clientsList'), label + ': sharing leads to the client');
  await go(p, 'today');
  await p.click('[data-start="hide"]');
  log(!(await seen('#startCard')) && await seen('.kpi-row'), label + ': closing it leaves the normal dashboard');
  await p.reload(); await p.waitForTimeout(900);
  log(!(await seen('#startCard')), label + ': and it stays closed');
  log(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, label + ': nothing runs off the side');

  // one person by hand, skipping, hiding and coming back
  p = await open();
  await p.fill('[data-start-form="client"] input', 'Me');
  await p.click('[data-start-form="client"] button');
  await p.click('[data-start="one"]');
  await p.fill('#startLeadName', 'Dana Example');
  await p.fill('#startLeadHandle', '@dana_ex');
  await shot('7-one-person');
  await p.click('[data-start-form="lead"] button[type="submit"]');
  await p.waitForTimeout(400);
  await p.click('[data-start="dms"]');
  await p.waitForTimeout(700);
  log(await p.inputValue('.dm-message') === 'Hey Dana! Worth a quick chat?' || await p.inputValue('.dm-message') === 'Hey Dana!\n\nWorth a quick chat?', label + ': with no message written, the opener still reads well', await p.inputValue('.dm-message'));
  p = await open();
  await p.click('[data-start="hide"]');
  log(!(await seen('#startCard')) && await seen('.kpi-row'), label + ': it can be hidden at once');
  await p.click('#guideFab');
  await p.click('[data-g="begin"]');
  await p.waitForTimeout(1200);
  log(await seen('#startCard'), label + ': Guide me brings it back');
  await p.fill('[data-start-form="client"] input', 'Me');
  await p.click('[data-start-form="client"] button');
  await p.click('[data-start="skip"]');
  await p.waitForTimeout(300);
  log(/You're set up/.test(await p.innerText('#startCard')), label + ': skipping leads finishes the tour');
  await p.evaluate(() => { document.querySelector('#guideFab').click(); });
  await go(p, 'accounts');
  log(await p.locator('#tab-accounts #exportBtn').count() === 1 && await p.locator('header #importBtn').count() === 0, label + ': backup lives in Accounts');
  log(errors.length === 0, label + ': no errors', errors);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  await Promise.all([
    run(browser, 'desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 }),
    run(browser, 'phone', { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1 })
  ]);
  await browser.close();
  console.log(failed ? `${failed} FAILED` : 'All passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
