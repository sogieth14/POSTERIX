// Posterix pickers, menus, sheets and touch gestures on phone, iPad and desktop (needs Playwright).
// Start `node server.js`, then: node tests/controls-touch.e2e.cjs http://localhost:8080
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8080';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail !== undefined ? ' :: ' + JSON.stringify(detail) : '')); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const D = (p) => p.evaluate(() => window.Posterix.getData());
const wait = (p, ms) => p.waitForTimeout(ms || 500);

async function open(browser, opts, label) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('dialog', (d) => { page.errors.push('browser pop-up: ' + d.message()); d.accept(); });
  await page.addInitScript((iphone) => {
    sessionStorage.setItem('px-intro-seen', '1');
    if (iphone) Object.defineProperty(HTMLInputElement.prototype, 'switch', { configurable: true, get() { return this.hasAttribute('switch'); } });
    // as big as the real iPhone switch, which covers a small button completely
    if (iphone) document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'input[switch] { width: 51px !important; height: 31px !important; }'; document.head.appendChild(s); });
  }, opts.userAgent === IPHONE);
  await page.goto(BASE + '/posterix.html');
  await wait(page, 700);
  await page.evaluate(() => {
    document.querySelector('.tab[data-tab="drafts"]').click();
    document.getElementById('draftResultsInput').value = Array.from({ length: 6 }, (_, i) => 'Post number ' + (i + 1)).join('\n---\n');
    document.getElementById('saveDraftsBtn').click();
    document.querySelector('.tab[data-tab="today"]').click();
  });
  await wait(page, 900);
  page.label = label;
  return page;
}
// A finger moving across the screen, sent as real touch input.
async function drag(page, from, to, opts) {
  const cdp = await page.context().newCDPSession(page);
  const steps = 8;
  const pt = (x, y) => [{ x, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(from.x, from.y) });
  if (opts && opts.hold) await wait(page, opts.hold);
  for (let i = 1; i <= steps; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps) });
    await wait(page, 20);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
const center = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height }; };

async function noNativePickers(page) {
  // every select and date box must be covered by its Posterix control on every screen
  const left = [];
  for (const t of ['today', 'drafts', 'campaigns', 'outreach', 'clients', 'outbox', 'sender', 'accounts']) {
    await page.evaluate((x) => { const el = document.querySelector(`.tab[data-tab="${x}"]`); if (el) el.click(); }, t);
    await wait(page, 250);
    left.push(...await page.evaluate((x) => Array.from(document.querySelectorAll('select, input[type="date"], input[type="datetime-local"], input[list]'))
      .filter((el) => el.offsetParent && el.type !== 'text' && !el.closest('.pk')).map((el) => x + ':' + (el.id || el.className)), t));
  }
  log(left.length === 0, page.label + ': no browser-drawn pickers left on any screen', left);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  log(wide <= 0, page.label + ': nothing runs off the side', wide);
}

async function phone(browser) {
  const p = await open(browser, { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, userAgent: IPHONE }, 'iPhone');
  log(await p.locator('.dock .px-tap').count() > 0, 'iPhone: main buttons carry the native switch that taps the Taptic Engine');
  // the switch sits on top of the button: one tap must act exactly once
  await p.evaluate(() => { window.__n = 0; document.querySelector('.dock .tab[data-tab="drafts"]').addEventListener('click', () => { window.__n += 1; }); });
  await p.tap('.dock .tab[data-tab="drafts"]');
  await wait(p, 600);
  log(await p.evaluate(() => window.__n) === 1 && await p.evaluate(() => document.documentElement.dataset.tab) === 'drafts', 'iPhone: one tap changes screen once', await p.evaluate(() => window.__n));

  // small buttons are fully covered by the switch
  await p.tap('#sbOpenBtn'); await wait(p, 700);
  log(await p.evaluate(() => document.documentElement.classList.contains('sb-menu-open')), 'iPhone: the menu button opens the sidebar');
  await p.touchscreen.tap(385, 420); await wait(p, 700);
  await p.waitForFunction(() => getComputedStyle(document.getElementById('sidebar')).visibility === 'hidden', null, { timeout: 4000 }).catch(() => {});
  const side = await p.evaluate(() => { const el = document.getElementById('sidebar'); return [Math.round(el.getBoundingClientRect().right), getComputedStyle(el).visibility]; });
  log(side[0] <= 0 && side[1] === 'hidden', 'iPhone: the closed sidebar is completely off the screen', side);
  const bar3 = await p.evaluate(() => Array.from(document.querySelectorAll('.dock .tab')).filter((t) => t.offsetWidth).map((t) => t.dataset.tab).join());
  const inMenu = await p.evaluate(() => Array.from(document.querySelectorAll('.tab[data-tab]')).every((t) => document.querySelector(`.sb-item[data-sb-tab="${t.dataset.tab}"]`)));
  log(bar3 === 'today,drafts,outbox' && inMenu, 'iPhone: three places in the bar, every section in the sidebar', bar3);
  await p.tap('#headMoreBtn'); await wait(p);
  log(await p.locator('.mn-item').count() > 0, 'iPhone: the header ... button opens its menu');
  await p.keyboard.press('Escape'); await wait(p);

  await p.locator('.draft-card .pk-seg-btn', { hasText: 'Keep' }).first().tap();
  await wait(p);
  log((await D(p)).drafts.some((x) => x.status === 'keep'), 'iPhone: status pill saves');

  await p.locator('.draft-card .pk-date .pk-trigger').first().tap();
  await wait(p);
  log(await p.locator('.is-sheet .cal-day').count() >= 28, 'iPhone: date opens as a bottom sheet');
  await p.locator('.cal-quick', { hasText: 'Tomorrow' }).tap();
  await wait(p);
  const want = await p.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 1); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); });
  log((await D(p)).drafts.some((x) => x.scheduledDate === want), 'iPhone: Tomorrow saves the right day', want);

  // create sheet, composer sheet, drag down to close
  const edge = await p.evaluate(() => [document.getElementById('mainDock').getBoundingClientRect().right, document.getElementById('dockPlusBtn').getBoundingClientRect().left, document.getElementById('dockPlusBtn').getBoundingClientRect().right]);
  log(edge[1] >= edge[0] && edge[2] <= 393, 'iPhone: the plus sits beside the bar, on screen', edge);
  await p.tap('#dockPlusBtn'); await wait(p);
  await p.locator('.mn-item', { hasText: 'New message' }).tap(); await wait(p, 700);
  log(await p.locator('.px-sheet').count() === 1, 'iPhone: new message opens as a sheet');
  await p.tap('#outboxChannelSelect ~ .pk-trigger'); await wait(p);
  await p.locator('.pk-opt', { hasText: 'LinkedIn DM' }).tap(); await wait(p);
  log(/LinkedIn/.test(await p.inputValue('#outboxChannelSelect')), 'iPhone: channel picker sets the field', await p.inputValue('#outboxChannelSelect'));
  const bar = await center(p.locator('.px-sheet-bar'));
  await drag(p, { x: 120, y: bar.y }, { x: 120, y: bar.y + 380 }); await wait(p, 700);
  log(await p.locator('.px-sheet').count() === 0, 'iPhone: dragging a sheet down closes it');

  // a question over an open page: type, keep typed text on a stray tap, save
  await p.evaluate(() => document.querySelector('.tab[data-tab="drafts"]').click()); await wait(p, 800);
  await p.locator('.draft-card [data-action="edit"]').first().tap(); await wait(p, 600);
  await p.fill('.ask-input', 'Rewritten on a phone');
  await p.touchscreen.tap(200, 40); await wait(p, 300);
  log(await p.locator('dialog.ask[open]').count() === 1, 'iPhone: a stray tap does not lose typed text');
  await p.tap('.ask-yes'); await wait(p, 600);
  log((await D(p)).drafts.some((x) => x.content === 'Rewritten on a phone'), 'iPhone: editing a draft saves');
  await p.locator('.draft-card [data-action="edit"]').first().tap(); await wait(p, 600);
  await p.waitForFunction(() => document.querySelector('.ask-card').getAnimations().length === 0); // measured once it has settled
  const grab = await center(p.locator('.ask-grab'));
  await drag(p, { x: 100, y: grab.y }, { x: 100, y: grab.y + 260 }); await wait(p, 600);
  log(await p.locator('dialog.ask').count() === 0, 'iPhone: dragging a question down dismisses it');

  // long press on a card
  const card = await center(p.locator('.draft-card .draft-text').first()).catch(() => null);
  await p.evaluate(() => document.querySelector('.tab[data-tab="drafts"]').click()); await wait(p, 600);
  await p.locator('.draft-card').first().scrollIntoViewIfNeeded();
  const c = await center(p.locator('.draft-card .draft-text').first()) || card;
  await drag(p, c, c, { hold: 600 }); await wait(p);
  log(await p.locator('.mn-item').count() >= 2, 'iPhone: holding a draft opens its menu');
  await p.keyboard.press('Escape'); await wait(p);

  // Needs you: right is yes, left is no, a short nudge is neither
  await p.evaluate(() => document.querySelector('.tab[data-tab="today"]').click()); await wait(p, 800);
  const top = p.locator('.need.is-top').first();
  await top.scrollIntoViewIfNeeded(); await wait(p, 300);
  const count = async (s) => (await D(p)).drafts.filter((x) => x.status === s).length;
  const k0 = await count('keep'), s0 = await count('skip');
  let q = await center(top);
  await drag(p, { x: q.x - 40, y: q.y - 30 }, { x: q.x - 10, y: q.y - 30 }); await wait(p, 900);
  log(await count('keep') === k0 && await count('skip') === s0, 'iPhone: a small nudge springs back');
  await drag(p, { x: q.x - 90, y: q.y - 30 }, { x: q.x + 160, y: q.y - 30 }); await wait(p, 1200);
  log(await count('keep') === k0 + 1, 'iPhone: swipe right says yes', [k0, await count('keep')]);
  q = await center(p.locator('.need.is-top').first());
  await drag(p, { x: q.x + 90, y: q.y - 30 }, { x: q.x - 160, y: q.y - 30 }); await wait(p, 1200);
  const snoozed = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('posterix-needs-snoozed') || '{}')).length);
  log(await count('skip') === s0 && snoozed === 1, 'iPhone: swipe left says not now', [s0, await count('skip'), snoozed]);

  // menu drawer follows the finger from the left edge
  await p.evaluate(() => window.scrollTo(0, 0));
  await drag(p, { x: 6, y: 600 }, { x: 280, y: 604 }); await wait(p, 600);
  log(await p.evaluate(() => document.documentElement.classList.contains('sb-menu-open')), 'iPhone: pulling from the left edge opens the menu');
  await p.keyboard.press('Escape'); await wait(p);

  await noNativePickers(p);
  log(p.errors.length === 0, 'iPhone: no page errors', p.errors);
}

async function ipad(browser) {
  const p = await open(browser, { viewport: { width: 834, height: 1194 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' }, 'iPad');
  await p.evaluate(() => document.querySelector('.tab[data-tab="outreach"]').click()); await wait(p, 600);
  await p.locator('#addLeadBtn').tap(); await wait(p, 600);
  const s = await p.locator('.px-sheet').boundingBox();
  log(!!s && s.x > 200, 'iPad: lead editor opens as a side sheet', s);
  await p.fill('#leadNameInput', 'Ada');
  await p.locator('.px-sheet .pk-seg-btn', { hasText: 'Warm' }).tap();
  await p.tap('#leadPlatformInput'); await wait(p, 300);
  await p.locator('.pk-opt', { hasText: 'Instagram' }).tap();
  await p.locator('#saveLeadBtn').tap(); await wait(p, 600);
  const lead = (await D(p)).leads.find((l) => l.name === 'Ada');
  log(!!lead && lead.stage === 'warm' && lead.platform === 'Instagram', 'iPad: stage pills and platform suggestions save', lead);
  log(await p.locator('.px-sheet').count() === 0, 'iPad: saving closes the sheet (reduced motion on)');
  await noNativePickers(p);
  log(p.errors.length === 0, 'iPad: no page errors', p.errors);
}

async function desktop(browser) {
  const p = await open(browser, { viewport: { width: 1360, height: 900 } }, 'Desktop');
  await p.evaluate(() => document.querySelector('.tab[data-tab="outbox"]').click()); await wait(p, 600);
  await p.click('#newOutboxBtn'); await wait(p, 600);
  // keyboard only: open, type ahead, choose, and focus goes back to the control
  await p.focus('#outboxChannelSelect ~ .pk-trigger');
  await p.keyboard.press('ArrowDown'); await wait(p, 250);
  await p.keyboard.type('ema'); await p.keyboard.press('Enter'); await wait(p, 300);
  log(await p.inputValue('#outboxChannelSelect') === 'Email', 'Desktop: keyboard alone can choose', await p.inputValue('#outboxChannelSelect'));
  log(await p.evaluate(() => document.activeElement.matches('#outboxChannelSelect ~ .pk-trigger')), 'Desktop: focus returns to the control');
  await p.keyboard.press('ArrowDown'); await wait(p, 250); await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.querySelector('.pk-opt'), null, { timeout: 4000 }).catch(() => {});
  log(await p.locator('.pk-opt').count() === 0 && await p.inputValue('#outboxChannelSelect') === 'Email', 'Desktop: Escape closes and changes nothing');
  await p.evaluate(() => { document.getElementById('outboxChannelSelect').value = 'TikTok DM'; }); await wait(p, 100);
  log(/TikTok/.test(await p.textContent('#outboxChannelSelect ~ .pk-trigger')), 'Desktop: control follows changes made by the app');
  await p.evaluate(() => document.querySelector('.tab[data-tab="drafts"]').click()); await wait(p, 600);
  await p.locator('.draft-card .draft-text').nth(1).click({ button: 'right' }); await wait(p, 300);
  log(await p.locator('[data-menu-item="delete"]').count() === 1, 'Desktop: right-click opens the card menu');
  await p.keyboard.press('Escape'); await wait(p, 300);
  // a sync that redraws the list must not take the open menu away
  await p.locator('.draft-card .more-btn').nth(1).click(); await wait(p, 300);
  await p.evaluate(() => { const l = document.getElementById('draftStatusFilter'); l.dispatchEvent(new Event('change', { bubbles: true })); window.dispatchEvent(new Event('resize')); });
  await wait(p, 200);
  log(await p.locator('[data-menu-item="delete"]').count() === 1, 'Desktop: menu stays open when the list is redrawn');
  const n = (await D(p)).drafts.length;
  await p.click('[data-menu-item="delete"]'); await wait(p, 400);
  log(await p.evaluate(() => document.activeElement.classList.contains('ask-no')), 'Desktop: a delete question starts on Cancel');
  await p.keyboard.press('Escape'); await wait(p, 500);
  log((await D(p)).drafts.length === n && await p.locator('dialog.ask').count() === 0, 'Desktop: Escape keeps the draft');
  await p.locator('.draft-card .more-btn').nth(1).click(); await wait(p, 300);
  await p.click('[data-menu-item="delete"]'); await wait(p, 300);
  await p.click('.ask-yes'); await wait(p, 400);
  log((await D(p)).drafts.length === n - 1, 'Desktop: delete from the menu works');
  await noNativePickers(p);
  log(p.errors.length === 0, 'Desktop: no page errors', p.errors);
}

(async () => {
  const browser = await chromium.launch();
  await Promise.all([phone, ipad, desktop].map((f) => f(browser).catch((e) => log(false, f.name + ' run stopped', e.message.slice(0, 400)))));
  await browser.close();
  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
