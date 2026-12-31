// "How this works": every page's guided practice copy, on desktop, iPad and phone (needs Playwright).
// Proves that each stop points at something real on screen, that the try-it steps work, and that
// practice never changes the person's own data or calls the server.
// Start `node server.js`, then: node tests/tour.e2e.cjs http://localhost:8080 [screenshot folder] [layout] [page]
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8080';
const SHOTS = process.argv[3] || '';
const ONLY = process.argv[4] || '';
const PAGE = process.argv[5] || '';
const PAGES = ['today', 'clients', 'outreach', 'drafts', 'outbox', 'sender', 'campaigns', 'results', 'accounts'];
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok ? ' :: ' + JSON.stringify(detail) : '')); };

async function run(browser, label, opts) {
  const ctx = await browser.newContext({ ...opts, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  const calls = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => { errors.push('browser pop-up: ' + d.message()); d.accept(); });
  page.on('popup', (p) => { errors.push('opened ' + p.url()); });
  page.on('request', (r) => { if (r.frame() !== page.mainFrame() && !/\/(posterix\.html\?practice=\w+|posty\/rig\.js|results\.(js|css)|tour\.(js|css)|[\w-]+\.(png|webp|svg|webmanifest))$|fonts\.g/.test(r.url())) calls.push(r.method() + ' ' + r.url()); });
  await page.goto(BASE + '/posterix.html');
  await page.waitForTimeout(700);
  // Work of their own that practice must leave alone (sync off, so nothing else changes it).
  await page.evaluate(() => {
    const now = new Date().toISOString();
    const s = JSON.parse(localStorage.getItem('posterix_settings') || '{}');
    localStorage.setItem('posterix_settings', JSON.stringify({ ...s, syncEnabled: false }));
    localStorage.setItem('posterix_data', JSON.stringify({ clients: [{ id: 'mine', name: 'My real client', createdAt: now, updatedAt: now }], promptNotes: 'half a thought',
      onboarding: [{ id: 'setup', hidden: true, startedAt: now, createdAt: now, updatedAt: now }] })); // Posty's setup put away
  });
  await page.reload();
  await page.waitForTimeout(700);
  const mine = () => page.evaluate(() => JSON.stringify(Object.keys(localStorage).filter((k) => k !== 'posterix_tours' && k !== 'posterix_active_tab').sort().map((k) => [k, localStorage.getItem(k)])));
  const activate = (t) => page.evaluate((x) => document.querySelector(`.tab[data-tab="${x}"]`).click(), t);
  const before = await mine();

  for (const name of PAGES.filter((p) => !PAGE || p === PAGE)) {
    await activate(name);
    const button = page.locator(`[data-how="${name}"]:visible`).filter({ hasText: 'How this works' }).first();
    log(await button.count() === 1 && await button.evaluate((b) => b.classList.contains('is-new')), `${label} ${name}: has a "How this works" button, marked as new`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${label}-${name}-0.png` });
    await button.click();
    const frame = await (await page.waitForSelector('dialog.practice iframe')).contentFrame();
    const at = () => frame.evaluate(() => window.PosterixPractice && window.PosterixPractice.settled);
    const settle = async (not) => { for (let i = 0; i < 160; i += 1) { const v = await at().catch(() => null); if (v && v !== not) return v; await page.waitForTimeout(50); } return at(); };
    let where = await settle('');
    const count = await frame.evaluate(() => window.PosterixPractice.steps.length);
    const problems = [];
    let guard = 0;
    while (where && !where.endsWith(':end') && guard++ < 20) {
      // Lists slide in as they are drawn, so measure once nothing moves any more.
      await frame.evaluate(async () => {
        const box = () => { const b = document.querySelector('.tour-hole').getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(); };
        for (let same = 0, last = '', n = 0; same < 4 && n < 60; n += 1) { const now = box(); same = now === last ? same + 1 : 0; last = now; await new Promise((r) => setTimeout(r, 40)); }
      });
      const look = await frame.evaluate(() => {
        const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
        const h = r('.tour-hole'), c = r('.tour-card');
        const over = Math.max(0, Math.min(h.r, c.r) - Math.max(h.l, c.l)) * Math.max(0, Math.min(h.b, c.b) - Math.max(h.t, c.t));
        const top = document.elementFromPoint((c.l + c.r) / 2, c.t + 20);
        return { h, c, W: innerWidth, H: innerHeight, over: over / ((h.r - h.l) * (h.b - h.t)), covered: !(top && top.closest('.tour-card')), title: document.getElementById('tourTitle').textContent, press: !!document.querySelector('.tour.is-try'), behind: (() => {
          // The control has to be what is really there, not something under a sheet or header.
          const t = window.PosterixPractice.target.isConnected ? window.PosterixPractice.target : null;
          if (!t) return false;
          const b = t.getBoundingClientRect();
          for (const fx of [0.15, 0.5, 0.85]) for (const fy of [0.1, 0.3, 0.5, 0.8]) { const e = document.elementFromPoint(b.left + b.width * fx, b.top + b.height * fy); if (e && (t.contains(e) || e.contains(t) && e.tagName !== 'BODY' && e.tagName !== 'HTML')) return false; }
          return true;
        })() };
      });
      const { h, c, W, H } = look;
      if (c.l < 0 || c.t < 0 || c.r > W + 1 || c.b > H + 1 || look.covered) problems.push([where, look.title, 'card off screen or covered', c]);
      if (h.b - h.t < 20 || h.r - h.l < 20 || h.t > H - 20 || h.b < 20) problems.push([where, look.title, 'nothing to see', h]);
      if (look.behind) problems.push([where, look.title, 'the control is behind something']);
      if (look.over > (look.press ? 0.02 : 0.75)) problems.push([where, look.title, 'card hides the control', look.over]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${label}-${name}-${where.split(':')[1].padStart(2, '0')}.png` });
      await frame.click(look.press ? '[data-tour="demo"]' : '[data-tour="next"]');
      where = await settle(where);
    }
    const skipped = await frame.evaluate(() => window.PosterixPractice.skipped).catch(() => ['frame gone']);
    log(where === name + ':end' && !problems.length && !skipped.length, `${label} ${name}: ${count} stops, each one visible and working`, { where, problems, skipped });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${label}-${name}-end.png` });
    await frame.click('[data-tour="use"]');
    await page.waitForSelector('dialog.practice', { state: 'detached' });
    log(await page.evaluate(() => document.documentElement.dataset.tab) === name && !(await button.evaluate((b) => b.classList.contains('is-new'))), `${label} ${name}: "Try it with my own work" goes back to the real page`);
  }
  log(await mine() === before, label + ': their own data is exactly as it was', { before, after: await mine() });
  log(!calls.length, label + ': practice never called the server', calls);
  log(!errors.length, label + ': no errors or browser pop-ups', errors);

  if (!PAGE) {
    // By hand: other controls are blocked, the real one moves on, Esc leaves, and the guide opens it too.
    await activate('outreach');
    await page.locator('[data-how="outreach"]:visible').first().click();
    let frame = await (await page.waitForSelector('dialog.practice iframe')).contentFrame();
    await frame.waitForFunction(() => window.PosterixPractice && window.PosterixPractice.settled === 'outreach:0');
    await frame.evaluate(() => document.getElementById('addLeadBtn').click());
    log(await frame.evaluate(() => window.Posterix.getData().leads.length) === 6, label + ': other controls wait while a stop is showing');
    await frame.click('#leadImportBtn');
    await frame.waitForFunction(() => window.PosterixPractice.settled === 'outreach:1');
    log(true, label + ': pressing the real control moves on');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.practice', { state: 'detached' });
    await page.click('#guideFab');
    await page.click('[data-g="show"]');
    frame = await (await page.waitForSelector('dialog.practice iframe')).contentFrame();
    await frame.waitForFunction(() => window.PosterixPractice && window.PosterixPractice.settled === 'outreach:0');
    log(true, label + ': Guide me opens it for the page you are on');
    await page.click('.practice-x');
    await page.waitForSelector('dialog.practice', { state: 'detached' });
    const alone = await ctx.newPage();
    await alone.goto(BASE + '/posterix.html?practice=today');
    await alone.waitForTimeout(900);
    log(!/practice/.test(alone.url()) && await alone.evaluate(() => window.Posterix.getData().clients[0].name) === 'My real client', label + ': a practice address opened on its own is just the app');
  }
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  const layouts = {
    desktop: { viewport: { width: 1440, height: 900 } },
    phone: { ...devices['iPhone 15'], defaultBrowserType: undefined },
    ipad: { ...devices['iPad (gen 7)'], defaultBrowserType: undefined }
  };
  for (const name of Object.keys(layouts)) if (!ONLY || ONLY === name) await run(browser, name, layouts[name]);
  await browser.close();
  console.log(failed ? failed + ' failed' : 'All passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
