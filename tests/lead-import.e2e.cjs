// Importing leads from a sheet on desktop and phone (needs Playwright). Made-up people only.
// Start `node server.js`, then: node tests/lead-import.e2e.cjs http://localhost:8080 [screenshot folder]
const { chromium } = require('playwright');
const { autoAnswer } = require('./questions.cjs');
const BASE = process.argv[2] || 'http://localhost:8080';
const SHOTS = process.argv[3] || '';
let failed = 0;
const log = (ok, name, detail) => { if (!ok) failed += 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok ? ' :: ' + JSON.stringify(detail) : '')); };
const CSV = [
  '#,Company,What they do,Raise,Website,X handle,LinkedIn / other socials,Public email,X DM draft,Email draft,Notes,Status',
  '1,Northlight,Lamps for small rooms,$2M seed,https://northlight.example,@northlight_ex,Instagram northlight.ex,hi@northlight.example,"Hi Northlight team,\ncongrats on the ""big"" round. Open to a quick chat?",Hi,Check the handle first,Email sent Dec 15. X DM not sent',
  '2,Pebble Post,Letters by app,$1M,https://pebble.example,None found,Instagram pebblepost,None found,Hi Pebble team. Open to a quick chat?,,DM on Instagram,"DM draft, not sent"',
  '3,Quietworks,Earplugs,$3M,https://quiet.example,None found,"LinkedIn, YouTube",,Hi Quietworks team. Open to a quick chat?,,,"DM draft, not sent"',
  '4,Sunday Oats,Breakfast,$4M,https://oats.example,@sundayoats_ex,,hi@oats.example,Hi Sunday team. Open to a quick chat?,,,"Email sent Dec 29 (kit offered)"',
  '5,Tallgrass,Garden plans,$5M,https://tall.example,None found,None on the site,,Hi Tallgrass team. Open to a quick chat?,,,"Draft, not sent"',
  '6,Umbra,Shade sails,$6M,https://umbra.example,@umbra_ex,,hi@umbra.example,,Hi Umbra,,"Draft, not sent"',
  '7,Vesper,Night markets,$7M,Not found,None found,None found,None found,,,,"Skipped, no contact found"'
].join('\n');

async function run(browser, label, opts) {
  const ctx = await browser.newContext(opts);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('dialog', (d) => { errors.push('browser pop-up: ' + d.message()); d.accept(); });
  await autoAnswer(p);
  await p.addInitScript(() => sessionStorage.setItem('px-intro-seen', '1'));
  await p.goto(BASE + '/posterix.html');
  await p.waitForTimeout(900);
  const data = () => p.evaluate(() => window.Posterix.getData());
  const upload = async (csv) => {
    await p.click('#leadImportBtn');
    await p.setInputFiles('#leadImportFile', { name: 'my-leads.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await p.waitForSelector('#leadImportSaveBtn');
  };
  const count = async (g) => { const n = p.locator(`[data-import-group="${g}"] .lead-import-count`); return await n.count() ? n.innerText() : '0'; };
  const shot = async (name) => { if (SHOTS) { await p.waitForTimeout(700); await p.screenshot({ path: `${SHOTS}/${label}-${name}.png` }); } };
  await p.evaluate(() => document.querySelector('.tab[data-tab="outreach"]').click());
  await p.waitForTimeout(600);

  await p.click('#leadImportBtn');
  await p.fill('#listImportInput', 'https://docs.google.com/spreadsheets/d/abcdefghijklmnopqrstuvwxyz012345/edit?gid=77#gid=77');
  log((await p.getAttribute('#leadImportLink a', 'href')).endsWith('/export?format=csv&gid=77'), label + ': a Google Sheets link offers its CSV download');
  await shot('1-source');
  await p.click('#leadImportCloseBtn');

  await upload(CSV);
  const got = {};
  for (const g of ['send', 'contacted', 'nowhere', 'nodm', 'skipped']) got[g] = await count(g);
  log(JSON.stringify(got) === JSON.stringify({ send: '3', contacted: '1', nowhere: '1', nodm: '1', skipped: '1' }), label + ': rows are sorted by what the sheet says', got);
  log((await data()).leads.length === 0, label + ': nothing is saved before the button');
  log((await p.innerText('#leadImportSaveBtn')) === 'Add 7 people, 3 DMs to send', label + ': the button says what will happen', await p.innerText('#leadImportSaveBtn'));
  await shot('2-check');
  // put one already-contacted person back in the queue by hand, and take it out again
  await p.click('[data-import-group="contacted"] summary');
  await p.click('[data-import-group="contacted"] input');
  log(/4 DMs/.test(await p.innerText('#leadImportSaveBtn')), label + ': ticking someone changes the count');
  await p.click('[data-import-group="contacted"] input');
  // changing a column sorts the rows again
  await p.click('[data-import-group="columns"] summary');
  await p.waitForTimeout(300);
  await shot('3-columns');
  const setCol = (i, v) => p.evaluate(([n, x]) => { const el = document.getElementById('leadImportCol' + n); el.value = x; el.dispatchEvent(new Event('change', { bubbles: true })); }, [i, v]);
  await setCol(11, '');
  log(await count('contacted') === '0', label + ': leaving the status column out changes the groups');
  await setCol(11, 'status');
  log(await count('contacted') === '1' && await p.locator('[data-import-group="columns"][open]').count() === 1, label + ': and putting it back restores them');
  await p.click('#leadImportSaveBtn');
  await p.waitForTimeout(700);

  let d = await data();
  const by = (n) => d.leads.find((l) => l.name === n);
  log(d.leads.length === 7 && d.leadLists.length === 1 && d.leadLists[0].name === 'my leads', label + ': everyone is saved in one new list', d.leadLists);
  log(by('Sunday Oats').stage === 'warm' && !by('Sunday Oats').listId && !!by('Vesper').skippedAt, label + ': contacted and skipped people stay out of the list');
  log(await p.locator('.dm-row').count() === 3, label + ': the queue holds only the unsent DMs', await p.locator('.dm-row').count());
  log((await p.inputValue('.dm-row:first-child .dm-message')) === 'Hi Northlight team,\ncongrats on the "big" round. Open to a quick chat?', label + ': the DM arrives word for word');
  log(d.outbox.length === 0, label + ': nothing is marked as sent by the import');
  await shot('4-queue');

  await p.click('.dm-row:first-child [data-queue-action="sent"]');
  await p.waitForTimeout(400);
  log(await p.locator('.dm-row').count() === 2, label + ': a sent DM leaves the queue');
  await upload(CSV.replace('DM on Instagram,"DM draft, not sent"', 'DM on Instagram,DM sent Dec 30'));
  log(await count('known') === '7' && await count('send') === '0', label + ': the same sheet again adds nobody');
  await p.click('#leadImportSaveBtn');
  await p.waitForTimeout(500);
  d = await data();
  log(d.leads.length === 7 && await p.locator('.dm-row').count() === 1, label + ': a DM the sheet now calls sent leaves the queue, and the one sent here stays out', await p.locator('.dm-row').count());

  await p.reload();
  await p.waitForTimeout(900);
  d = await data();
  log(by('Quietworks').dmDraft.startsWith('Hi Quietworks'), label + ': DMs survive a reload');
  log(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, label + ': nothing runs off the side');
  log(errors.length === 0, label + ': no errors', errors);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  await run(browser, 'desktop', { viewport: { width: 1440, height: 950 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await run(browser, 'phone', { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1 });
  await browser.close();
  console.log(failed ? `${failed} FAILED` : 'All passed');
  process.exit(failed ? 1 : 0);
})();
