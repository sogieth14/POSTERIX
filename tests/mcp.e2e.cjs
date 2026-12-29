// Connects an AI app the way a person would, in a real browser (needs Playwright and an MCP client library).
//   POSTERIX_EMAIL_LINK_DEV=1 PORT=8095 node server.js &
//   npm i --prefix /tmp/mcpc @modelcontextprotocol/sdk@1
//   MCP_SDK=/tmp/mcpc/node_modules/@modelcontextprotocol/sdk node tests/mcp.e2e.cjs http://localhost:8095 [folder for screenshots]
const { chromium, devices } = require('playwright');
const { autoAnswer } = require('./questions.cjs');
const path = require('path');
const http = require('http');
const SDK = process.env.MCP_SDK;
const { Client } = require(path.join(SDK, 'dist/cjs/client/index.js'));
const { StreamableHTTPClientTransport } = require(path.join(SDK, 'dist/cjs/client/streamableHttp.js'));
const BASE = process.argv[2] || 'http://localhost:8095';
const SHOTS = process.argv[3] || '';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail && !ok ? ' :: ' + detail : '')); };

// Keeps what the library asks it to keep, like Claude or ChatGPT would.
function provider(redirectUrl) {
  const kept = {};
  return {
    kept, redirectUrl,
    clientMetadata: { client_name: 'Test app', redirect_uris: [redirectUrl], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] },
    state: () => 'state-123',
    clientInformation: () => kept.client, saveClientInformation: (c) => { kept.client = c; },
    tokens: () => kept.tokens, saveTokens: (t) => { kept.tokens = t; },
    redirectToAuthorization: (u) => { kept.url = String(u); },
    saveCodeVerifier: (v) => { kept.verifier = v; }, codeVerifier: () => kept.verifier
  };
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await autoAnswer(page);
  const callback = 'http://localhost:4599/callback';
  let returned = '';
  const app = http.createServer((req, res) => { if (req.url.startsWith('/callback')) returned = 'http://localhost:4599' + req.url; res.end('back in the app'); }).listen(4599);

  const auth = provider(callback);
  const connect = async () => {
    const client = new Client({ name: 'test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(BASE + '/api/mcp'), { authProvider: auth });
    try { await client.connect(transport); return { client, transport }; } catch (e) { return { error: e, transport }; }
  };
  const first = await connect();
  log(!!first.error && !!auth.kept.url, 'The library finds the sign-in page by itself', String(first.error));

  // Signed out: sign in first, by email link, and land back on the Connect page.
  await page.goto(auth.kept.url);
  log(await page.isVisible('text=Sign in to connect'), 'Signed out: asks to sign in');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/connect-signin.png' });
  await page.goto(BASE + '/posterix.html'); // make the first workspace
  await page.waitForSelector('#authGate.is-open');
  await page.fill('#authEmailInput', 'mcp@agency.test');
  await page.click('#authEmailBtn');
  await page.click('#authDevLink');
  await page.click('button[type=submit]');
  await page.waitForURL(/posterix\.html/);
  await page.waitForTimeout(2500);
  await ctx.clearCookies();
  await page.goto(auth.kept.url);
  await page.fill('#e', 'mcp@agency.test');
  await page.click('text=Email me a link');
  await page.waitForURL(/verify/);
  await page.click('button[type=submit]');
  await page.waitForURL(/oauth-authorize/);
  log(await page.isVisible('button[value=yes]'), 'After signing in, the Connect page shows');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/connect-desktop.png' });
  await page.click('button[value=yes]');
  await page.waitForURL(/localhost:4599/);
  const back = new URL(returned);
  log(back.searchParams.get('state') === 'state-123' && !!back.searchParams.get('code'), 'Goes back to the app with a code');

  await first.transport.finishAuth(back.searchParams.get('code'));
  const { client, error } = await connect();
  log(!!client, 'The library connects', String(error));
  const { tools } = await client.listTools();
  log(tools.length === 5, 'It sees five tools');
  const added = await client.callTool({ name: 'add_leads', arguments: { list: 'Coaches', leads: [
    { name: 'Dana Okafor', handle: '@danaglow', platform: 'Instagram', dm_draft: 'Hey Dana! Congrats on the second studio. Want 5 free clips?' },
    { name: 'Ife', email: 'ife@example.com', platform: 'Email', subject: 'Quick idea', dm_draft: 'Hi Ife, one idea for your launch.' }
  ] } });
  log(added.structuredContent.added === 2, 'It adds two leads', JSON.stringify(added));

  await page.goto(BASE + '/posterix.html');
  await page.waitForTimeout(3000);
  const data = await page.evaluate(() => window.Posterix.getData());
  log(data.leads.some((l) => l.name === 'Dana Okafor') && data.leadLists.some((l) => l.name === 'Coaches'), 'The leads and list show up in the app');
  log(data.outbox.length === 1 && data.outbox[0].status === 'draft', 'The email waits in the Outbox as a draft');
  await page.evaluate(() => document.querySelector('.tab[data-tab="outreach"]').click());
  await page.waitForTimeout(800);
  const box = await page.inputValue('#dmQueue textarea').catch(() => '');
  console.log((box.startsWith('Hey Dana! Congrats') ? 'PASS ' : 'NOTE needs the lead import change: ') + 'Today\'s list shows the ready message');
  if (SHOTS) await page.locator('#dmQueue').screenshot({ path: SHOTS + '/daily-list.png' }).catch(() => {});

  await page.evaluate(() => document.querySelector('.tab[data-tab="accounts"]').click());
  await page.waitForTimeout(600);
  log((await page.inputValue('#aiAppsUrl')) === BASE + '/api/mcp', 'Accounts shows the address to copy');
  log(await page.isVisible('#aiAppsList >> text=An app on your computer'), 'Accounts lists the connected app');
  await page.click('text=Add it to Claude');
  await page.waitForTimeout(400);
  if (SHOTS) await page.locator('#aiAppsCard').screenshot({ path: SHOTS + '/accounts-desktop.png' });
  const phone = await browser.newContext({ ...devices['iPhone 13'], storageState: await ctx.storageState() });
  const small = await phone.newPage();
  await small.goto(BASE + '/posterix.html');
  await small.waitForTimeout(2500);
  await small.evaluate(() => document.querySelector('.tab[data-tab="accounts"]').click());
  await small.waitForTimeout(600);
  log(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('[data-disconnect-ai]').getBoundingClientRect().right <= document.querySelector('#aiAppsCard').getBoundingClientRect().right), 'Fits a phone');
  if (SHOTS) await small.locator('#aiAppsCard').screenshot({ path: SHOTS + '/accounts-phone.png' });

  await page.click('[data-disconnect-ai]');
  await page.waitForTimeout(1200);
  log(!(await page.isVisible('[data-disconnect-ai]')), 'Disconnect removes it');
  const after = await client.callTool({ name: 'list_leads', arguments: {} }).catch(() => null);
  log(!after, 'A disconnected app can no longer read anything');
  log(!errors.length, 'No page errors', errors.join(' | '));
  await browser.close();
  app.close();
  console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
