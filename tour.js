/**
 * "How this works": a guided practice copy of the app.
 *
 * posterix.html?practice=<page> opens in a frame over the real app. The first script in its
 * <head> has already swapped storage and network for empty stand-ins, so nothing here can see,
 * save or send anything real. This file fills those stand-ins with a made-up agency, answers
 * the app's requests, and walks the person through the page, control by control.
 */
(function () {
  'use strict';
  var practice = window.PosterixPractice;
  if (!practice || !practice.on) return;

  var DAY = 864e5;
  var NOW = Date.now();
  var ago = function (days, hours) { return new Date(NOW - days * DAY - (hours || 0) * 36e5).toISOString(); };
  var dateIn = function (days) { return new Date(NOW + days * DAY).toISOString().slice(0, 10); };
  var PAGES = ['today', 'clients', 'outreach', 'drafts', 'outbox', 'sender', 'campaigns', 'results', 'accounts'];
  var NAMES = { today: 'Today', clients: 'Clients', outreach: 'Outreach', drafts: 'Drafts', outbox: 'Outbox', sender: 'Sender', campaigns: 'Campaigns', results: 'Results', accounts: 'Accounts' };
  var asked = (/[?&]practice=([a-z]+)/.exec(location.search) || [])[1];
  var page = PAGES.indexOf(asked) >= 0 ? asked : 'today';

  // ---------- a made-up agency ----------
  function item(id, days, more) {
    var out = { id: id, createdAt: ago(days, 2), updatedAt: ago(days, 2) };
    Object.keys(more).forEach(function (k) { out[k] = more[k]; });
    return out;
  }
  function lead(id, days, name, handle, platform, stage, more) {
    var out = item(id, days, { name: name, handle: handle, platform: platform, stage: stage, listId: 'ex-list' });
    Object.keys(more || {}).forEach(function (k) { out[k] = more[k]; });
    return out;
  }
  function sample() {
    var drafts = [
      item('ex-d1', 0, { clientId: 'ex-bloom', status: 'review', content: 'We changed one thing about our morning blend and regulars noticed before we said a word. Come and guess what it is.' }),
      item('ex-d2', 1, { clientId: 'ex-bloom', status: 'keep', scheduledDate: dateIn(1), content: 'Three things we learned from a year of 6am openings: warm the cups, learn the names, never run out of oat milk.' }),
      item('ex-d3', 2, { clientId: 'ex-north', status: 'review', content: 'You do not need a two hour workout. You need the same forty minutes, three times this week.' }),
      item('ex-d4', 2, { clientId: 'ex-bloom', status: 'keep', content: 'Behind the counter: how one bag of beans becomes 60 cups.' })
    ];
    [3, 4, 4, 5, 7, 8, 8, 8, 10, 11, 12, 15, 18, 22, 23, 30].forEach(function (d, i) {
      drafts.push(item('ex-old' + i, d, { clientId: i % 3 ? 'ex-bloom' : 'ex-north', status: 'keep', content: ['Slow mornings, good coffee.', 'Your first class is on us this week.', 'New pastry on the counter from Friday.', 'What our regulars order when it rains.'][i % 4] }));
    });
    return {
      version: 2, activeClientId: 'ex-bloom', activeAccountId: 'ex-acc', promptNotes: '', updatedAt: ago(0),
      clients: [
        item('ex-bloom', 40, { name: 'Bloom Coffee', clientType: 'Café', platform: 'Instagram', goal: 'More weekday visits', tone: 'Warm, simple, a little funny', voiceProfile: 'Slow mornings, good coffee.\n\nWe opened late today. The croissants were worth it.' }),
        item('ex-north', 32, { name: 'Northside Gym', clientType: 'Gym', platform: 'Instagram', goal: 'Fill the 6am class', tone: 'Direct and encouraging', voiceProfile: '' })
      ],
      drafts: drafts,
      leadLists: [item('ex-list', 6, { name: 'Cafés near us', signal: 'you just opened a second shop', avatar: 'independent cafés', offer: '3 free short clips from your next busy morning', dailyTarget: 10 })],
      leads: [
        lead('ex-l1', 1, 'Tomi Adeyemi', '@tomibakes', 'Instagram', 'new', { company: 'Tomi Bakes', role: 'Owner', signal: 'you opened a second shop', dmDraft: 'Hi Tomi, saw the second shop open last week, congratulations. The queue video made me hungry.\n\nI make short clips for cafés. Want 3 free ones from your next busy morning?' }),
        lead('ex-l2', 1, 'Marta Silva', '@casamarta', 'Instagram', 'new', { company: 'Casa Marta', role: 'Founder', signal: 'you are hiring baristas', dmDraft: 'Hi Marta, your barista post was the friendliest job ad I have read this year.\n\nI help cafés turn mornings like yours into short clips. Can I send you one to look at?' }),
        lead('ex-l3', 2, 'Jon Reyes', 'jonreyes', 'LinkedIn', 'new', { company: 'Reyes Roastery', role: 'Head of marketing', signal: 'you launched a new website' }),
        lead('ex-l4', 5, 'Ada Obi', '@adascafe', 'Instagram', 'warm', { company: "Ada's Café", role: 'Owner', notes: 'Likes behind-the-scenes clips.' }),
        lead('ex-l5', 7, 'Sam Lee', '@samleecoffee', 'Instagram', 'replied', { company: 'Lee Coffee', role: 'Owner', notes: 'Asked about price. Send two examples.' }),
        lead('ex-l6', 12, 'Priya Nair', 'priya@example.com', 'Email', 'won', { email: 'priya@example.com', company: 'Nair Teas', role: 'Founder' })
      ],
      accounts: [item('ex-acc', 30, { platform: 'Instagram', handle: '@youragency', status: 'connected' })],
      outbox: [
        item('ex-m1', 0, { accountId: 'ex-acc', channel: 'Instagram DM', recipient: '@adascafe', leadId: 'ex-l4', status: 'draft', message: 'Hi Ada, here is the clip I promised, cut from your Saturday video. Want two more like it for next week?' }),
        item('ex-m2', 0, { accountId: 'ex-acc', channel: 'Instagram DM', recipient: '@samleecoffee', leadId: 'ex-l5', status: 'approved', approvedAt: ago(0, 1), message: 'Hi Sam, two examples as promised. The second one is closest to your shop. Free on Thursday for ten minutes?' }),
        item('ex-m3', 3, { accountId: 'ex-acc', channel: 'Instagram DM', recipient: '@adascafe', leadId: 'ex-l4', status: 'sent', sentAt: ago(3), message: 'Hi Ada, loved the Saturday queue video. Mind if I cut a clip from it for you?' }),
        item('ex-m4', 6, { accountId: 'ex-acc', channel: 'Instagram DM', recipient: '@samleecoffee', leadId: 'ex-l5', status: 'sent', sentAt: ago(6), repliedAt: ago(4), message: 'Hi Sam, your new roast looks great. Do you make your own videos?' }),
        item('ex-m5', 9, { accountId: '', channel: 'Email', recipient: 'priya@example.com', leadId: 'ex-l6', subject: 'Three clips for Nair Teas', status: 'sent', sentAt: ago(9), repliedAt: ago(8), message: 'Hi Priya, here are the three clips.' })
      ],
      campaigns: [
        item('ex-c1', 9, { name: 'Bloom summer clips', type: 'clipping', status: 'live', clientId: 'ex-bloom', brand: 'Bloom Coffee', currency: 'USD', rate: 2, capPerItem: 60, budget: 500, startDate: dateIn(-9), endDate: dateIn(12), platforms: 'TikTok, Instagram', brief: 'Short clips of real mornings in the shop. Show the coffee in the first two seconds.', rules: 'Tag the shop. No other brands in the shot.' }),
        item('ex-c2', 20, { name: 'Northside member stories', type: 'ugc', status: 'planning', clientId: 'ex-north', brand: 'Northside Gym', currency: 'USD', budget: 300 })
      ],
      campaignItems: [
        item('ex-i1', 4, { campaignId: 'ex-c1', title: 'Morning rush in 15 seconds', person: '@clipsbyefe', status: 'submitted', views: 18400, amount: 0 }),
        item('ex-i2', 6, { campaignId: 'ex-c1', title: 'Latte art fail', person: '@dailycuts', status: 'approved', views: 26100, rulesOk: true }),
        item('ex-i3', 8, { campaignId: 'ex-c1', title: 'The 6am regular', person: '@clipsbyefe', status: 'paid', paid: true, views: 9200, amount: 18.4, rulesOk: true })
      ],
      approvals: [item('ex-a1', 1, { clientId: 'ex-bloom', draftId: 'ex-d2', state: 'approved', content: drafts[1].content, answeredBy: 'Lena', sentAt: ago(2), answeredAt: ago(1) })],
      clientMessages: [item('ex-q1', 0, { clientId: 'ex-bloom', kind: 'request', from: 'client', by: 'Lena', text: 'Can we post something about the new cinnamon roll before the weekend?' })]
    };
  }

  // ---------- made-up results ----------
  function wave(i, seed) { return 0.72 + 0.5 * Math.abs(Math.sin(i * 1.7 + seed)) + 0.2 * Math.abs(Math.sin(i * 0.6 + seed * 2)); }
  function profile(id, kind, platform, handle, name, n, days) {
    var followers = [], interactions = [], total = 0, posts = 0, i;
    for (i = days; i >= 0; i -= Math.max(1, Math.round(days / 30))) {
      followers.push({ date: dateIn(-i), value: Math.round(n.start + (n.now - n.start) * Math.pow(1 - i / days, 0.85)) });
      var v = Math.round(n.perPost * n.week / 7 * wave(i, n.seed));
      total += v; posts += 1;
      interactions.push({ date: dateIn(-i), value: v, posts: 1 });
    }
    var pct = (n.now - n.start) / n.start * 100;
    return {
      id: id, kind: kind, platform: platform, handle: handle, name: name, accountId: '', source: 'read', readAt: ago(0, 1), error: '',
      series: { followers: followers, interactions: interactions },
      topPosts: n.top ? [{ id: id + 't', text: n.top, url: '', at: ago(5), interactions: Math.round(n.perPost * 2.4), saved: false }] : [],
      summary: {
        hasData: true, followers: n.now, followersAsOf: dateIn(0), followersStart: n.start, followersSince: dateIn(-days), followersPct: pct,
        posts: Math.round(n.week * days / 7), postsPrev: Math.round(n.week * days / 8), interactions: total, interactionsPrev: Math.round(total * 0.8), interactionsPct: 25,
        perPost: n.perPost, perPostPrev: n.perPost * 0.85, perPostPct: 17, views: total * 14, viewsPrev: total * 11, postsPerWeek: n.week, perThousand: n.perPost / n.now * 1000,
        measured: posts, media: null, best: n.best ? { text: n.best, url: '', at: ago(6), interactions: Math.round(n.perPost * 3.1), views: null, times: 3.1 } : null,
        stale: '', partialFrom: '', direction: pct > 1 ? 'up' : pct < -1 ? 'down' : 'flat', videoShare: 0.4, mediaShare: 0.8
      }
    };
  }
  function results(client, days) {
    var bloom = client !== 'ex-north';
    return {
      ok: true, days: days, platforms: {}, topics: '', youtube: false, ai: true, news: [], newsFailed: false, read: null, rivalRead: null,
      profiles: bloom ? [
        profile('ex-r1', 'own', 'instagram', 'bloomcoffee', 'Bloom Coffee', { start: 4120, now: 4680, perPost: 212, week: 5, seed: 1, best: 'Behind the counter: how one bag of beans becomes 60 cups.' }, days),
        profile('ex-r2', 'own', 'tiktok', 'bloomcoffee', 'Bloom Coffee', { start: 1510, now: 1890, perPost: 340, week: 3, seed: 2, best: 'Morning rush in 15 seconds' }, days),
        profile('ex-r3', 'own', 'facebook', 'bloomcoffeeshop', 'Bloom Coffee', { start: 2210, now: 2190, perPost: 24, week: 2, seed: 3 }, days),
        profile('ex-r4', 'competitor', 'instagram', 'dailygrind', 'Daily Grind', { start: 9100, now: 9350, perPost: 260, week: 7, seed: 4, top: 'Name this drink and it goes on the menu.' }, days)
      ] : [profile('ex-r5', 'own', 'instagram', 'northsidegym', 'Northside Gym', { start: 2600, now: 2710, perPost: 88, week: 4, seed: 5 }, days)]
    };
  }

  // ---------- answers for the app's requests; nothing leaves this file ----------
  practice.answer = function (url, options) {
    var route = url.replace(/^https?:\/\/[^/]+/, '');
    var path = route.split('?')[0];
    var query = new URLSearchParams(route.split('?')[1] || '');
    var body = {};
    try { body = JSON.parse(options.body || '{}'); } catch (e) { /* not JSON */ }
    var reply = { ok: false, error: 'This is practice, so nothing is really sent or connected.' };
    if (path === '/api/health') reply = { ok: true };
    else if (path === '/api/auth/me') reply = { ok: true, auth: { required: false }, user: { id: 'you', name: 'You', email: 'you@example.com' }, workspaces: [{ key: 'practice', name: 'Practice agency', kind: 'solo', role: 'owner', memberCount: 1 }] };
    else if (path === '/api/oauth-connections') reply = { ok: true, connections: [], address: 'https://posterix.vercel.app/api/mcp' };
    else if (path === '/api/data') reply = { ok: true };
    else if (path === '/api/ai/status') reply = { ok: true, configured: true, usedToday: 0, dailyCap: 50 };
    else if (path === '/api/ai/run') reply = body.task === 'reply'
      ? { ok: true, text: 'Thank you, Sam. For a shop your size it starts at 300 a month, and the first three clips are free so you can judge the work. Shall I show you on Thursday?' }
      : body.task === 'opener' ? { ok: true, text: 'Hi Jon, the new website looks sharp, the roasting page especially.\n\nI make short clips for cafés. Want 3 free ones from your next busy morning?' } : reply;
    else if (path === '/api/google/status') reply = { ok: true, configured: true, connected: false };
    else if (path === '/api/social/status') reply = { ok: true, providers: { bluesky: true, zernio: true }, x: { posting: false, stats: false }, accounts: [], postedToday: 0, dailyCap: 25 };
    else if (path === '/api/prepare/status') reply = { ok: true, configured: true, on: false };
    else if (path === '/api/prepare/settings') reply = { ok: true, configured: true, on: !!body.on };
    else if (path === '/api/client/links') reply = { ok: true, links: {}, brand: { name: '', logo: '' } };
    else if (path === '/api/client/create') reply = { ok: true, link: { url: 'https://posterix.example/client/practice', lastSeenAt: '' } };
    else if (path === '/api/client/revoke') reply = { ok: true };
    else if (path === '/api/client/outreach') reply = { ok: true, outreach: { show: body.show, lists: body.lists || [] } };
    else if (path === '/api/results/get' || path === '/api/results/refresh') {
      reply = results(query.get('client') || body.clientId, Number(query.get('days') || body.days) || 30);
    }
    return Promise.resolve(new Response(JSON.stringify(reply), { status: reply.ok ? 200 : 400, headers: { 'Content-Type': 'application/json' } }));
  };

  var store = window.localStorage;
  store.setItem('posterix_settings', JSON.stringify({ workspaceKey: 'practice', syncEnabled: true, workspaces: [{ key: 'practice', name: 'Practice agency', kind: 'solo' }] }));
  store.setItem('posterix_data', JSON.stringify(sample()));
  store.setItem('posterix_active_tab', page);
  store.setItem('posterix_start', JSON.stringify({ practice: { hidden: true } }));
  practice.ready = true;
  practice.skipped = [];

  // ---------- what each page shows ----------
  // sel: the control (first one on screen wins). press / type: the person really does it.
  // until: what has to be on screen before moving on. phone / desk: only on that layout.
  // near: the stop belongs to a panel that must be open; press this first if it is not.
  var TOURS = {
    today: [
      { sel: '#tab-today .greet', title: 'Start your day here', text: 'This is Today. It says how much is waiting for you, so you know where to begin.' },
      { sel: '#needsStartBtn, #greetReviewBtn, .greet-actions [data-clear-day]', press: true, until: '#clearDay[open] #cdStack .is-top', title: 'Clear your day', text: 'Posts to check, messages to approve and answers from clients all land in one pile.', ask: 'Press it to open the pile.' },
      { sel: '#cdStack .is-top', title: 'One thing at a time', text: 'Each card tells you what it is and who it is from. Read it, or change the words first with Edit.' },
      { sel: '#clearDay [data-cd="yes"]', press: true, title: 'Say yes', text: 'Yes deals with this card and brings up the next. Not now keeps it for later. Nothing is sent to anyone from here without you.', ask: 'Press it to clear this card.' },
      { sel: '#clearDay [data-cd="close"]', press: true, until: function () { return !document.querySelector('#clearDay[open]'); }, title: 'Stop whenever you like', text: 'The rest of the pile waits for you.', ask: 'Close it to go back to Today.' },
      { sel: '#tab-today .kpi-row', title: 'Your numbers', text: 'How many drafts, messages and leads you have. Press a number to open its page.' },
      { sel: '#tab-today .chart-main', title: 'How the work is going', text: 'Your last two weeks, day by day. Switch it between drafts, messages, replies and new leads.' },
      { sel: '#sidebar, #sbOpenBtn', title: 'Every page is in this menu', text: 'Clients, Outreach, Campaigns, Results and the rest. Each page has its own "How this works".' },
      { sel: '#guideFab', title: 'Not sure what to do?', text: 'Say it in your own words, like "book a call with Dana", and Posty takes you there step by step.' }
    ],
    clients: [
      { sel: '#tab-clients .clients-list-card', title: 'Everyone you work for', text: 'Each client keeps their own drafts, results and private page.' },
      { sel: '#clientInbox', title: 'Messages from your clients', text: 'When a client asks for a post from their page, it shows up here. Turn it into a draft or write back.' },
      { sel: '#addClientBtn', press: true, until: '#clientNameInput', title: 'Add a client', text: 'This is the first thing to do in Posterix.', ask: 'Press it to add one.' },
      { sel: '#clientNameInput', type: "Kola's Bakery", title: 'A name is enough', text: 'Everything else can wait.', ask: 'Type any name.' },
      { sel: '#saveClientBtn, .px-sheet-done', press: true, until: '[data-client-id]', title: 'Save it', text: 'They join your list, ready for drafts and leads.', ask: 'Press it to save.' },
      { sel: '#shareClientBtn', near: '[data-client-id].selected, [data-client-id]', press: true, until: '#clientLinkUrl', title: 'Give them their own page', text: 'One private link where they approve posts and see results. They need no account, and never see your leads or other clients.', ask: 'Press it to make the link.' },
      { sel: '#clientLinkPanel', near: '[data-client-id].selected, [data-client-id]', title: 'Send this link', text: 'Copy it into an email or chat. You can replace it or turn it off at any time.' },
      { sel: '#clientMore', near: '[data-client-id].selected, [data-client-id]', title: 'Make posts sound like them', text: 'Later, paste a few of their posts here. New posts then copy the way they write.' }
    ],
    outreach: [
      { sel: '#leadImportBtn', press: true, until: '#leadImport:not([hidden]) #leadImportBody', title: 'Bring in your leads', text: 'Leads are the people you want as clients. If they are in Google Sheets or Excel, bring them all at once.', ask: 'Press it to see how.' },
      { sel: '#leadImport', title: 'Paste or upload', text: 'Copy the rows from your sheet and paste them, or upload a CSV file. You check every column before anything is saved.' },
      { sel: '#leadImportCloseBtn', press: true, until: function () { return document.getElementById('leadImport').hidden; }, title: 'Leads are already in here', text: 'This practice list has some, so you can skip the import.', ask: 'Close it to see them.' },
      { sel: '#dmQueue .dm-row', title: "Today's DMs", text: 'The people to message today, each with a message ready. Change the words right here if you want to.' },
      { sel: '#dmQueue [data-queue-action="copy-open"]', title: 'Copy, then send it yourself', text: 'This copies the message and opens their profile. You paste and send it. Posterix never sends DMs for you, which keeps your account safe.' },
      { sel: '#dmQueue [data-queue-action="sent"]', press: true, title: 'Tell Posterix it went out', text: 'The next person moves up, and you get a reminder if nobody answers.', ask: 'Press Mark sent.' },
      { sel: '#listSettings', title: 'Set up the list', text: 'How many people a day, and the opening message for anyone without one of their own.' },
      { sel: '#outreachLayout .outreach-list-card', title: 'Everyone and where they stand', text: 'New, warm, replied, won or lost. Press a stage to see only those people.' },
      { sel: '[data-lead-id="ex-l5"]', press: true, until: '#leadReplyInput', title: 'Open a person', text: 'Sam answered and asked about the price.', ask: 'Press Sam.' },
      { sel: '#leadReplyInput', near: '[data-lead-id="ex-l5"]', type: 'Looks good. How much is it a month?', title: 'When someone replies', text: 'Paste what they said.', ask: 'Type or paste their reply.' },
      { sel: '#leadReplyBtn', near: '[data-lead-id="ex-l5"]', press: true, until: '#leadReplyOutput', title: 'Get your next message', text: 'Posty suggests an answer from what you know about them. You read it and send it.', ask: 'Press it.' },
      { sel: '#leadReplyOutput', near: '[data-lead-id="ex-l5"]', title: 'Make it yours', text: 'Change anything, then use it in a message.' }
    ],
    drafts: [
      { sel: '#promptNotes', type: 'New cinnamon roll, only on Fridays, ask people to guess the secret spice', title: 'Start with rough notes', text: 'No need to write well here. Say what the post is about.', ask: 'Type a few words.' },
      { sel: '#buildPromptBtn', press: true, until: function () { var p = document.getElementById('promptOutput'); return !!p && (p.value || p.textContent || '').length > 60; }, title: 'Turn notes into a prompt', text: 'Posterix adds what it knows about this client and how they write.', ask: 'Press it.' },
      { sel: '#promptOutput', title: 'Your prompt', text: 'Copy it into Claude, ChatGPT or any AI app, and it writes the posts.' },
      { sel: '#draftResultsInput', type: 'Fridays smell different in here. New cinnamon roll, one secret spice. First right guess eats free.', title: 'Bring the posts back', text: 'Paste what the AI wrote. Several posts at once is fine.', ask: 'Paste or type a post.' },
      { sel: '#saveDraftsBtn', press: true, title: 'Save as drafts', text: 'Each post becomes its own draft below.', ask: 'Press Split into drafts.' },
      { sel: '#draftsList .draft-card', title: 'Decide on each one', text: 'Keep it, edit it or skip it, and give it a date. With an account connected you can also publish it from here.' },
      { sel: '#draftStatusFilter + *, #draftStatusFilter', title: 'Find the right ones', text: 'Show only the drafts that need a decision, or only the ones you kept.' }
    ],
    outbox: [
      { sel: '#newOutboxBtn', press: true, until: '#outboxRecipientInput', title: 'Write a message', text: 'For one person, by DM or by email.', ask: 'Press it to start one.' },
      { sel: '#outboxRecipientInput', near: '#newOutboxBtn', type: '@casamarta', title: 'Who is it for?', text: 'Their handle, or an email address if you picked email.', ask: 'Type a handle.' },
      { sel: '#outboxMessageInput', near: '#newOutboxBtn', type: 'Hi Marta, here is the clip from Saturday. What do you think?', title: 'What do you want to say?', text: 'Messages you use often can be saved as templates.', ask: 'Type a short message.' },
      { sel: '#saveOutboxDraftBtn', near: '#newOutboxBtn', press: true, title: 'Save it as a draft', text: 'Nothing goes out yet.', ask: 'Press it.' },
      { sel: '#outboxList .outbox-card, #outboxList [data-outbox-id]', title: 'Where every message stands', text: 'Draft, approved, sent or replied. One look tells you what is next.' },
      { sel: '#outboxList [data-outbox-action="approve"]', press: true, title: 'Approve it', text: 'Approving means the words are right. It then waits in Sender until you send it.', ask: 'Press Approve.' },
      { sel: '#outboxStatusFilter + *, #outboxStatusFilter', title: 'See only what you need', text: 'For example, only the messages that still wait for your yes.' }
    ],
    sender: [
      { sel: '#senderQueueList [data-outbox-id]', title: 'Approved and ready', text: 'Only messages you said yes to in Outbox come here.' },
      { sel: '#senderQueueList [data-outbox-action="start-send"]', press: true, until: '#senderQueueList [data-outbox-action="sent"]', title: 'Send it', text: 'For a DM this opens the person\'s profile and you send it by hand. With Gmail connected, emails can go straight from here.', ask: 'Press it. In practice nothing opens.' },
      { sel: '#senderQueueList [data-outbox-action="sent"]', press: true, until: function () { return !document.querySelector('#senderQueueList [data-outbox-action="sent"]'); }, title: 'Say that it went out', text: 'Posterix then watches the days and tells you when to follow up.', ask: 'Press Mark sent.' },
      { sel: '#senderQueueList', title: 'All sent', text: 'When this is empty you are done. A reply or a follow-up shows up in Outbox and on Today.' }
    ],
    campaigns: [
      { sel: '#campaignsList', title: 'Clips, creators and ads', text: 'One campaign for each job where other people make things for a client and get paid.' },
      { sel: '#addCampaignBtn', title: 'Start your own', text: 'Choose clipping, UGC or paid ads, then fill in the pay and the brief.' },
      { sel: '#campaignStats', near: '#campaignsList [data-campaign-id="ex-c1"]', title: 'Views and money', text: 'How many views came in, what you owe, and how much of the budget is left.' },
      { sel: '#campaignItems > *:first-child', near: '#campaignsList [data-campaign-id="ex-c1"]', title: 'Every clip, one row each', text: 'Who made it, the link and the views. Approve it when it follows the rules, then mark it paid.' },
      { sel: '#addCampaignItemBtn', near: '#campaignsList [data-campaign-id="ex-c1"]', press: true, title: 'Add a clip', text: 'When someone sends you one, it goes on the list.', ask: 'Press it to add a row.' },
      { sel: '#campaignBriefInput', near: '#campaignsList [data-campaign-id="ex-c1"]', title: 'The brief', text: 'What to make and what is not allowed. Send the same words to everybody.' }
    ],
    results: [
      { sel: '.rs-compare', title: 'Which platform works best?', text: 'All of this client\'s accounts side by side. The longest bar is the strongest.' },
      { sel: '.rs-compare [data-rs-metric="perPost"]', press: true, title: 'Change what you compare', text: 'Growth, likes per post, views or followers.', ask: 'Press Per post.' },
      { sel: '.rs-compare .rs-bar[aria-pressed="false"]', press: true, title: 'Look closer at one account', text: 'Every bar opens the story behind it.', ask: 'Press this bar.' },
      { sel: '.rs-one', title: 'How it has been going', text: 'Followers and likes over time, with the best post of the period.' },
      { sel: '[data-rs-view="rivals"]', press: true, until: '[data-rs-view="rivals"][aria-pressed="true"]', title: 'Against the competition', text: 'Add the accounts your client competes with and compare them fairly.', ask: 'Press Competitors.' },
      { sel: '.rs-versus, .rs-col .card', title: 'Who is ahead', text: 'Your client next to each competitor on the same platform. Posty can explain what the others do better.' },
      { sel: '#resultsActions .btn', title: 'Add accounts here', text: 'Some networks fill in on their own. For the others you type the numbers in, about a minute a week.' }
    ],
    accounts: [
      { sel: '#postingCard', title: 'Post from Posterix', text: 'Connect Bluesky, LinkedIn and others once. Drafts you approve can then be published or scheduled from here.' },
      { sel: '#gmailCard', title: 'Send email from your own address', text: 'Connect Gmail and approved emails go out as you, one at a time, each after you confirm it.' },
      { sel: '#aiAppsCard', title: 'Work from Claude or ChatGPT', text: 'Connect them and they can add leads and DMs to Posterix for you. They cannot send or delete anything.' },
      { sel: '#newTeamWorkspaceBtn', title: 'Work with a team', text: 'A team workspace shares clients, drafts and messages with the people you invite.' },
      { sel: '#exportBtn', title: 'Keep a copy', text: 'Save a backup file of everything, and restore it here if you ever need to.' }
    ]
  };

  // ---------- the guide on top of the page ----------
  var HAND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l14 8.2-6.3 1.5L9.4 19z" fill="#fff" stroke="#16190a" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var layer, hole, card, hand;
  var steps = [], at = -1, target = null, busy = false, free = false, run = 0, lastBox = '', settled = 0;
  var $ = function (sel) { return document.querySelector(sel); };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  function onScreen(el) {
    if (!el || !el.getClientRects().length) return false;
    var style = getComputedStyle(el), r = el.getBoundingClientRect();
    return style.visibility !== 'hidden' && r.width > 4 && r.height > 4 && r.right > 4 && r.left < innerWidth - 4;
  }
  // Selectors are tried in the order written, so the best control for this layout wins.
  function find(sel) {
    var list = sel.split(/,\s*/);
    for (var i = 0; i < list.length; i += 1) {
      var hit = Array.prototype.find.call(document.querySelectorAll(list[i]), onScreen);
      if (hit) return hit;
    }
    return null;
  }
  function until(test, ms) {
    var end = Date.now() + ms;
    return new Promise(function (done) {
      (function look() {
        var v = test();
        if (v || Date.now() > end) done(v || null); else setTimeout(look, 60);
      })();
    });
  }
  function reached(step) {
    if (!step.until) return true;
    return typeof step.until === 'function' ? step.until() : !!find(step.until);
  }
  // A pop-up on top makes the rest of the page unreachable, so the guide moves inside it.
  function home() {
    var open = document.querySelectorAll('dialog[open]');
    var host = open.length ? open[open.length - 1] : document.body;
    if (layer.parentNode !== host) { host.appendChild(layer); return true; }
    return false;
  }
  function scroller(el) {
    for (var p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
    }
    return getComputedStyle(el).position === 'fixed' ? null : document.scrollingElement;
  }
  function bring(el, now) {
    var narrow = innerWidth <= 700, r = el.getBoundingClientRect(), box = scroller(el);
    if (!box) return;
    var top = 84, room = innerHeight - top - (narrow ? card.offsetHeight + 34 : 40);
    var want = top + Math.max(0, (room - r.height) / 2);
    if (r.top >= top && r.bottom <= top + room) return;
    box.scrollBy({ top: r.top - want, behavior: still || now ? 'instant' : 'smooth' });
  }

  function place() {
    if (!layer) return;
    if (!free && home() && card) card.focus({ preventScroll: true });
    if (!free && target) {
      if (!target.isConnected || !onScreen(target)) target = find(steps[at].sel) || target;
      var r = target.getBoundingClientRect(), pad = 8, W = innerWidth, H = innerHeight;
      var x = Math.max(4, r.left - pad), y = Math.max(4, r.top - pad);
      var w = Math.min(W - 4, r.right + pad) - x, h = Math.max(24, Math.min(H - 4, r.bottom + pad) - y);
      var box = [x, y, w, h, W, H, card.offsetHeight].map(Math.round).join();
      if (box !== lastBox) {
        lastBox = box;
        settled = Date.now();
        hole.style.transform = 'translate(' + x + 'px,' + y + 'px)';
        hole.style.width = w + 'px'; hole.style.height = h + 'px';
        var cw = card.offsetWidth, ch = card.offsetHeight, gap = 14, cx, cy;
        var fitY = function (v) { return Math.max(12, Math.min(H - ch - 12, v)); };
        if (W <= 700) { cx = (W - cw) / 2; cy = y + h + gap + ch > H - 10 && y > ch + gap + 10 ? y - gap - ch : H - ch - 10; if (y + h + gap < H - ch - 10 && y > H / 2) cy = y + h + gap; }
        else if (x + w + gap + cw < W - 12) { cx = x + w + gap; cy = fitY(y); }
        else if (x - gap - cw > 12) { cx = x - gap - cw; cy = fitY(y); }
        else if (y + h + gap + ch < H - 12) { cx = Math.max(12, Math.min(W - cw - 12, x)); cy = y + h + gap; }
        else if (y - gap - ch > 12) { cx = Math.max(12, Math.min(W - cw - 12, x)); cy = y - gap - ch; }
        else { cx = W - cw - 24; cy = H - ch - 24; }
        card.style.transform = 'translate(' + Math.round(cx) + 'px,' + Math.round(cy) + 'px)';
      }
    }
    requestAnimationFrame(place);
  }

  function button(act, label, kind) { return '<button type="button" class="tour-btn ' + (kind || '') + '" data-tour="' + act + '">' + label + '</button>'; }
  function draw(html, last) {
    card.classList.toggle('is-last', !!last);
    card.innerHTML = html;
    lastBox = '';
  }

  function show(i) {
    var step = steps[i], mine = ++run;
    at = i; busy = true;
    layer.classList.remove('is-try');
    return Promise.resolve(find(step.sel)).then(function (hit) {
      if (hit || !step.near) return;
      return until(function () { return find(step.near); }, 1500).then(function (opener) { if (opener) { allowed = true; opener.click(); allowed = false; } return wait(350); });
    }).then(function () { return until(function () { return find(step.sel); }, 2500); }).then(function (el) {
      if (mine !== run) return;
      if (!el) { practice.skipped.push(page + ':' + step.sel); return i + 1 < steps.length ? show(i + 1) : finish(); }
      target = practice.target = el;
      if (el.tagName === 'DETAILS') el.open = true;
      layer.classList.toggle('is-try', !!(step.press || step.type));
      draw('<div class="tour-top"><span class="tour-bar" aria-hidden="true">' + steps.map(function (_, n) { return '<i class="' + (n <= i ? 'is-on' : '') + '"></i>'; }).join('') + '</span><span class="tour-n">' + (i + 1) + ' of ' + steps.length + '</span></div>' +
        '<h3 id="tourTitle">' + step.title + '</h3><p>' + step.text + '</p>' + (step.ask ? '<p class="tour-do">' + step.ask + '</p>' : '') +
        '<div class="tour-acts">' + (step.press || step.type ? button('demo', 'Do it for me', 'is-plain') : button('next', i + 1 < steps.length ? 'Next' : 'Done')) +
        (step.type ? '<button type="button" class="tour-btn" data-tour="next" id="tourTyped" hidden>Next</button>' : '') +
        (step.press || step.type ? button('skip', 'Skip', 'is-text is-end') : '') + '</div>');
      home();
      bring(el);
      card.focus({ preventScroll: true });
      practice.step = page + ':' + i;
      // The page may still be drawing or scrolling by itself, so check again that it is in view.
      var again = function () { if (mine === run && !busy && Date.now() - settled > 150) bring(target, true); };
      return wait(still ? 60 : 420).then(function () {
        if (mine !== run) return;
        busy = false; again();
        [700, 1300, 2000, 2800].forEach(function (ms) { setTimeout(again, ms); });
        practice.settled = page + ':' + i;
      });
    });
  }
  function next() { return at + 1 < steps.length ? show(at + 1) : finish(); }
  function finish() {
    run += 1; busy = false; target = null; at = steps.length;
    layer.classList.remove('is-try');
    layer.classList.add('is-end');
    tell('done');
    practice.step = practice.settled = page + ':end';
    var after = PAGES[PAGES.indexOf(page) + 1];
    hole.style.width = hole.style.height = '0px';
    draw('<h3 id="tourTitle">That is ' + NAMES[page] + '</h3><p>' + (after ? 'Do it for real now, or see the next page.' : 'You have reached the last page. Time to do it for real.') + '</p><div class="tour-acts">' +
      button('use', 'Try it with my own work') + (after ? button('page', 'Next: ' + NAMES[after], 'is-plain') : '') + button('free', 'Look around the practice copy', 'is-text') + '</div>', true);
    home();
    card.style.transform = 'translate(' + Math.round((innerWidth - card.offsetWidth) / 2) + 'px,' + Math.round((innerHeight - card.offsetHeight) / 2) + 'px)';
    card.focus({ preventScroll: true });
  }

  // After the real control was pressed: wait for the app to react, then carry on.
  function pressed() {
    if (busy) return;
    var step = steps[at], mine = run;
    busy = true;
    layer.classList.remove('is-try');
    wait(still ? 60 : 500).then(function () { return until(function () { return reached(step); }, 4000); }).then(function () { if (mine === run) next(); });
  }
  function typed() {
    var ok = target && target.value.trim().length > 1, btn = $('#tourTyped'), demo = card.querySelector('[data-tour="demo"]');
    if (btn) { btn.hidden = !ok; if (demo) demo.hidden = ok; }
  }
  // Shows how it is done: a pointer goes to the control and uses it.
  function demo() {
    if (busy || !target) return;
    var step = steps[at], el = target, mine = run;
    busy = true;
    var from = card.getBoundingClientRect(), to = el.getBoundingClientRect();
    var tx = to.left + Math.min(to.width / 2, 160), ty = to.top + Math.min(to.height / 2, 40);
    var move = still || !hand.animate ? Promise.resolve() : hand.animate([
      { opacity: 0, transform: 'translate(' + (from.left + 60) + 'px,' + (from.bottom - 40) + 'px)' }, { opacity: 1, offset: 0.2 },
      { opacity: 1, transform: 'translate(' + tx + 'px,' + ty + 'px)', offset: 0.8 }, { opacity: 1, transform: 'translate(' + tx + 'px,' + ty + 'px) scale(0.82)', offset: 0.9 },
      { opacity: 1, transform: 'translate(' + tx + 'px,' + ty + 'px)' }
    ], { duration: 950, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' }).finished.catch(function () {});
    move.then(function () {
      if (mine !== run) return;
      busy = false;
      el = target;
      if (step.press) { allowed = true; el.click(); allowed = false; pressed(); return; }
      busy = true;
      var text = step.type, n = still ? text.length : 0;
      el.value = '';
      (function key() {
        if (mine !== run) return;
        n = Math.min(text.length, n + 2);
        el.value = text.slice(0, n);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        if (n < text.length) { setTimeout(key, 26); return; }
        el.dispatchEvent(new Event('change', { bubbles: true }));
        wait(still ? 0 : 650).then(function () { if (mine === run) { busy = false; next(); } });
      })();
    });
  }

  function tell(type) { window.parent.postMessage({ posterix: 'tour', type: type, page: page }, location.origin); }
  function outside() {
    var toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = 'This is practice, so nothing opens or connects.';
    toast.className = 'toast show';
    setTimeout(function () { toast.className = 'toast'; }, 2600);
  }
  practice.outside = outside;

  // Controls that would leave the practice copy or touch the device.
  var LEAVES = '#connectGmailBtn, #postingConnectBtn, #exportBtn, #importBtn, #enableNotificationsBtn, #installAppBtn, #signOutBtn, #syncUrlInput, #saveSyncSettingsBtn, #newTeamWorkspaceBtn, #joinTeamWorkspaceBtn, a[href]:not([href^="#"])';
  var allowed = false;
  function guard(e) {
    if (!(e.target instanceof Element)) return;
    if (e.type === 'click' && e.target.closest(LEAVES) && !(layer && layer.contains(e.target))) {
      e.preventDefault(); e.stopImmediatePropagation(); outside(); return;
    }
    if (free || at < 0 || allowed || layer.contains(e.target)) return;
    var step = steps[at] || {};
    if (!busy && target && target.contains(e.target) && (step.press || step.type)) {
      if (e.type === 'click' && step.press) setTimeout(pressed, 0);
      return;
    }
    e.stopImmediatePropagation();
    if (e.type !== 'pointerdown') e.preventDefault();
    if (e.type === 'click' && !busy) { card.classList.remove('is-nudged'); void card.offsetWidth; card.classList.add('is-nudged'); }
  }
  ['click', 'pointerdown', 'mousedown', 'dblclick', 'contextmenu'].forEach(function (t) { window.addEventListener(t, guard, true); });
  window.addEventListener('input', function (e) { if (!free && at >= 0 && e.target === target) typed(); }, true);
  window.addEventListener('cancel', function (e) { if (!free) e.preventDefault(); }, true);
  window.addEventListener('keydown', function (e) {
    if (!layer) return;
    if (free) { if (e.key === 'Escape' && !$('dialog[open]')) tell('exit'); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); tell('exit'); return; }
    var step = steps[at] || {}, mine = card.contains(e.target), real = target && target.contains(e.target) && (step.press || step.type);
    if (e.key === 'Tab') {
      var q = 'button, [href], input, textarea, select';
      var list = Array.prototype.slice.call(card.querySelectorAll(q));
      if (target && (step.press || step.type)) list = [target].concat(list);
      list = list.filter(onScreen);
      if (!list.length) return;
      var i = list.indexOf(document.activeElement);
      e.preventDefault(); e.stopImmediatePropagation();
      list[(i + (e.shiftKey ? (i < 0 ? 0 : -1) : 1) + list.length) % list.length].focus();
      return;
    }
    if (mine && e.key === 'ArrowRight' && card.querySelector('[data-tour="next"]:not([hidden])')) { next(); return; }
    // The app's own shortcuts stay quiet, except inside the control being tried.
    if (!real || (step.type && e.key !== 'Enter')) e.stopPropagation();
    if (!mine && !real) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  function onCard(e) {
    var btn = e.target.closest('[data-tour]');
    if (!btn) return;
    var act = btn.getAttribute('data-tour');
    if (act === 'demo') demo();
    else if (act === 'skip') { busy = false; next(); }
    else if (act === 'next') { if (!busy) next(); }
    else if (act === 'use') tell('use');
    else if (act === 'page') open(PAGES[PAGES.indexOf(page) + 1]);
    else if (act === 'free') { free = true; practice.free = true; layer.classList.add('is-free'); }
  }
  // Every page starts from the same fresh example.
  function open(name) { location.replace(location.pathname + '?practice=' + name); }
  practice.open = open;

  document.addEventListener('DOMContentLoaded', function () {
    layer = document.createElement('div');
    layer.className = 'tour';
    layer.innerHTML = '<div class="tour-hole"></div><div class="tour-card" role="dialog" aria-labelledby="tourTitle" tabindex="-1"></div><div class="tour-hand">' + HAND + '</div>';
    hole = layer.children[0]; card = layer.children[1]; hand = layer.children[2];
    card.addEventListener('click', onCard);
    document.body.appendChild(layer);
    steps = TOURS[page];
    practice.steps = steps;
    tell('ready');
    // Give the page a moment to draw itself before pointing at it.
    until(function () { return window.Posterix && window.Posterix.app.canSync() && (page !== 'results' || $('.rs-compare')); }, 5000)
      .then(function () { return wait(still ? 0 : 350); })
      .then(function () { requestAnimationFrame(place); show(0); });
  });
})();
