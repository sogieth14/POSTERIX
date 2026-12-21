// Posterix sign-in in a real browser (needs Playwright).
// 1) Old mode, to make a workspace the way it worked before logins:
//      PORT=8090 node server.js &          node tests/auth.e2e.cjs http://localhost:8090 before
// 2) Restart the same server with logins on (email links in test mode):
//      POSTERIX_EMAIL_LINK_DEV=1 PORT=8090 node server.js &   node tests/auth.e2e.cjs http://localhost:8090 after
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:8090';
const PHASE = process.argv[3] || 'after';
const STATE = '/tmp/posterix-auth-e2e-state.json';
const SHOTS = process.env.SHOTS || '';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); };

async function signIn(page, email) {
  await page.waitForSelector('#authGate.is-open', { timeout: 8000 });
  await page.fill('#authEmailInput', email);
  await page.click('#authEmailBtn');
  await page.waitForSelector('#authDevLink', { timeout: 8000 });
  await page.click('#authDevLink');
  await page.click('button[type=submit]');
  await page.waitForURL(/posterix\.html/, { timeout: 8000 });
  await page.waitForTimeout(2500);
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctxA = fs.existsSync(STATE) && PHASE === 'after' ? await browser.newContext({ storageState: STATE }) : await browser.newContext();
  const a = await ctxA.newPage();
  a.on('pageerror', (e) => errors.push(String(e)));
  a.on('dialog', (d) => (d.type() === 'confirm' && a._confirm === false) ? d.dismiss() : d.accept(d.type() === 'prompt' ? (a._answer || 'Studio') : undefined));
  await a.goto(BASE + '/posterix.html');
  await a.waitForTimeout(1500);
  const D = (p) => p.evaluate(() => window.Posterix.getData());

  if (PHASE === 'before') {
    log(!(await a.isVisible('#authGate.is-open')), 'No sign-in screen while logins are off');
    await a.click('.tab[data-tab="clients"]:visible, .sb-item[data-sb-tab="clients"]:visible');
    await a.click('#addClientBtn');
    await a.fill('#clientNameInput', 'Legacy Client Co');
    await a.click('#saveClientBtn');
    await a.waitForTimeout(2500);
    const d = await D(a);
    log(d.clients.some((c) => c.name === 'Legacy Client Co'), 'Made a client in the old invite-code mode');
    await ctxA.storageState({ path: STATE });
    await browser.close();
    console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
    process.exit(failed ? 1 : 0);
  }

  // ---- Logins on
  log(await a.isVisible('#authGate.is-open'), 'Sign-in screen shows when logins are on');
  log(await a.isVisible('#authEmailForm') && !(await a.isVisible('#authGoogleBtn')), 'Shows only the sign-in methods that are set up');
  log((await a.textContent('#authGate')).includes('Posterix from Subaru Labs'), 'Sign-in screen has the credit footer');
  if (SHOTS) await a.screenshot({ path: SHOTS + '/signin-desktop.png' });
  await signIn(a, 'owner@agency.test');
  log(!(await a.isVisible('#authGate.is-open')), 'Signed in: sign-in screen is gone');
  let d = await D(a);
  log(d.clients.some((c) => c.name === 'Legacy Client Co'), 'Work made before logins is still there after signing in');
  const me = await a.evaluate(async () => (await fetch('/api/auth/me')).json());
  log(me.user && me.user.email === 'owner@agency.test' && me.workspaces.length === 1 && me.workspaces[0].role === 'owner', 'Old workspace now belongs to the account', JSON.stringify(me.workspaces));

  await a.click('.tab[data-tab="accounts"]:visible, .sb-item[data-sb-tab="accounts"]:visible');
  await a.waitForTimeout(500);
  log(await a.isVisible('#accountBar') && (await a.textContent('#accountEmail')).includes('owner@agency.test'), 'Account bar shows who is signed in');
  log(!(await a.isVisible('#legacySyncFields')), 'Raw invite-code field is hidden');
  if (SHOTS) { await a.locator('#accountBar').scrollIntoViewIfNeeded(); await a.screenshot({ path: SHOTS + '/account-solo.png' }); }

  // Team workspace with an invite link.
  a._answer = 'Studio';
  a._confirm = false; // start the team workspace empty
  await a.click('#newTeamWorkspaceBtn');
  await a.waitForTimeout(2500);
  const teamKey = await a.evaluate(() => JSON.parse(localStorage.getItem('posterix_settings')).workspaceKey);
  log(/^team-/.test(teamKey), 'Team workspace created on the server', teamKey);
  await a.click('.tab[data-tab="clients"]:visible, .sb-item[data-sb-tab="clients"]:visible');
  await a.click('#addClientBtn');
  await a.fill('#clientNameInput', 'Team Client Ltd');
  await a.click('#saveClientBtn');
  await a.waitForTimeout(2500);
  const invite = await a.evaluate(async (k) => (await fetch('/api/workspaces/invite?key=' + k, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json(), teamKey);
  log(/join=/.test(invite.link || ''), 'Invite link made', invite.link);

  // Teammate opens the invite link on another device.
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  b.on('pageerror', (e) => errors.push(String(e)));
  b.on('dialog', (dlg) => dlg.accept());
  await b.goto(invite.link);
  await b.waitForTimeout(1200);
  log((await b.textContent('#authSub')).includes('join'), 'Invite link asks the teammate to sign in to join');
  await signIn(b, 'teammate@agency.test');
  await b.waitForTimeout(2500);
  const bKey = await b.evaluate(() => JSON.parse(localStorage.getItem('posterix_settings')).workspaceKey);
  log(bKey === teamKey, 'Teammate lands in the team workspace', bKey);
  d = await D(b);
  log(d.clients.some((c) => c.name === 'Team Client Ltd'), 'Teammate sees the team\'s clients');
  log(!d.clients.some((c) => c.name === 'Legacy Client Co'), 'Teammate cannot see the owner\'s private workspace');
  log(!b.url().includes('join='), 'Join code is removed from the address bar');

  // Owner sees the member list and removes the teammate.
  await a.click('.tab[data-tab="accounts"]:visible, .sb-item[data-sb-tab="accounts"]:visible');
  await a.waitForTimeout(1500);
  const members = await a.locator('#memberList li').count();
  log(members === 2, 'Owner sees 2 people in the workspace', String(members));
  if (SHOTS) { await a.locator('#membersBlock').scrollIntoViewIfNeeded(); await a.screenshot({ path: SHOTS + '/account-team.png' }); }
  a._confirm = true;
  await a.click('[data-remove-member]');
  await a.waitForTimeout(1200);
  const after = await b.evaluate(async (k) => (await fetch('/api/data?key=' + k)).status, teamKey);
  log(after === 403, 'Removed teammate loses access', String(after));

  // Phone layout of the sign-in screen.
  if (SHOTS) {
    const ctxP = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const p = await ctxP.newPage();
    await p.goto(BASE + '/posterix.html');
    await p.waitForSelector('#authGate.is-open');
    await p.waitForTimeout(700);
    await p.screenshot({ path: SHOTS + '/signin-phone.png' });
  }

  // Sign out clears this device.
  await a.click('#signOutBtn');
  await a.waitForTimeout(2000);
  log(await a.isVisible('#authGate.is-open'), 'Sign out returns to the sign-in screen');
  const left = await a.evaluate(() => Object.keys(localStorage).filter((k) => k.indexOf('posterix_data') === 0).map((k) => localStorage.getItem(k)).join('|'));
  log(!left.includes('Client Co') && !left.includes('Client Ltd'), 'Sign out clears workspace copies from this device', left.slice(0, 120));

  log(errors.length === 0, 'No page errors', errors.join(' | '));
  await browser.close();
  console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
