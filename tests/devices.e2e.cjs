// The same account on a laptop and a phone, in real browsers (needs Playwright).
// Starts its own servers, on a copy of the app in a temporary folder:   node tests/devices.e2e.cjs
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const { autoAnswer, setAnswers, askedTexts } = require('./questions.cjs');
const SHOTS = process.env.SHOTS || '';
const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'posterix-devices-'));
fs.readdirSync(ROOT).filter((f) => !/^(\.git|node_modules|waitlist|tests)$|^posterix-data-/.test(f)).forEach((f) => fs.cpSync(path.join(ROOT, f), path.join(DIR, f), { recursive: true }));
const PORT = Number(process.env.PORT) || 8096;
const BASE = 'http://localhost:' + PORT;
let failed = 0, server;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail !== undefined ? ' :: ' + JSON.stringify(detail) : '')); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function serve(env) {
  if (server) { server.kill(); await wait(300); }
  server = spawn(process.execPath, ['server.js'], { cwd: DIR, env: { ...process.env, GOOGLE_CLIENT_ID: '', RESEND_API_KEY: '', ...env, PORT }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/api/health')).ok) return; } catch (e) { /* starting */ } await wait(100); }
}
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const errors = [];
async function open(browser, options) {
  const ctx = await browser.newContext(options);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  p.setDefaultTimeout(8000);
  await autoAnswer(p);
  await p.goto(BASE + '/posterix.html');
  await p.waitForTimeout(1200);
  return p;
}
async function signIn(p, email) {
  await p.waitForSelector('#authGate.is-open');
  await p.fill('#authEmailInput', email);
  await p.click('#authEmailBtn');
  await p.click('#authDevLink');
  await p.click('button[type=submit]');
  await p.waitForURL(/posterix\.html/);
  await p.waitForTimeout(2500);
}
async function addClient(p, name) {
  await p.evaluate(() => document.querySelector('[data-tab="clients"], [data-sb-tab="clients"]').click());
  await p.evaluate((n) => { document.getElementById('addClientBtn').click(); document.getElementById('clientNameInput').value = n; document.getElementById('saveClientBtn').click(); }, name);
}
const names = (p) => p.evaluate(() => window.Posterix.getData().clients.map((c) => c.name).sort());
const key = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('posterix_settings')).workspaceKey);
const eventually = async (fn, want, ms) => { let v; for (const end = Date.now() + (ms || 6000); Date.now() < end; await wait(150)) { v = await fn(); if (want(v)) return [true, v]; } return [false, v]; };
// What the browser reports when a phone app is put away and brought back.
const visibility = (p, state, skipMs) => p.evaluate(([s, skip]) => {
  if (skip) { const now = Date.now; Date.now = () => now() + skip; }
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
  document.dispatchEvent(new Event('visibilitychange'));
}, [state, skipMs || 0]);

(async () => {
  const browser = await chromium.launch();
  // ---- Both devices used Posterix before sign-in existed.
  await serve({ POSTERIX_AUTH: 'off' });
  const before = {};
  for (const [name, options, clients] of [['laptop', {}, ['Laptop A', 'Laptop B']], ['phone', PHONE, ['Phone A']]]) {
    const p = await open(browser, options);
    for (const c of clients) await addClient(p, c);
    await p.waitForTimeout(1500);
    before[name] = await p.context().storageState();
    await p.context().close();
  }
  await serve({ POSTERIX_EMAIL_LINK_DEV: '1' });
  const laptop = await open(browser, { storageState: before.laptop });
  await signIn(laptop, 'one@person.test');
  const phone = await open(browser, { ...PHONE, storageState: before.phone });
  await setAnswers(phone, { yes: false });
  await phone.addInitScript(() => { window.__answers.yes = !sessionStorage.getItem('no'); });
  await phone.evaluate(() => sessionStorage.setItem('no', '1'));
  await signIn(phone, 'one@person.test');
  log((await key(phone)) === (await key(laptop)), 'Phone opens the same workspace as the laptop');
  log((await names(phone)).join() === 'Laptop A,Laptop B', 'Phone shows the laptop\'s work', await names(phone));
  log((await askedTexts(phone)).some((t) => /Bring your work together/.test(t) && /1 client/.test(t)), 'Phone offers to bring in its own older work', await askedTexts(phone));
  const labels = await phone.evaluate(() => [...document.querySelectorAll('#globalWorkspaceSelect option')].map((o) => o.textContent));
  log(new Set(labels).size === labels.length, 'Workspaces have different names', labels);
  await setAnswers(phone, { yes: true });
  await phone.evaluate(() => document.getElementById('combineWorkspacesBtn').click());
  const [both, got] = await eventually(() => names(phone), (v) => v.length === 3);
  log(both, 'After saying yes, the phone has everything', got);
  await visibility(laptop, 'visible');
  log((await eventually(() => names(laptop), (v) => v.length === 3, 4000))[0], 'and so does the laptop', await names(laptop));

  // ---- Leaving one device straight after a change, and coming back to the other.
  await addClient(laptop, 'Typed then closed');
  await visibility(laptop, 'hidden');
  await laptop.waitForTimeout(400); // less than the usual pause before a save goes out
  await laptop.context().setOffline(true);
  await visibility(phone, 'hidden'); await visibility(phone, 'visible');
  log((await eventually(() => names(phone), (v) => v.includes('Typed then closed'), 3000))[0], 'Work reaches the phone even when the laptop is closed at once', await names(phone));

  // ---- Offline: say so, and send it later.
  await addClient(laptop, 'Made offline');
  const [said, line] = await eventually(() => laptop.evaluate(() => document.getElementById('saveStatus').textContent), (v) => /this device only/.test(v), 5000);
  log(said, 'Says when work is only on this device', line);
  await laptop.context().setOffline(false);
  log((await eventually(() => names(phone).then(async (v) => { await visibility(phone, 'visible'); return v; }), (v) => v.includes('Made offline'), 8000))[0], 'Offline work is sent once the connection is back', await names(phone));
  log((await eventually(() => laptop.evaluate(() => document.getElementById('saveStatus').textContent), (v) => /same on all your devices/.test(v), 5000))[0], 'Says when work is saved to the account');

  // ---- No endless re-sending once both match.
  await wait(1500);
  let puts = 0;
  [laptop, phone].forEach((p) => p.on('request', (r) => { if (r.method() === 'PUT') puts += 1; }));
  for (let i = 0; i < 3; i++) { await visibility(laptop, 'visible'); await visibility(phone, 'visible'); await wait(500); }
  log(puts === 0, 'Nothing is re-sent when both devices match', puts);

  // ---- A phone left open finds the workspace the laptop moved to.
  await visibility(phone, 'hidden');
  await setAnswers(laptop, { yes: false, text: 'Studio' });
  await laptop.evaluate(() => document.getElementById('newTeamWorkspaceBtn').click());
  await eventually(() => key(laptop), (v) => /^team-/.test(v));
  await addClient(laptop, 'Studio client');
  await laptop.waitForTimeout(1500);
  await visibility(phone, 'visible', 2 * 60 * 1000);
  log((await eventually(() => names(phone), (v) => v.join() === 'Studio client'))[0], 'Phone left open follows the laptop into its new workspace', await names(phone));

  // ---- A new device, and the wrong account.
  const tablet = await open(browser, PHONE);
  await signIn(tablet, 'one@person.test');
  log((await names(tablet)).join() === 'Studio client', 'A new device opens the workspace used last', await names(tablet));
  const wrong = await open(browser, PHONE);
  await signIn(wrong, 'other@person.test');
  log(/other@person\.test/.test(await wrong.innerText('#whoLine')), 'An empty account says which email it is');
  log((await names(wrong)).length === 0, 'and never shows the other person\'s work');
  if (SHOTS) { await wrong.waitForTimeout(1500); await wrong.screenshot({ path: SHOTS + '/wrong-account.png' }); }

  // ---- A phone that cannot connect at start-up, with work typed before it can.
  for (const broken of ['health', 'auth/me']) {
    const guest = await open(browser, PHONE);
    await guest.route('**/api/' + broken, (r) => r.abort());
    await guest.reload(); await guest.waitForTimeout(1200);
    log(/Not connected to your account/.test(await guest.innerText('#whoLine')), 'Says it is not connected instead of opening as a guest (' + broken + ')');
    if (SHOTS) await guest.screenshot({ path: SHOTS + '/not-connected.png' });
    await addClient(guest, 'Typed as guest ' + broken);
    await guest.unroute('**/api/' + broken);
    log(await guest.waitForSelector('#authGate.is-open', { timeout: 7000 }).then(() => true, () => false), 'Asks to sign in by itself once it connects (' + broken + ')');
    await signIn(guest, 'one@person.test');
    const [ok, seen] = await eventually(() => names(guest), (v) => v.includes('Studio client'), 8000);
    log(ok, 'then opens the work from the other devices (' + broken + ')', seen);
    log(await guest.evaluate((n) => Object.keys(localStorage).some((k) => (localStorage.getItem(k) || '').includes(n)), 'Typed as guest ' + broken), 'and keeps what was typed before signing in (' + broken + ')');
  }

  // ---- The profile, from the bottom of the menu.
  await tablet.click('#sbOpenBtn'); await tablet.waitForTimeout(500);
  await tablet.click('#sbUserBtn'); await tablet.waitForTimeout(700);
  log(await tablet.isVisible('#profileCard') && /one@person\.test/.test(await tablet.innerText('#profileCard')) && /Studio/.test(await tablet.innerText('#profileCard')), 'Tapping your name in the menu opens your profile', await tablet.innerText('#profileCard'));
  if (SHOTS) await tablet.screenshot({ path: SHOTS + '/profile.png' });

  // ---- The copy GitHub publishes, which has no server.
  const pages = await (await browser.newContext(PHONE)).newPage();
  pages.on('pageerror', (e) => errors.push(String(e)));
  await pages.route('https://*.github.io/**', (r) => {
    const file = path.join(ROOT, path.basename(new URL(r.request().url()).pathname));
    return !/\/api\//.test(r.request().url()) && fs.existsSync(file) ? r.fulfill({ path: file }) : r.fulfill({ status: 404, body: 'Not found' });
  });
  await pages.route('https://posterix.vercel.app/**', (r) => r.fulfill({ contentType: 'text/html', body: 'the real one' }));
  await pages.goto('https://someone.github.io/posterix.html');
  log(await pages.waitForURL('https://posterix.vercel.app/', { timeout: 5000 }).then(() => true, () => false), 'An empty GitHub copy goes straight to the real app');
  await pages.context().addInitScript(() => { if (/github/.test(location.hostname)) localStorage.setItem('posterix_data', JSON.stringify({ clients: [{ id: 'c1', name: 'Only here', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }] })); });
  await pages.goto('https://someone.github.io/posterix.html'); await pages.waitForTimeout(1500);
  log(/old copy of Posterix/.test(await pages.innerText('dialog.ask')), 'One with work in it says it is an old copy instead');
  log((await names(pages)).join() === 'Only here', 'and keeps that work');
  if (SHOTS) await pages.screenshot({ path: SHOTS + '/old-copy.png' });
  await pages.click('.ask-no'); await pages.waitForTimeout(500);
  await pages.click('#sbOpenBtn'); await pages.waitForTimeout(500); await pages.click('#sbUserBtn'); await pages.waitForTimeout(700);
  await pages.click('#profileSignInBtn'); await pages.waitForURL('https://posterix.vercel.app/');
  log(true, 'and its profile leads to the real app');

  // ---- The start-up check fails once.
  await tablet.route('**/api/auth/me', (r) => r.abort());
  await tablet.reload(); await tablet.waitForTimeout(1500);
  await tablet.unroute('**/api/auth/me');
  await tablet.evaluate(() => window.dispatchEvent(new Event('online')));
  log((await eventually(() => tablet.evaluate(() => document.getElementById('accountEmail').textContent), (v) => v === 'one@person.test'))[0], 'Recovers when the sign-in check failed at start-up');

  log(errors.length === 0, 'No page errors', errors);
  await browser.close();
  console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
})().catch((e) => { console.error(e); failed += 1; }).finally(() => { if (server) server.kill(); fs.rmSync(DIR, { recursive: true, force: true }); process.exit(failed ? 1 : 0); });
