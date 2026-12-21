// Posterix end-to-end team audit (needs Playwright). Start `node server.js`, then: node tests/team-audit.e2e.cjs http://localhost:8080
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8080';
const KEY = 'team-audit-' + Date.now();
const results = [];
const log = (ok, name, detail) => { results.push({ ok, name, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); };

async function newMember(browser, label) {
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  page.on('dialog', (d) => d.type() === 'prompt' ? d.accept(page.nextPrompt || '') : d.accept());
  await page.addInitScript(() => { window.open = () => null; });
  await page.goto(BASE + '/posterix.html');
  await page.waitForTimeout(800);
  page.label = label;
  return page;
}
const D = (p) => p.evaluate(() => window.Posterix.getData());
const tab = (p, name) => p.click(`.tab[data-tab="${name}"]:visible, .sb-item[data-sb-tab="${name}"]:visible`);

async function join(page, key) {
  await tab(page, 'accounts');
  await page.fill('#syncWorkspaceInput', key);
  await page.click('#saveSyncSettingsBtn');
  await page.waitForTimeout(1500);
}

(async () => {
  const browser = await chromium.launch();
  const A = await newMember(browser, 'A');
  const B = await newMember(browser, 'B');

  // ---- Solo flows on A ----
  await join(A, KEY);
  log((await A.textContent('#syncStatusPill')).includes('Sync on'), 'A sync pill shows Sync on', await A.textContent('#syncStatusPill'));

  await tab(A, 'clients');
  await A.click('#addClientBtn');
  await A.fill('#clientNameInput', 'Acme Co');
  await A.fill('#clientVoiceInput', 'Short punchy posts. We ship fast.');
  await A.click('#saveClientBtn');
  let d = await D(A);
  log(d.clients.length === 1 && d.clients[0].name === 'Acme Co', 'Create + save client');
  log(d.activeClientId === d.clients[0].id, 'First client becomes active');

  await tab(A, 'drafts');
  await A.fill('#promptNotes', 'launch week, new feature X');
  await A.click('#buildPromptBtn');
  const prompt = await A.inputValue('#promptOutput');
  log(prompt.includes('Acme Co') && prompt.includes('We ship fast') && prompt.includes('launch week'), 'Build prompt uses client + voice + notes');
  await A.click('#copyPromptBtn');
  await A.waitForTimeout(200);
  const clip = await A.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  log(clip === prompt, 'Copy prompt to clipboard');
  await A.fill('#draftResultsInput', 'Post one text\n---\nPost two text\n---\nPost three text');
  await A.click('#saveDraftsBtn');
  d = await D(A);
  log(d.drafts.length === 3, 'Paste results -> 3 drafts', 'got ' + d.drafts.length);
  await A.selectOption('.draft-status-select >> nth=0', 'keep');
  await A.fill('.input-date >> nth=0', '2026-12-20');
  await A.dispatchEvent('.input-date >> nth=0', 'change');
  d = await D(A);
  log(d.drafts.some((x) => x.status === 'keep') && d.drafts.some((x) => x.scheduledDate === '2026-12-20'), 'Draft status + schedule date saved');
  A.nextPrompt = 'Edited post one';
  await A.click('#draftsList [data-action="edit"] >> nth=0');
  d = await D(A);
  log(d.drafts.some((x) => x.content === 'Edited post one'), 'Edit draft text');
  await A.click('#draftsList .more-btn >> nth=2');
  await A.click('[data-menu-item="delete"]');
  d = await D(A);
  log(d.drafts.length === 2, 'Delete draft');

  await tab(A, 'outreach');
  await A.click('#addLeadBtn');
  await A.fill('#leadNameInput', 'Jane Doe');
  await A.fill('#leadHandleInput', '@janedoe');
  await A.click('#saveLeadBtn');
  d = await D(A);
  log(d.leads.length === 1 && d.leads[0].handle === '@janedoe', 'Create + save lead');

  await tab(A, 'accounts');
  await A.fill('#accountHandleInput', '@acme');
  await A.click('#addAccountBtn');
  d = await D(A);
  log(d.accounts.length === 1, 'Add account');

  await tab(A, 'outreach');
  await A.click('#leadMessageBtn');
  log((await A.inputValue('#outboxRecipientInput')) === '@janedoe', 'Lead -> Message prefills outbox');
  await A.fill('#outboxMessageInput', 'Hi Jane, quick idea for you');
  await A.click('#saveOutboxApprovedBtn');
  d = await D(A);
  log(d.outbox.length === 1 && d.outbox[0].status === 'approved', 'Save message as approved');
  await tab(A, 'sender');
  log((await A.locator('#senderQueueList .outbox-card').count()) === 1, 'Approved message shows in Sender tab');
  await A.click('#senderQueueList [data-outbox-action="start-send"]');
  await A.click('#senderQueueList [data-outbox-action="sent"]');
  d = await D(A);
  log(d.outbox[0].status === 'sent', 'Start sending -> Mark sent');

  await A.waitForTimeout(2000); // let push happen
  const server = await (await fetch(BASE + '/api/data?key=' + KEY)).json();
  log(server.data && server.data.clients.length === 1 && server.data.outbox.length === 1, 'Data reached the sync server');

  // ---- Team member B joins ----
  await join(B, KEY);
  d = await D(B);
  log(d.clients.length === 1 && d.leads.length === 1 && d.drafts.length === 2, 'B joins workspace and sees team data', JSON.stringify({ c: d.clients.length, l: d.leads.length, dr: d.drafts.length }));

  // ---- Concurrent edits: A and B both add a lead at about the same time ----
  await tab(A, 'outreach'); await tab(B, 'outreach');
  await A.click('#addLeadBtn'); await A.fill('#leadNameInput', 'Lead from A'); await A.click('#saveLeadBtn');
  await B.click('#addLeadBtn'); await B.fill('#leadNameInput', 'Lead from B'); await B.click('#saveLeadBtn');
  await A.waitForTimeout(20000); // > one poll cycle
  const dA = await D(A), dB = await D(B);
  const names = (x) => x.leads.map((l) => l.name).sort().join(',');
  log(names(dA).includes('Lead from A') && names(dA).includes('Lead from B'), 'Concurrent adds: A has both leads', names(dA));
  log(names(dB).includes('Lead from A') && names(dB).includes('Lead from B'), 'Concurrent adds: B has both leads', names(dB));

  // ---- Typing is not wiped by background sync ----
  await tab(A, 'clients');
  await A.fill('#clientGoalInput', '').catch(() => {});
  await A.fill('#clientNameInput', 'Acme Co (typing, not saved yet)');
  await tab(B, 'drafts');
  await B.fill('#draftResultsInput', 'B post'); await B.click('#saveDraftsBtn');
  await A.waitForTimeout(20000);
  const typed = await A.inputValue('#clientNameInput');
  log(typed === 'Acme Co (typing, not saved yet)', 'Unsaved typing survives a background sync', 'field now: ' + typed);

  // ---- Active client is per person? ----
  await tab(B, 'clients');
  await B.click('#addClientBtn'); await B.fill('#clientNameInput', 'Beta Ltd'); await B.click('#saveClientBtn');
  await B.click('#setActiveClientBtn');
  await A.waitForTimeout(20000);
  const aActive = (await D(A)).activeClientId, aClients = (await D(A)).clients;
  const aActiveName = (aClients.find((c) => c.id === aActive) || {}).name;
  log(aActiveName !== 'Beta Ltd', "B switching active client does not change A's active client", 'A active: ' + aActiveName);

  // ---- New member with local test data joins: must not wipe team data ----
  const C = await newMember(browser, 'C');
  await tab(C, 'clients'); await C.click('#addClientBtn'); await C.fill('#clientNameInput', 'C scratch'); await C.click('#saveClientBtn');
  for (let i = 0; i < 30; i++) { await C.click('#saveClientBtn'); } // bump local revision
  await C.waitForTimeout(1500);
  await join(C, KEY);
  await C.waitForTimeout(3000);
  const after = (await (await fetch(BASE + '/api/data?key=' + KEY)).json()).data;
  log(after.clients.some((c) => c.name.startsWith('Acme')) && after.leads.length >= 3, 'Joining with local data keeps team data on server', JSON.stringify({ clients: after.clients.map((c) => c.name), leads: after.leads.length }));
  log(!after.clients.some((c) => c.name === 'C scratch'), "Joiner's solo items stay in their own workspace");
  d = await D(C);
  log(d.clients.some((c) => c.name.startsWith('Acme')) && !d.clients.some((c) => c.name === 'C scratch'), 'Joiner sees only team items while in the team workspace');

  // ---- Delete propagates ----
  await tab(A, 'outbox');
  const before = (await D(B)).outbox.length;
  await A.waitForTimeout(800); // the page is still gliding to the top; scrolling the button away closes its menu
  await A.click('#outboxList .more-btn >> nth=0');
  await A.click('[data-menu-item="delete"]');
  await A.waitForTimeout(20000);
  log((await D(B)).outbox.length === before - 1, 'Delete on A reaches B', `B outbox ${before} -> ${(await D(B)).outbox.length}`);

  // ---- Solo / team workspace switcher ----
  const S = await newMember(browser, 'S');
  await tab(S, 'clients'); await S.click('#addClientBtn'); await S.fill('#clientNameInput', 'Solo client'); await S.click('#saveClientBtn');
  const soloKey = await S.inputValue('#syncWorkspaceInput');
  const wsOpts = () => S.$$eval('#globalWorkspaceSelect option', (o) => o.map((x) => x.textContent));
  log((await wsOpts())[0] === 'My workspace (just you)', 'New person starts in a private workspace', (await wsOpts()).join(' | '));
  S.nextPrompt = 'Agency';
  await S.selectOption('#globalWorkspaceSelect', '__new'); // prompt -> Agency, confirm -> copy items
  await S.waitForTimeout(2000);
  const teamKey = await S.inputValue('#syncWorkspaceInput');
  d = await D(S);
  log(teamKey !== soloKey && teamKey.startsWith('team-'), 'New team workspace gets its own invite code', teamKey);
  log(d.clients.some((c) => c.name === 'Solo client'), 'Creating a team can copy solo items in');
  await S.click('#addClientBtn'); await S.fill('#clientNameInput', 'Agency only'); await S.click('#saveClientBtn');
  await S.waitForTimeout(1500);
  const T = await newMember(browser, 'T');
  await tab(T, 'accounts');
  // First prompt asks for the invite code, the second for a local name.
  let prompts = 0;
  T.removeAllListeners('dialog');
  T.on('dialog', (dlg) => { prompts += 1; dlg.accept(prompts === 1 ? teamKey : 'Agency'); });
  await T.click('#joinTeamWorkspaceBtn');
  await T.waitForTimeout(2500);
  d = await D(T);
  log(d.clients.some((c) => c.name === 'Agency only') && d.clients.some((c) => c.name === 'Solo client'), 'Teammate joins with the invite code and sees team items', d.clients.map((c) => c.name).join(','));
  await S.selectOption('#globalWorkspaceSelect', soloKey);
  await S.waitForTimeout(2000);
  d = await D(S);
  log(d.clients.length === 1 && d.clients[0].name === 'Solo client', 'Switching back to private workspace shows only private items', d.clients.map((c) => c.name).join(','));
  await S.selectOption('#globalWorkspaceSelect', teamKey);
  await S.waitForTimeout(2000);
  d = await D(S);
  log(d.clients.some((c) => c.name === 'Agency only'), 'Switching to the team again shows team items');

  for (const p of [A, B, C, S, T]) log(p.errors.length === 0, `No script errors on ${p.label}`, p.errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
})();
