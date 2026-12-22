// The Results screen in the real app, against stand-in networks (needs Playwright).
//   node tests/results.e2e.cjs [folder for screenshots]
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { autoAnswer } = require('./questions.cjs');
const SHOTS = process.argv[2] || '';
const PORT = 8390, S = 9393, R = 9394;
const BASE = 'http://localhost:' + PORT;
const KEY = 'results-e2e-' + Date.now();
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail ? ' :: ' + detail : '')); };
const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

(async () => {
  const social = await require('./mock-social.cjs').start(S);
  const other = await require('./mock-results.cjs').start(R);
  const env = { ...process.env, PORT, ZERNIO_API_KEY: 'zk_test', GEMINI_API_KEY: 'g', POSTERIX_ZERNIO_MOCK_BASE: 'http://localhost:' + S, POSTERIX_BSKY_MOCK_BASE: 'http://localhost:' + S, POSTERIX_NEWS_MOCK_BASE: 'http://localhost:' + R, GEMINI_BASE_URL: 'http://localhost:' + R };
  const root = path.join(__dirname, '..');
  const app = spawn('node', ['server.js'], { cwd: root, env, stdio: 'ignore' });
  const browser = await chromium.launch();
  try {
    await new Promise((r) => setTimeout(r, 900));
    const post = (route, body) => fetch(BASE + route + '?key=' + KEY, { method: route === '/api/data' ? 'PUT' : 'POST', body: JSON.stringify(body) }).then((r) => r.json());
    const now = new Date().toISOString();
    await post('/api/data', { data: { clients: [{ id: 'acme', name: 'Acme Labs', createdAt: now, updatedAt: now }, { id: 'zeta', name: 'Zeta', createdAt: now, updatedAt: now }] } });
    // One connected LinkedIn account, as if the person had been through Zernio's sign-in.
    fs.writeFileSync(path.join(root, 'posterix-data-~social_' + KEY + '.json'), JSON.stringify({ accounts: [{ id: 'z_li', provider: 'zernio', platform: 'linkedin', zernioAccountId: 'li1', username: 'acme-labs' }] }));

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await autoAnswer(page);
    await page.goto(BASE + '/posterix.html');
    await page.waitForTimeout(600);
    const field = await page.evaluate(() => Object.keys(localStorage).join(','));
    await page.evaluate((k) => {
      const s = JSON.parse(localStorage.getItem('posterix_settings') || '{}');
      localStorage.setItem('posterix_settings', JSON.stringify({ ...s, workspaceKey: k, syncEnabled: true }));
    }, KEY);
    await page.goto(BASE + '/posterix.html?key=' + KEY);
    await page.waitForTimeout(2500);
    await page.click('.sb-item[data-sb-tab="results"]');
    await page.waitForTimeout(800);
    if (!(await page.isVisible('[data-rs-client="acme"]')) && !(await page.isVisible('[data-rs="add"]'))) console.log('state', field, await page.innerText('#resultsBody'));
    if (await page.isVisible('[data-rs-client="acme"]')) await page.click('[data-rs-client="acme"]');
    await page.waitForSelector('#resultsBody [data-rs="add"]', { timeout: 8000 });
    log(true, 'Picking a client opens its own results page');

    // Connected account first, then ones that are read or typed.
    await page.click('#resultsBody [data-rs="add"]');
    await page.waitForSelector('.rs-dialog');
    const pick = async (sel, value) => page.evaluate(([s, v]) => { const el = document.querySelector(s); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, value]);
    await pick('#rsLinked', 'z_li');
    log(!(await page.isVisible('#rsHandle')), 'A connected account needs no typing');
    await page.click('.rs-dialog [type=submit]');
    await page.waitForSelector('.rs-dialog', { state: 'detached' });
    log((await page.innerText('.rs-compare')).includes('LinkedIn'), 'The connected account shows up');
    const add = async (button, platform, handle) => {
      await page.click(button);
      await page.waitForSelector('.rs-dialog');
      if (await page.$('#rsLinked')) await pick('#rsLinked', '');
      await pick('#rsPlatform', platform);
      await page.fill('#rsHandle', handle);
      await page.click('.rs-dialog [type=submit]');
      await page.waitForSelector('.rs-dialog', { state: 'detached' });
    };
    const top = '#resultsActions [data-rs="add"]';
    await add(top, 'bluesky', 'acme');
    await add(top, 'twitter', 'https://x.com/acmelabs');
    await add(top, 'coinmarketcap', 'https://coinmarketcap.com/community/profile/AcmeLabs/');
    await add(top, 'facebook', 'acmelabs');
    log((await page.locator('.rs-bar').count()) === 5, 'Five platforms sit side by side');
    log((await page.innerText('.rs-bar[aria-pressed="true"]')).includes('Facebook'), 'The account just added is the one opened');

    // Type CoinMarketCap in through the form.
    await page.click('.rs-bar:has-text("CoinMarketCap")');
    await page.click('[data-rs-numbers]');
    await page.fill('#rsNfollowers', 'about 900');
    await page.click('.rs-dialog [type=submit]');
    await page.waitForSelector('.rs-dialog [data-error]:not([hidden])');
    log((await page.innerText('.rs-dialog [data-error]')).includes('plain numbers'), 'A bad number is explained in the form');
    if (SHOTS) await page.screenshot({ path: SHOTS + '/results-form.png' });
    await page.fill('#rsNfollowers', '960'); await page.fill('#rsNposts', '6'); await page.fill('#rsNinteractions', '180');
    await page.click('.rs-dialog [type=submit]');
    await page.waitForSelector('.rs-dialog', { state: 'detached' });
    log((await page.innerText('.rs-one')).includes('960'), 'Typed numbers appear at once');

    // History for the typed accounts, through the same route the form uses.
    const got = await fetch(`${BASE}/api/results/get?key=${KEY}&client=acme`).then((r) => r.json());
    const id = (p) => got.profiles.find((x) => x.platform === p).id;
    const type = (p, ago, n) => post('/api/results/numbers', { clientId: 'acme', profileId: id(p), date: day(ago), covers: 30, ...n });
    await type('coinmarketcap', 31, { followers: 700, posts: 9, interactions: 150 });
    await type('facebook', 31, { followers: 5200, posts: 12, interactions: 300, views: 9000 });
    await type('facebook', 0, { followers: 5080, posts: 12, interactions: 190, views: 6100 });
    await type('twitter', 31, { followers: 12100, posts: 40, interactions: 1900, views: 88000 });
    await type('twitter', 0, { followers: 12480, posts: 44, interactions: 2300, views: 97000 });
    await page.click('.sb-sub[data-sb-value="rivals"]');
    log(await page.isVisible('text=Who are you up against?'), 'Competitors has its own place in the sidebar');
    if (SHOTS) await page.screenshot({ path: SHOTS + '/rivals-empty.png' });
    await add('#resultsBody [data-rs="rival"]', 'bluesky', 'rival.bsky.social');
    log((await page.innerText('.rs-brand')).includes('Rival Labs'), 'A competitor is read and named');
    await add('[data-rs-brand="Rival Labs"]', 'twitter', '@rivallabs');
    await add('[data-rs-brand="Rival Labs"]', 'tiktok', '@rivallabs');
    log((await page.locator('.rs-brand').count()) === 1 && (await page.locator('.rs-rival').count()) === 3, 'One competitor holds all its platforms');
    await page.click('#resultsActions [data-rs="rival"]');
    await page.fill('#rsName', 'Nova Chain');
    await pick('#rsPlatform', 'twitter');
    await page.fill('#rsHandle', '@novachain');
    await page.click('.rs-dialog [type=submit]');
    await page.waitForSelector('.rs-dialog', { state: 'detached' });
    log((await page.locator('.rs-brand').count()) === 2, 'A second competitor gets its own card');
    const seen = await fetch(`${BASE}/api/results/get?key=${KEY}&client=acme`).then((r) => r.json());
    const rid = (platform, name) => seen.profiles.find((x) => x.kind === 'competitor' && x.platform === platform && x.name === name).id;
    const rtype = (id, ago, n) => post('/api/results/numbers', { clientId: 'acme', profileId: id, date: day(ago), covers: 30, ...n });
    await rtype(rid('twitter', 'Rival Labs'), 31, { followers: 30200, posts: 60, interactions: 7200 });
    await rtype(rid('twitter', 'Rival Labs'), 0, { followers: 32900, posts: 62, interactions: 8900 });
    await rtype(rid('twitter', 'Nova Chain'), 31, { followers: 5100, posts: 20, interactions: 700 });
    await rtype(rid('twitter', 'Nova Chain'), 0, { followers: 5050, posts: 18, interactions: 610 });
    await rtype(rid('tiktok', 'Rival Labs'), 0, { followers: 15400, posts: 12, interactions: 9100 });
    await page.click('[data-rs="refresh"]');
    await page.waitForFunction(() => !document.querySelector('.rs[aria-busy="true"]'));
    const versus = await page.innerText('.rs-compare');
    log(/Rival Labs leads, 5\.7 times yours/.test(versus) && /no account added here/.test(versus), 'Each platform says who leads, and where you are missing', versus);
    await page.click(`[data-rs-savepost="${rid('twitter', 'Rival Labs')}"]`);
    await page.fill('#rsPostText', 'Thread: how we cut fees in half, with the numbers');
    await page.fill('#rsPostCount', '1240');
    if (SHOTS) await page.screenshot({ path: SHOTS + '/rivals-savepost.png' });
    await page.click('.rs-dialog [type=submit]');
    await page.waitForSelector('.rs-dialog', { state: 'detached' });
    log((await page.innerText('.rs-posts')).includes('cut fees'), 'A saved post joins what works for them');
    await page.click('[data-rs="read"]');
    await page.waitForSelector('.rs-lede');
    log((await page.innerText('.rs-ai')).includes('How to catch up'), 'The AI explains what they do better');
    await page.click('[data-rs-idea^="What are our competitors"]');
    await page.waitForSelector('.rs-answer');
    log((await page.innerText('.rs-answer')).includes('post more often'), 'A question about competitors gets an answer');
    if (SHOTS) {
      await page.waitForTimeout(3000);
      for (const [name, theme, w, h] of [['desktop-light', 'light', 1440, 1500], ['desktop-dark', 'ash', 1440, 1500], ['phone-dark', 'ash', 390, 844], ['phone-light', 'light', 390, 2600]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); window.scrollTo(0, 0); }, theme);
        await page.waitForTimeout(1000);
        await page.screenshot({ path: `${SHOTS}/rivals-${name}.png` });
      }
    }
    for (const w of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(200);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      log(over <= 0, 'Competitors: no sideways scroll at ' + w + 'px', String(over));
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.click('.rs-tools [data-rs-view="own"]');
    log((await page.innerText('.rs-rivals')).includes('Bluesky'), 'Our accounts points to where a competitor is ahead');
    log(/−2\.3%/.test(await page.innerText('.rs-compare')), 'A shrinking account shows as a drop');

    await page.click('[data-rs="topics"]');
    await page.fill('#rsTopics', 'stablecoin');
    await page.click('.rs-dialog [type=submit]');
    await page.waitForSelector('.rs-dialog', { state: 'detached' });
    await page.click('[data-rs="read"]');
    await page.waitForSelector('.rs-lede');
    log((await page.locator('.rs-finding').count()) === 3, 'The AI explains the changes');
    await page.click('.rs-proof summary');
    log((await page.innerText('.rs-proof ul')).includes('followers'), 'Each claim opens the facts behind it');
    await page.click('[data-rs-draft="0"]');
    const draft = await page.evaluate(() => window.Posterix.getData().drafts[0]);
    log(draft && draft.clientId === 'acme' && draft.status === 'edit', 'A next step lands in Drafts as an idea');
    await page.click('.rs-bar:has-text("LinkedIn")');
    const box = await page.locator('#rsChart').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 60);
    log((await page.innerText('.rs-tip')).includes('followers'), 'The chart reads out a day under the pointer');
    await page.mouse.move(5, 5);

    if (SHOTS) {
      await page.waitForTimeout(3000);
      const shoot = async (name, theme, w, h, extra) => {
        await page.setViewportSize({ width: w, height: h });
        await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); window.scrollTo(0, 0); }, theme);
        await page.waitForTimeout(1200);
        await page.screenshot({ path: `${SHOTS}/results-${name}.png` });
        if (extra) {
          await page.evaluate((sel) => window.scrollTo(0, document.querySelector(sel).getBoundingClientRect().top + scrollY - 130), extra);
          await page.waitForTimeout(500);
          await page.screenshot({ path: `${SHOTS}/results-${name}-2.png` });
        }
      };
      await shoot('desktop-dark', 'ash', 1440, 1000, '.rs-ai');
      await shoot('desktop-light', 'light', 1440, 1000, '.rs-ai');
      await shoot('ipad-light', 'light', 1024, 1366, '.rs-ai');
      await shoot('phone-dark', 'ash', 390, 844, '.rs-ai');
      await shoot('phone-light', 'light', 390, 844, '.rs-ai');
    }
    for (const w of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(200);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      log(over <= 0, 'No sideways scroll at ' + w + 'px', String(over));
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload();
    await page.waitForSelector('.rs-lede', { timeout: 12000 });
    log(true, 'Reopening the app straight onto Results keeps everything');
    await page.click('.rs-bar:has-text("Facebook")');
    await page.click('.rs-one [data-rs-remove]');
    await page.waitForFunction(() => !document.querySelector('.rs-compare').innerText.includes('Facebook'), null, { timeout: 5000 });
    log(true, 'Removing an account asks first, then takes it off the page');
    log(errors.length === 0, 'No script errors', errors.join(' | '));
  } catch (e) {
    log(false, 'Run finished', e.message);
  } finally {
    await browser.close(); app.kill(); social.server.close(); other.server.close();
    fs.readdirSync(root).filter((f) => f.startsWith('posterix-data-') && f.includes(KEY)).forEach((f) => fs.unlinkSync(path.join(root, f)));
  }
  process.exit(failed ? 1 : 0);
})();
