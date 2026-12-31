/**
 * The Results screen. Shows every account of the active client side by side,
 * explains the changes with AI, and compares the client with its competitors.
 * All arithmetic happens on the server (lib/results.js); this file draws it.
 */
(() => {
  'use strict';
  const body = document.getElementById('resultsBody');
  const actions = document.getElementById('resultsActions');
  if (!body || !window.Posterix || !window.Posterix.app) return;
  const app = window.Posterix.app;
  const esc = app.escapeHtml;

  const NAMES = { twitter: 'X (Twitter)', linkedin: 'LinkedIn', facebook: 'Facebook', instagram: 'Instagram', coinmarketcap: 'CoinMarketCap', tiktok: 'TikTok', youtube: 'YouTube', threads: 'Threads', bluesky: 'Bluesky', telegram: 'Telegram', discord: 'Discord', reddit: 'Reddit', pinterest: 'Pinterest', other: 'Other' };
  const METRICS = [
    { id: 'followersPct', label: 'Follower growth', sub: (d) => `Change in followers over the last ${d} days`, show: pctText },
    { id: 'perPost', label: 'Per post', sub: () => 'Average likes, comments and shares on each post', show: num },
    { id: 'interactions', label: 'Interactions', sub: (d) => `All likes, comments and shares in the last ${d} days`, show: num },
    { id: 'views', label: 'Views', sub: (d) => `Views or impressions in the last ${d} days`, show: num },
    { id: 'followers', label: 'Followers', sub: () => 'Latest follower count', show: num }
  ];
  // Fair ways to set two brands against each other, best first.
  const RIVAL_METRICS = [
    { id: 'perPost', label: 'Per post', sub: () => 'Average likes, comments and shares on each post', show: num },
    { id: 'perThousand', label: 'For their size', sub: () => 'The same average for every 1,000 followers, so small and big accounts compare fairly', show: num },
    { id: 'followersPct', label: 'Follower growth', sub: (d) => `Change in followers over the last ${d} days`, show: pctText },
    { id: 'postsPerWeek', label: 'Posts a week', sub: () => 'How often each one posts', show: num },
    { id: 'followers', label: 'Followers', sub: () => 'Latest follower count', show: num }
  ];
  const DIRECTIONS = {
    up: ['Going up', 'm5 12 7-7 7 7M12 5v14'], down: ['Going down', 'm19 12-7 7-7-7M12 19V5'],
    mixed: ['Mixed', 'm7 4-4 4 4 4M3 8h14M17 12l4 4-4 4M21 16H7'], flat: ['Steady', 'M4 12h16'], unknown: ['Too early to say', '']
  };
  const IDEAS = ['Which platform should we focus on next?', 'What kind of post works best for us?'];
  const RIVAL_IDEAS = ['What are our competitors doing differently?', 'Which of their posts should we learn from?', 'Where are we ahead of them?'];
  const viewField = document.getElementById('resultsView');
  const rivalsOpen = () => viewField.value === 'rivals';

  const ui = { days: 30, metric: '', rivalMetric: '', picked: '', chart: 'followers', busy: false, asking: false, reading: '', answer: null, question: '' };
  let view = null;      // the server's last answer
  let viewClient = '';  // the client it belongs to
  let failed = '';
  let request = 0;

  // ---------- words and numbers ----------
  function num(n) {
    if (n == null) return '';
    const a = Math.abs(n);
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (a >= 1e4) return (n / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return a >= 100 || Number.isInteger(n) ? Math.round(n).toLocaleString('en-US') : n.toFixed(1);
  }
  function pctText(p) {
    if (p == null) return '';
    const a = Math.abs(p);
    return (p > 0 ? '+' : p < 0 ? '−' : '') + (a >= 10 ? Math.round(a) : a.toFixed(1)) + '%';
  }
  const day = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const plural = (n, one) => num(n) + ' ' + one + (n === 1 ? '' : 's');
  const nameOf = (p) => NAMES[p.platform] || p.platform;
  const at = (p) => (/^[\w.\-]+$/.test(p.handle) ? '@' + p.handle : p.handle);
  const rows = (kind) => (view ? view.profiles.filter((p) => p.kind === kind) : []);
  /** Competitors as brands: accounts that share a name belong together. */
  function brands() {
    const map = new Map();
    rows('competitor').forEach((p) => {
      const name = p.name || p.handle, key = name.toLowerCase();
      if (!map.has(key)) map.set(key, { name, accounts: [] });
      map.get(key).accounts.push(p);
    });
    return [...map.values()];
  }
  /** One entry per platform a competitor is on, each with every account there, best first. */
  function matchups(metric) {
    const rivals = rows('competitor'), own = rows('own');
    const list = [...new Set(rivals.map((p) => p.platform))].map((platform) => {
      const ours = own.filter((p) => p.platform === platform), theirs = rivals.filter((p) => p.platform === platform);
      const all = [...ours, ...theirs].sort((a, b) => {
        const x = a.summary[metric], y = b.summary[metric];
        return x == null ? (y == null ? 0 : 1) : y == null ? -1 : y - x;
      });
      const known = (l) => l.filter((p) => p.summary[metric] != null);
      return { platform, all, ours, theirs, comparable: known(ours).length > 0 && known(theirs).length > 0 };
    });
    return list.sort((a, b) => b.comparable - a.comparable);
  }
  function ago(iso) {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return m < 2 ? 'just now' : m < 60 ? m + ' minutes ago' : m < 1440 ? plural(Math.round(m / 60), 'hour') + ' ago' : plural(Math.round(m / 1440), 'day') + ' ago';
  }
  function dirPill(d) {
    const [label, path] = DIRECTIONS[d] || DIRECTIONS.unknown;
    return `<span class="rs-dir is-${esc(d)}">${path ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>` : ''}${label}</span>`;
  }

  // ---------- talking to the server ----------
  function take(r, client) {
    if (!r.ok) return r.payload.error || 'Something went wrong. Try again.';
    if (client === viewClient) view = r.payload;
    return '';
  }
  async function send(action, extra) {
    const client = viewClient;
    try {
      const r = await app.post('/api/results/' + action, { clientId: client, days: ui.days, ...extra });
      return { error: take(r, client), payload: r.payload };
    } catch (e) { return { error: 'Could not reach the server. Check your connection.', payload: {} }; }
  }
  async function load(refresh) {
    const client = app.client();
    if (!client || !app.canSync()) { render(); return; }
    if (viewClient !== client.id) { view = null; viewClient = client.id; ui.picked = ''; ui.metric = ''; ui.rivalMetric = ''; ui.answer = null; }
    const mine = ++request;
    ui.busy = true; failed = '';
    render();
    try {
      const r = await app.get('/api/results/get?client=' + encodeURIComponent(client.id) + '&days=' + ui.days);
      if (mine !== request) return;
      failed = take(r, client.id);
      if (refresh && !failed && view.profiles.some((p) => p.source !== 'typed' || view.topics)) {
        render();
        const again = await send('refresh', {});
        if (mine !== request) return;
        if (again.error) app.toast(again.error, 'error');
      }
    } catch (e) {
      if (mine === request) failed = 'Could not reach the server. Check your connection.';
    }
    if (mine !== request) return;
    ui.busy = false;
    render();
  }

  // ---------- drawing ----------
  function empty(title, text, button, asleep) {
    return `<div class="card"><div class="card-body"><div class="empty-state">${asleep ? window.Posterix.posty('sleeping', 'posty-l is-live') : ''}<p class="empty-title">${esc(title)}</p><p>${esc(text)}</p>${button || ''}</div></div></div>`;
  }
  function render() {
    const client = app.client();
    document.getElementById('resultsSub').textContent = client ? (rivalsOpen() ? client.name + ' against its competitors, platform by platform.' : 'Every account for ' + client.name + ', side by side.') : 'Every account for one client, side by side.';
    const ready = client && view && viewClient === client.id && !failed;
    actions.innerHTML = !ready ? '' : rivalsOpen() ? (rows('competitor').length ? '<button class="btn btn-primary" type="button" data-rs="rival">+ Add competitor</button>' : '')
      : view.profiles.length ? '<button class="btn btn-primary" type="button" data-rs="add">+ Add account</button>' : '';
    if (!client) {
      const list = app.clients();
      body.innerHTML = empty(list.length ? 'Whose results?' : 'Add a client first', list.length ? 'Pick a client to see their accounts side by side.' : 'Results are kept per client, so each one has its own page.',
        list.length ? `<div class="rs-pickrow">${list.map((c) => `<button class="btn btn-secondary btn-sm" type="button" data-rs-client="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>` : '<button class="btn btn-primary btn-sm mt-16" type="button" data-rs="clients">Go to Clients</button>', !list.length);
      return;
    }
    if (!app.canSync()) {
      body.innerHTML = empty('Turn on sync to see results', 'Posterix reads the networks from its server, so this page needs your workspace to be synced.', '<button class="btn btn-primary btn-sm mt-16" type="button" data-rs="accounts">Go to Accounts</button>');
      return;
    }
    if (failed) { body.innerHTML = empty('Results could not be loaded', failed, '<button class="btn btn-secondary btn-sm mt-16" type="button" data-rs="retry">Try again</button>'); return; }
    if (!ready) { body.innerHTML = '<p class="rs-fresh" role="status">Loading results...</p>'; return; }
    const tabs = `<div class="seg" role="group" aria-label="Whose results" style="margin:0"><button type="button" class="seg-btn" data-rs-view="own" aria-pressed="${!rivalsOpen()}">Our accounts</button><button type="button" class="seg-btn" data-rs-view="rivals" aria-pressed="${rivalsOpen()}">Competitors</button></div>`;
    if (rivalsOpen() && !rows('competitor').length) {
      body.innerHTML = `<div class="rs"><div class="rs-tools">${tabs}</div>${empty('Who are you up against?', 'Add a competitor and each platform they are on. Posterix sets them next to ' + client.name + ' and the AI explains what they do better.', '<button class="btn btn-primary btn-sm mt-16" type="button" data-rs="rival">Add a competitor</button>')}</div>`;
      return;
    }
    if (!view.profiles.length) {
      body.innerHTML = empty('No accounts here yet', 'Results show up once ' + client.name + ' has an account here. Add each one they run, such as X, LinkedIn, Facebook or CoinMarketCap. Bluesky and connected accounts fill in on their own. The others take a minute a week to type in.', '<button class="btn btn-primary btn-sm mt-16" type="button" data-rs="add">Add the first account</button>', true);
      return;
    }

    const own = rows('own');
    if (!own.some((p) => p.id === ui.picked)) ui.picked = (own.find((p) => p.summary.hasData) || own[0] || {}).id || '';
    if (!ui.metric) ui.metric = (METRICS.find((m) => own.filter((p) => p.summary[m.id] != null).length > 1) || METRICS.find((m) => own.some((p) => p.summary[m.id] != null)) || METRICS[0]).id;
    const reads = view.profiles.map((p) => p.readAt).filter(Boolean).sort();
    const keep = document.activeElement && document.activeElement.id === 'rsQuestion';
    body.innerHTML = `
      <div class="rs" aria-busy="${ui.busy}">
        <div class="rs-tools">${tabs}
          <div class="seg seg-sm" role="group" aria-label="Time range" style="margin:0">${[7, 30, 90].map((d) => `<button type="button" class="seg-btn" data-rs-days="${d}" aria-pressed="${d === ui.days}">${d} days</button>`).join('')}</div>
          <span class="rs-fresh" role="status">${ui.busy ? 'Reading the latest numbers...' : reads.length ? 'Read ' + ago(reads[reads.length - 1]) + ' <button class="rs-link" type="button" data-rs="refresh">Refresh</button>' : ''}</span>
        </div>
        <div class="rs-grid">
          ${rivalsOpen() ? `<div class="rs-col">${versusCard()}${aiCard(true)}</div>
          <div class="rs-col">${brands().map(brandCard).join('')}</div>
          ${tableCard([...own, ...rows('competitor')], true)}`
    : `<div class="rs-col">${compareCard(own)}${aiCard(false)}</div>
          <div class="rs-col">${oneCard(own.find((p) => p.id === ui.picked))}${teaserCard()}</div>
          ${tableCard(own, false)}`}
        </div>
      </div>`;
    drawChart();
    if (keep) { const q = document.getElementById('rsQuestion'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
  }

  /** Draws one bar per account, all on the same scale. */
  function marker(list, metric) {
    const values = list.map((p) => p.summary[metric.id]).filter((v) => v != null);
    const top = Math.max(0, ...values), low = Math.min(0, ...values);
    // Leave room at both ends for the number that sits outside the bar.
    const pad = 22, left = low < 0 ? pad : 0, room = 100 - pad - left, span = top - low || 1;
    const zero = left + (-low / span) * room;
    return (p) => {
      const v = p.summary[metric.id];
      if (v == null) return `<span class="rs-none">${esc(missing(p, metric.id))}</span>`;
      const w = (Math.abs(v) / span) * room, neg = v < 0;
      return `<span class="rs-track">${low < 0 ? `<span class="rs-zero" style="left:${zero}%"></span>` : ''}<span class="rs-fill ${neg ? 'is-neg' : ''}" style="left:${neg ? zero - w : zero}%;width:${w}%"></span><span class="rs-val" style="${neg ? `right:calc(${100 - zero + w}% + 8px)` : `left:calc(${zero + w}% + 8px)`}">${esc(metric.show(v))}</span></span>`;
    };
  }

  function compareCard(own) {
    const metric = METRICS.find((m) => m.id === ui.metric);
    const list = own.slice().sort((a, b) => {
      const x = a.summary[metric.id], y = b.summary[metric.id];
      return x == null ? (y == null ? 0 : 1) : y == null ? -1 : y - x;
    });
    const mark = marker(list, metric);
    const bars = list.map((p) => {
      return `<button type="button" class="rs-bar" data-rs-pick="${esc(p.id)}" aria-pressed="${p.id === ui.picked}"><span class="rs-who"><b>${esc(nameOf(p))}</b><small>${esc(at(p))}</small></span>${mark(p)}</button>`;
    }).join('');
    return `<section class="card rs-compare" aria-labelledby="rsCompareTitle">
      <div class="rs-head"><div><h3 id="rsCompareTitle">Platform against platform</h3><p class="rs-sub">${esc(metric.sub(ui.days))}</p></div></div>
      <div class="seg" role="group" aria-label="What to compare">${METRICS.map((m) => `<button type="button" class="seg-btn" data-rs-metric="${m.id}" aria-pressed="${m.id === ui.metric}">${m.label}</button>`).join('')}</div>
      ${own.length ? `<div class="rs-bars">${bars}</div>` : '<p class="rs-none">Add one of the client\'s own accounts to compare.</p>'}
    </section>`;
  }
  function missing(p, metric) {
    if (p.error) return 'Could not be read';
    if (metric === 'followersPct' && p.summary.followers != null) return 'Needs a second count to compare';
    if (metric === 'perThousand' && p.summary.perPost != null) return p.summary.followers == null ? 'Needs a follower count' : 'Too few posts or followers';
    if (metric === 'views' && p.platform === 'bluesky') return 'Bluesky has no view counts';
    return p.source === 'typed' ? 'Nothing typed in yet' : 'Not reported';
  }

  function oneCard(p) {
    if (!p) return '<section class="card rs-one"><h3>One account up close</h3><p class="rs-sub">Pick an account to see its history.</p></section>';
    const s = p.summary;
    const change = (now, before, pct) => (pct != null ? pctText(pct) + ' on the period before' : before != null ? 'was ' + num(before) : 'nothing to compare with yet');
    const stat = (label, value, note) => `<div><dt>${label}</dt><dd>${value === '' ? '<span class="rs-none">Not known</span>' : esc(value)}${value === '' ? '' : `<small>${esc(note)}</small>`}</dd></div>`;
    const notes = [];
    if (p.error) notes.push(`<p class="rs-note is-bad">Last try failed: ${esc(p.error)}</p>`);
    if (s.stale) notes.push(`<p class="rs-note">These post numbers stop on ${esc(day(s.stale))}. Upload a newer file to catch up.</p>`);
    if (s.partialFrom) notes.push(`<p class="rs-note">Posts are only known from ${esc(day(s.partialFrom))} onwards.</p>`);
    const typed = p.source === 'typed';
    return `<section class="card rs-one" aria-labelledby="rsOneTitle">
      <div class="rs-head"><div><h3 id="rsOneTitle">${esc(nameOf(p))}</h3><p class="rs-sub">${esc(at(p))} · ${typed ? 'numbers you type in' : 'read live'}</p></div>${dirPill(s.direction)}</div>
      <dl class="rs-stats">
        ${stat('Followers', num(s.followers), s.followersPct != null ? pctText(s.followersPct) + ' since ' + day(s.followersSince) : 'first count, ' + (s.followersAsOf ? day(s.followersAsOf) : ''))}
        ${stat('Interactions per post', num(s.perPost), change(s.perPost, s.perPostPrev, s.perPostPct))}
        ${stat('Posts', num(s.posts), s.partialFrom ? 'since ' + day(s.partialFrom) : change(s.posts, s.postsPrev, null))}
        ${stat('Views', num(s.views), change(s.views, s.viewsPrev, null))}
      </dl>
      <div class="seg seg-sm" role="group" aria-label="What to chart"><button type="button" class="seg-btn" data-rs-chart="followers" aria-pressed="${ui.chart === 'followers'}">Followers</button><button type="button" class="seg-btn" data-rs-chart="interactions" aria-pressed="${ui.chart === 'interactions'}">Interactions</button></div>
      <div class="rs-chart" id="rsChart"></div>
      ${s.best ? `<p class="rs-best">Best post, ${esc(day(s.best.at))}: <q>${esc(s.best.text)}</q> ${esc(num(s.best.interactions))} interactions${s.best.times >= 1.5 ? `, ${s.best.times.toFixed(1)} times its usual` : ''}.${s.best.url ? ` <a href="${esc(s.best.url)}" target="_blank" rel="noopener">Open post</a>` : ''}</p>` : ''}
      ${notes.join('')}
      <div class="rs-row-actions">
        ${typed ? `<button class="btn btn-secondary btn-sm" type="button" data-rs-numbers="${esc(p.id)}">Type in numbers</button>` : ''}
        ${p.platform === 'twitter' && typed ? `<button class="btn btn-secondary btn-sm" type="button" data-rs-import="${esc(p.id)}">Upload X analytics</button>` : ''}
        <button class="rs-link" type="button" data-rs-remove="${esc(p.id)}">Remove</button>
      </div>
    </section>`;
  }

  function proof(list, ids) {
    const facts = list.filter((f) => ids.includes(f.id));
    if (!facts.length) return '';
    return `<details class="rs-proof"><summary>Based on ${plural(facts.length, 'fact')}</summary><ul>${facts.map((f) => `<li>${esc(f.text)}${f.url ? ` <a href="${esc(f.url)}" target="_blank" rel="noopener">Open</a>` : ''}</li>`).join('')}</ul></details>`;
  }
  function aiCard(rivals) {
    const read = rivals ? view.rivalRead : view.read;
    const has = rivals ? rows('competitor').some((p) => p.summary.hasData || (p.topPosts || []).length) && view.profiles.some((p) => p.summary.hasData) : view.profiles.some((p) => p.summary.hasData);
    const off = !view.ai;
    let inner;
    if (off) inner = '<p class="rs-sub">AI is not switched on for this server yet. It needs a free Gemini key (AI-SETUP.md has the steps). Everything else on this page works without it.</p>';
    else if (!has && rivals) inner = '<p class="rs-sub">Once a competitor has some numbers, Posty can explain what they do better and how to catch up.</p>';
    else if (!read && rivals) inner = '<p class="rs-sub">Posty compares every number and post on this page, says what each competitor does better and how, then suggests how to catch up.</p>';
    else if (!has) inner = '<p class="rs-sub">Once there are some numbers here, Posty can explain what is moving and what to do next.</p>';
    else if (!read) inner = '<p class="rs-sub">Posty reads every number on this page, explains what is going up or down and the likely reason, then suggests what to do next.</p>';
    else {
      inner = `<p class="rs-lede">${esc(read.headline)}</p>
        ${read.findings.map((f) => `<div class="rs-finding"><p><strong>${esc(f.what)}</strong></p>${f.why ? `<p>${f.confidence === 'likely' ? 'Likely reason' : 'Possible reason'}: ${esc(f.why)}</p>` : ''}${proof(read.facts, f.facts)}</div>`).join('')}
        ${read.next.length ? `<h4>${rivals ? 'How to catch up' : 'What to do next'}</h4>${read.next.map((n, i) => `<div class="rs-next"><p>${esc(n.do)}<small>${esc([n.platform, n.because].filter(Boolean).join(' · '))}</small></p><button class="btn btn-secondary btn-sm" type="button" data-rs-draft="${i}">Add to drafts</button></div>`).join('')}` : ''}`;
    }
    const ideas = rivals ? RIVAL_IDEAS : IDEAS;
    const reading = ui.reading === (rivals ? 'rivals' : 'own');
    const ask = off || !has ? '' : `
      <form class="rs-ask" data-rs-form="ask"><input class="input" id="rsQuestion" name="question" maxlength="400" autocomplete="off" aria-label="Ask about these results" placeholder="Ask about these results" value="${esc(ui.question)}"><button class="btn btn-secondary" type="submit" ${ui.asking ? 'disabled' : ''}>${ui.asking ? 'Thinking...' : 'Ask'}</button></form>
      ${ui.answer ? `<div class="rs-answer" role="status"><p class="rs-q">${esc(ui.answer.question)}</p><p>${esc(ui.answer.answer)}</p>${ui.answer.unchecked ? '<p class="rs-note">Some numbers in this answer are not in your results. Check them before you use them.</p>' : ''}${proof(ui.answer.facts, ui.answer.facts.map((f) => f.id))}</div>` : `<div class="rs-ideas">${ideas.map((q) => `<button type="button" class="rs-idea" data-rs-idea="${esc(q)}">${esc(q)}</button>`).join('')}</div>`}`;
    return `<section class="card rs-ai" aria-labelledby="rsAiTitle">
      <div class="rs-head"><div><h3 id="rsAiTitle">${rivals ? 'What they do better' : 'What it means'}</h3>${read ? `<p class="rs-sub">Written by Posty, the AI in Posterix, ${esc(ago(read.at))}. Reasons are a best guess.</p>` : ''}</div>${off || !has ? '' : `<button class="btn ${read ? 'btn-secondary' : 'btn-primary'} btn-sm" type="button" data-rs="read" ${ui.reading ? 'disabled' : ''}>${reading ? 'Posty is reading...' : read ? 'Read again' : rivals ? 'Compare us' : 'Explain this'}</button>`}</div>
      ${inner}${ask}
      ${rivals ? '' : `<p class="rs-note">${view.topics ? `Also checks news about ${esc(view.topics)}${view.news.length ? ` (${plural(view.news.length, 'headline')} from <a href="https://www.gdeltproject.org/" target="_blank" rel="noopener">the GDELT Project</a>)` : (view.newsFailed ? ' (the news service did not answer; it will be tried again)' : ' (no headlines in the last 14 days)')}.` : 'It can also check whether news explains a jump.'} <button class="rs-link" type="button" data-rs="topics">${view.topics ? 'Change' : 'Add news topics'}</button></p>`}
    </section>`;
  }

  /** Who is ahead on one platform, in words. */
  function verdict(m, metric) {
    if (!m.ours.length) return 'You have no account added here';
    if (!m.comparable) return 'Not enough numbers yet';
    const [a, b] = m.all;
    const x = a.summary[metric.id], y = b.summary[metric.id];
    const who = a.kind === 'own' ? 'You lead' : (a.name || at(a)) + ' leads';
    if (x === y) return 'Level';
    // "3 times yours" only makes sense for amounts, and only against you or the runner-up.
    const other = a.kind === 'own' ? m.all.find((p) => p.kind !== 'own') : m.all.find((p) => p.kind === 'own');
    const z = other.summary[metric.id];
    return metric.id !== 'followersPct' && z > 0 && x / z >= 1.1 ? `${who}, ${(x / z).toFixed(1)} times ${a.kind === 'own' ? 'theirs' : 'yours'}` : who;
  }
  function versusCard() {
    if (!ui.rivalMetric) ui.rivalMetric = (RIVAL_METRICS.find((m) => matchups(m.id).some((x) => x.comparable)) || RIVAL_METRICS.find((m) => rows('competitor').some((p) => p.summary[m.id] != null)) || RIVAL_METRICS[0]).id;
    const metric = RIVAL_METRICS.find((m) => m.id === ui.rivalMetric);
    const groups = matchups(metric.id).map((m) => {
      const mark = marker(m.all, metric);
      return `<div class="rs-match" role="group" aria-label="${esc(NAMES[m.platform])}">
        <div class="rs-match-head"><h4>${esc(NAMES[m.platform])}</h4><span>${esc(verdict(m, metric))}</span></div>
        <div class="rs-bars">${m.all.map((p) => `<div class="rs-bar is-still ${p.kind === 'own' ? 'is-you' : ''}"><span class="rs-who"><b>${p.kind === 'own' ? 'You' : esc(p.name || at(p))}</b><small>${esc(at(p))}</small></span>${mark(p)}</div>`).join('')}</div>
      </div>`;
    }).join('');
    const missed = [...new Set(rows('own').map((p) => p.platform))].filter((x) => !rows('competitor').some((p) => p.platform === x)).map((x) => NAMES[x]);
    return `<section class="card rs-compare" aria-labelledby="rsVersusTitle">
      <div class="rs-head"><div><h3 id="rsVersusTitle">You against them</h3><p class="rs-sub">${esc(metric.sub(ui.days))}</p></div></div>
      <div class="seg" role="group" aria-label="What to compare">${RIVAL_METRICS.map((m) => `<button type="button" class="seg-btn" data-rs-rivalmetric="${m.id}" aria-pressed="${m.id === metric.id}">${m.label}</button>`).join('')}</div>
      ${groups}
      ${missed.length ? `<p class="rs-note">No competitor added on ${esc(missed.join(', '))} yet.</p>` : ''}
    </section>`;
  }

  function brandCard(b) {
    const posts = b.accounts.flatMap((p) => (p.topPosts || []).map((x) => ({ ...x, p }))).sort((x, y) => (y.interactions || 0) - (x.interactions || 0));
    const shown = posts.filter((x, i) => i < 3 || x.saved);
    const accounts = b.accounts.map((p) => {
      const s = p.summary, typed = p.source === 'typed';
      const line = [s.followers != null ? num(s.followers) + ' followers' : '', s.postsPerWeek != null ? num(s.postsPerWeek) + ' posts a week' : '',
        s.mediaShare != null ? Math.round(s.mediaShare * 100) + '% with a picture or video' : ''].filter(Boolean).join(' · ');
      return `<div class="rs-rival">
        <div class="rs-rival-head"><b>${esc(nameOf(p))}</b>${dirPill(s.direction)}</div>
        <p class="rs-sub">${esc(at(p))} · ${typed ? 'numbers you type in' : 'read live'}</p>
        ${line ? `<p class="rs-sub">${esc(line)}</p>` : ''}
        ${s.partialFrom ? `<p class="rs-note">Posts are only known from ${esc(day(s.partialFrom))} onwards.</p>` : ''}
        ${p.error ? `<p class="rs-note is-bad">Last try failed: ${esc(p.error)}</p>` : ''}
        <div class="rs-row-actions">${typed ? `<button class="btn btn-secondary btn-sm" type="button" data-rs-numbers="${esc(p.id)}">Type in numbers</button><button class="btn btn-secondary btn-sm" type="button" data-rs-savepost="${esc(p.id)}">Save a post</button>` : ''}<button class="rs-link" type="button" data-rs-remove="${esc(p.id)}">Remove</button></div>
      </div>`;
    }).join('');
    return `<section class="card rs-brand" aria-label="${esc(b.name)}">
      <div class="rs-head"><div><h3>${esc(b.name)}</h3><p class="rs-sub">${b.accounts.length === 1 ? 'On ' + esc(nameOf(b.accounts[0])) : plural(b.accounts.length, 'account')}</p></div><button class="btn btn-secondary btn-sm" type="button" data-rs-brand="${esc(b.name)}">+ Platform</button></div>
      ${accounts}
      ${shown.length ? `<h4>What works for them</h4><ul class="rs-posts">${shown.map((x) => `<li><q>${esc(x.text)}</q><small>${esc([nameOf(x.p), day(x.at), x.interactions != null ? num(x.interactions) + ' interactions' : ''].filter(Boolean).join(' · '))}${x.url ? ` · <a href="${esc(x.url)}" target="_blank" rel="noopener">Open post</a>` : ''}${x.saved ? ` · <button class="rs-link" type="button" data-rs-unsave="${esc(x.id)}" data-profile="${esc(x.p.id)}">Remove</button>` : ''}</small></li>`).join('')}</ul>` : ''}
    </section>`;
  }

  function teaserCard() {
    const list = brands();
    const m = matchups('perPost').filter((x) => x.comparable);
    const ahead = m.filter((x) => x.all[0].kind !== 'own').map((x) => NAMES[x.platform]);
    const text = !list.length ? 'Set this client against its competitors and ask Posty what they do better.'
      : !m.length ? `Watching ${list.map((b) => b.name).join(', ')}.`
        : ahead.length ? `A competitor gets more from each post on ${ahead.join(', ')}.` : 'You get more from each post wherever the numbers can be compared.';
    return `<section class="card rs-rivals" aria-labelledby="rsRivalsTitle">
      <div class="rs-head" style="margin:0"><div><h3 id="rsRivalsTitle">Competitors</h3><p class="rs-sub">${esc(text)}</p></div><button class="btn btn-secondary btn-sm" type="button" data-rs-view="rivals">${list.length ? 'Compare' : 'Open'}</button></div>
    </section>`;
  }

  function tableCard(own, rivals) {
    if (!own.length) return '';
    const cell = (v, note) => `<td>${v === '' ? '<span class="rs-none">Not known</span>' : esc(v)}${v !== '' && note ? `<small>${esc(note)}</small>` : ''}</td>`;
    return `<section class="card rs-table-card" aria-labelledby="rsTableTitle">
      <div class="rs-head"><div><h3 id="rsTableTitle">All the numbers</h3><p class="rs-sub">The last ${ui.days} days. Small print shows the change on the period before.</p></div></div>
      <div class="rs-scroll" tabindex="0" role="region" aria-labelledby="rsTableTitle"><table><thead><tr><th>Account</th><th>Followers</th><th>Posts</th><th>Interactions</th><th>Per post</th><th>Views</th><th>Trend</th></tr></thead><tbody>
      ${own.map((p) => { const s = p.summary; return `<tr><td>${esc(rivals ? (p.kind === 'own' ? 'You' : p.name || at(p)) : nameOf(p))}<small>${esc(rivals ? nameOf(p) : at(p))}</small></td>${cell(num(s.followers), pctText(s.followersPct))}${cell(num(s.posts), s.postsPrev != null ? 'was ' + num(s.postsPrev) : s.partialFrom ? 'since ' + day(s.partialFrom) : '')}${cell(num(s.interactions), pctText(s.interactionsPct))}${cell(num(s.perPost), pctText(s.perPostPct))}${cell(num(s.views), s.viewsPrev != null ? 'was ' + num(s.viewsPrev) : '')}<td>${dirPill(s.direction)}</td></tr>`; }).join('')}
      </tbody></table></div>
    </section>`;
  }

  // ---------- the account chart ----------
  function ticks(lo, hi) {
    const raw = (hi - lo) / 3 || 1;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw));
    const out = [];
    for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(v);
    return out;
  }
  function drawChart() {
    const box = document.getElementById('rsChart');
    const p = view && view.profiles.find((x) => x.id === ui.picked);
    if (!box || !p) return;
    const pts = p.series[ui.chart];
    const line = ui.chart === 'followers';
    if (pts.length < (line ? 2 : 1) || (!line && pts.every((d) => !d.value))) {
      box.innerHTML = `<p class="rs-chart-empty">${line ? 'The follower line starts once there are counts for two different days.' : 'No interactions known for this period.'}</p>`;
      return;
    }
    const W = box.clientWidth || 320, H = box.clientHeight || 170;
    const max = Math.max(...pts.map((d) => d.value)), min = line ? Math.min(...pts.map((d) => d.value)) : 0;
    const t = ticks(min === max && line ? min - 1 : min, max);
    const lo = t[0], hi = t[t.length - 1];
    const L = 12 + Math.max(...t.map((v) => num(v).length)) * 7, B = 22, T = 8, R = 10;
    const x0 = Date.parse(pts[0].date), x1 = Date.parse(pts[pts.length - 1].date);
    const slot = (W - L - R) / pts.length;
    const x = (d, i) => (line ? L + ((Date.parse(d.date) - x0) / (x1 - x0 || 1)) * (W - L - R) : L + slot * (i + 0.5));
    const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
    let svg = t.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`).join('');
    if (line) {
      const path = pts.map((d, i) => (i ? 'L' : 'M') + x(d, i).toFixed(1) + ' ' + y(d.value).toFixed(1)).join('');
      const last = pts.length - 1;
      svg += `<path class="area" d="${path}L${x(pts[last], last)} ${H - B}L${x(pts[0], 0)} ${H - B}Z"/><path class="line" d="${path}"/><circle class="dot" cx="${x(pts[last], last)}" cy="${y(pts[last].value)}" r="5"/>`;
    } else {
      const w = Math.min(24, Math.max(2, slot - 2));
      svg += pts.map((d, i) => {
        if (!d.value) return '';
        const h = H - B - y(d.value), r = Math.min(4, w / 2, h), X = x(d, i) - w / 2, Y = y(d.value);
        return `<path class="col" d="M${X} ${H - B}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z"/>`;
      }).join('');
    }
    const ends = pts.length > 1 ? [0, pts.length - 1] : [0];
    svg += ends.map((i, k) => `<text x="${line || pts.length > 1 ? (k ? W - R : L) : x(pts[0], 0)}" y="${H - 4}" text-anchor="${pts.length === 1 && !line ? 'middle' : k ? 'end' : 'start'}">${day(pts[i].date)}</text>`).join('');
    const label = `${nameOf(p)} ${ui.chart}, ${day(pts[0].date)} to ${day(pts[pts.length - 1].date)}, from ${num(pts[0].value)} to ${num(pts[pts.length - 1].value)}`;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(label)}">${svg}<g class="hover"></g></svg><div class="rs-tip" hidden></div>`;
    const tip = box.querySelector('.rs-tip'), hover = box.querySelector('.hover'), el = box.querySelector('svg');
    let cur = pts.length - 1;
    const show = (i) => {
      cur = i;
      const d = pts[i], X = x(d, i);
      hover.innerHTML = `<line class="cross" x1="${X}" x2="${X}" y1="${T}" y2="${H - B}"/>${line ? `<circle class="dot" cx="${X}" cy="${y(d.value)}" r="5"/>` : ''}`;
      tip.innerHTML = '<b></b><span></span>';
      tip.firstChild.textContent = num(d.value) + (line ? ' followers' : ' interactions');
      tip.lastChild.textContent = day(d.date) + (d.posts != null ? ' · ' + plural(d.posts, 'post') : '');
      tip.hidden = false;
      tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, X - tip.offsetWidth / 2)) + 'px';
    };
    const hide = () => { tip.hidden = true; hover.innerHTML = ''; };
    el.addEventListener('pointermove', (e) => {
      const px = e.clientX - box.getBoundingClientRect().left;
      let best = 0;
      pts.forEach((d, i) => { if (Math.abs(x(d, i) - px) < Math.abs(x(pts[best], best) - px)) best = i; });
      show(best);
    });
    el.addEventListener('pointerleave', hide);
    el.addEventListener('focus', () => show(cur));
    el.addEventListener('blur', hide);
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      show(Math.max(0, Math.min(pts.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1))));
    });
  }

  // ---------- forms ----------
  function openDialog(title, sub, fields, submitLabel, onSubmit) {
    const d = document.createElement('dialog');
    d.className = 'rs-dialog';
    d.setAttribute('aria-labelledby', 'rsDialogTitle');
    d.innerHTML = `<h3 id="rsDialogTitle">${esc(title)}</h3><p class="rs-sub">${sub}</p><form>${fields}<p class="rs-note is-bad" data-error hidden role="alert"></p><div class="rs-dialog-foot"><button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">${esc(submitLabel)}</button></div></form>`;
    document.body.appendChild(d);
    const close = () => d.close();
    d.addEventListener('close', () => d.remove());
    d.querySelector('[data-close]').addEventListener('click', close);
    d.addEventListener('click', (e) => { if (e.target === d) close(); });
    d.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = d.querySelector('[type=submit]'), err = d.querySelector('[data-error]');
      btn.disabled = true; btn.textContent = 'Saving...'; err.hidden = true;
      const problem = await onSubmit(Object.fromEntries(new FormData(e.target)));
      if (!problem) { close(); render(); return; }
      err.textContent = problem; err.hidden = false;
      btn.disabled = false; btn.textContent = submitLabel;
    });
    d.showModal();
    return d;
  }

  function addDialog(kind, brand) {
    const rival = kind === 'competitor';
    const taken = view.profiles.map((p) => p.accountId).filter(Boolean);
    const linked = rival ? [] : app.connected().filter((a) => NAMES[a.platform] && !taken.includes(a.id));
    const live = (p) => p === 'bluesky' || (p === 'youtube' && view.youtube);
    const d = openDialog(brand ? 'Add another ' + brand + ' account' : rival ? 'Add a competitor' : 'Add an account',
      rival ? 'Start with one platform. You can add their others after. Posterix only reads what they post in public.' : 'Add one at a time. Each platform sits next to the others.',
      `${linked.length ? `<div class="field"><label for="rsLinked">Connected accounts</label><select class="select" id="rsLinked" name="linked"><option value="">Not connected, I'll add it below</option>${linked.map((a) => `<option value="${esc(a.id)}">${esc(NAMES[a.platform] + ' ' + (a.username || a.displayName))}</option>`).join('')}</select></div>` : ''}
       <div data-manual style="display:grid;gap:14px">
         ${rival ? `<div class="field" ${brand ? 'hidden' : ''}><label for="rsName">Competitor's name</label><input class="input" id="rsName" name="name" maxlength="100" autocomplete="off" placeholder="e.g. Rival Labs" value="${esc(brand || '')}"></div>` : ''}
         <div class="field"><label for="rsPlatform">Platform</label><select class="select" id="rsPlatform" name="platform">${Object.keys(NAMES).map((k) => `<option value="${k}">${esc(NAMES[k])}</option>`).join('')}</select></div>
         <div class="field"><label for="rsHandle">Handle or link</label><input class="input" id="rsHandle" name="handle" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="@name or a link to the page"></div>
       </div>
       <p class="rs-note" data-hint></p>`,
      'Add', async (f) => {
        const a = linked.find((x) => x.id === f.linked);
        const { error } = await send('profile', { profile: a ? { kind, platform: a.platform, accountId: a.id } : { kind, platform: f.platform, handle: f.handle, name: f.name } });
        if (!error) { ui.picked = rival ? ui.picked : view.profiles[view.profiles.length - 1].id; app.toast('Added.', 'success'); }
        return error;
      });
    const hint = () => {
      const l = d.querySelector('[name=linked]'), p = d.querySelector('[name=platform]').value;
      const connected = !!(l && l.value);
      d.querySelector('[data-manual]').style.display = connected ? 'none' : 'grid';
      d.querySelector('[data-hint]').textContent = connected ? 'Posterix reads this one for you, except X, which charges for it.'
        : live(p) ? 'Posterix reads ' + NAMES[p] + ' for you, for free.'
          : p === 'twitter' && !rival ? 'X charges to read numbers, so upload the free file from X analytics, or type them in.'
            : p === 'coinmarketcap' ? 'CoinMarketCap has no way for apps to read a page\'s followers, so you type these in from its page.'
              : p === 'youtube' ? 'YouTube fills in on its own once the server has a free YouTube key. Until then, type numbers in.'
                : rival ? NAMES[p] + ' does not share other people\'s numbers for free, so you type in what you can see on their page. You can also save their best posts for Posty to study.'
                  : 'Connect ' + NAMES[p] + ' in Accounts to have it read for you where that is supported. Otherwise, type numbers in.';
    };
    d.querySelectorAll('select').forEach((s) => s.addEventListener('change', hint));
    hint();
  }

  function numbersDialog(id) {
    const p = view.profiles.find((x) => x.id === id);
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const field = (key, label) => `<div class="field"><label for="rsN${key}">${label}</label><input class="input" id="rsN${key}" name="${key}" inputmode="numeric" autocomplete="off"></div>`;
    openDialog(nameOf(p) + ' ' + at(p), 'Copy what you see on the platform. Leave out anything you don\'t have.',
      `${field('followers', 'Followers today')}
       <div class="rs-two"><div class="field"><label for="rsCovers">The rest covers the last</label><select class="select" id="rsCovers" name="covers"><option value="7">7 days</option><option value="30">30 days</option><option value="1">1 day</option></select></div>
       <div class="field"><label for="rsDate">Up to</label><input class="input" id="rsDate" type="date" name="date" max="${today}" value="${today}" required></div></div>
       <div class="rs-two">${field('posts', 'Posts')}${field('interactions', 'Likes, comments, shares')}</div>
       ${field('views', 'Views or impressions')}`,
      'Save numbers', async (f) => {
        const { error } = await send('numbers', { profileId: id, ...f });
        if (!error) app.toast('Saved.', 'success');
        return error;
      });
  }

  function savePostDialog(id) {
    const p = view.profiles.find((x) => x.id === id);
    const today = new Date().toISOString().slice(0, 10);
    openDialog('Save a post by ' + (p.name || at(p)), 'Pick one that did well. Posty uses it to work out what they do differently.',
      `<div class="field"><label for="rsPostText">What it says</label><textarea class="input" id="rsPostText" name="text" rows="4" maxlength="2000" required></textarea></div>
       <div class="rs-two"><div class="field"><label for="rsPostCount">Likes, comments, shares</label><input class="input" id="rsPostCount" name="interactions" inputmode="numeric" autocomplete="off"></div>
       <div class="field"><label for="rsPostDate">Posted on</label><input class="input" id="rsPostDate" type="date" name="date" max="${today}" value="${today}" required></div></div>
       <div class="field"><label for="rsPostUrl">Link (optional)</label><input class="input" id="rsPostUrl" name="url" type="url" autocomplete="off" placeholder="https://"></div>`,
      'Save post', async (f) => {
        const { error } = await send('post', { profileId: id, ...f });
        if (!error) app.toast(f.date < new Date(Date.now() - ui.days * 864e5).toISOString().slice(0, 10) ? 'Saved. Pick a longer time range to see it.' : 'Saved.', 'success');
        return error;
      });
  }

  function importX(id) {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.csv,text/csv';
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const parsed = app.parseXExport(await file.text());
      if (!parsed || !parsed.length) { app.toast('That is not X\'s analytics file. In X, open Analytics, then Content, then export.', 'error'); return; }
      const { error, payload } = await send('import', { profileId: id, rows: parsed });
      app.toast(error || plural(payload.imported, 'post') + ' added.', error ? 'error' : 'success');
      render();
    });
    input.click();
  }

  async function ask(question) {
    ui.question = question;
    if (ui.asking || question.trim().length < 3) return;
    ui.asking = true; ui.answer = null;
    render();
    const client = viewClient;
    let r;
    try { r = await app.post('/api/results/ask', { clientId: client, days: ui.days, question }); } catch (e) { r = { ok: false, payload: {} }; }
    ui.asking = false;
    if (client !== viewClient) { render(); return; }
    if (r.ok) { ui.answer = { question, ...r.payload }; ui.question = ''; }
    else app.toast(r.payload.error || 'Could not reach the server. Try again.', 'error');
    render();
  }

  // ---------- events ----------
  const panel = document.getElementById('tab-results');
  panel.addEventListener('submit', (e) => {
    if (e.target.dataset.rsForm !== 'ask') return;
    e.preventDefault();
    ask(e.target.elements.question.value);
  });
  panel.addEventListener('input', (e) => { if (e.target.id === 'rsQuestion') ui.question = e.target.value; });
  panel.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.rsClient) { app.pickClient(d.rsClient); return; }
    if (d.rsDays) { ui.days = Number(d.rsDays); ui.answer = null; load(false); return; }
    if (d.rsView) { viewField.value = d.rsView; viewField.dispatchEvent(new Event('change')); const el = panel.querySelector(`.seg [data-rs-view="${d.rsView}"]`); if (el) el.focus({ preventScroll: true }); return; }
    if (d.rsRivalmetric) { ui.rivalMetric = d.rsRivalmetric; refocus(`[data-rs-rivalmetric="${d.rsRivalmetric}"]`); return; }
    if (d.rsBrand) { addDialog('competitor', d.rsBrand); return; }
    if (d.rsSavepost) { savePostDialog(d.rsSavepost); return; }
    if (d.rsUnsave) {
      const { error } = await send('post', { profileId: d.profile, removeId: d.rsUnsave });
      app.toast(error || 'Removed.', error ? 'error' : 'success');
      render();
      return;
    }
    if (d.rsMetric) { ui.metric = d.rsMetric; refocus(`[data-rs-metric="${d.rsMetric}"]`); return; }
    if (d.rsPick) { ui.picked = d.rsPick; refocus(`[data-rs-pick="${d.rsPick}"]`); return; }
    if (d.rsChart) { ui.chart = d.rsChart; refocus(`[data-rs-chart="${d.rsChart}"]`); return; }
    if (d.rsNumbers) { numbersDialog(d.rsNumbers); return; }
    if (d.rsImport) { importX(d.rsImport); return; }
    if (d.rsIdea) { ask(d.rsIdea); return; }
    if (d.rsDraft) {
      const n = (rivalsOpen() ? view.rivalRead : view.read).next[Number(d.rsDraft)];
      app.addDraft('Idea from Results' + (n.platform ? ' (' + n.platform + ')' : '') + ': ' + n.do, viewClient);
      b.disabled = true; b.textContent = 'Added';
      app.toast('Added to Drafts as an idea to write up.', 'success');
      return;
    }
    if (d.rsRemove) {
      const p = view.profiles.find((x) => x.id === d.rsRemove);
      if (!(await window.PosterixUI.ask({ title: `Remove ${nameOf(p)} ${at(p)}?`, text: 'It leaves this page, and its saved numbers are deleted for everyone in the workspace.', yes: 'Remove', danger: true }))) return;
      const { error } = await send('remove', { profileId: p.id });
      app.toast(error || 'Removed.', error ? 'error' : 'success');
      render();
      return;
    }
    switch (d.rs) {
      case 'add': addDialog('own'); break;
      case 'rival': addDialog('competitor'); break;
      case 'clients': case 'accounts': app.goTab(d.rs); break;
      case 'retry': load(true); break;
      case 'refresh': {
        ui.busy = true; render();
        const { error } = await send('refresh', { force: true });
        ui.busy = false; render();
        if (error) app.toast(error, 'error');
        break;
      }
      case 'read': {
        ui.reading = rivalsOpen() ? 'rivals' : 'own'; render();
        const { error } = await send('read', rivalsOpen() ? { focus: 'competitors' } : {});
        ui.reading = ''; render();
        if (error) app.toast(error, 'error');
        break;
      }
      case 'topics':
        openDialog('News topics', 'Posterix looks for headlines about these when it explains a jump. The words are sent to the GDELT Project, a free public news index, so don\'t use anything private.',
          `<div class="field"><label for="rsTopics">Topics, separated by commas</label><input class="input" id="rsTopics" name="topics" maxlength="200" autocomplete="off" placeholder="e.g. bitcoin ETF, stablecoin" value="${esc(view.topics)}"></div>`,
          'Save', async (f) => (await send('topics', { topics: f.topics })).error);
        break;
      default:
    }
  });
  function refocus(selector) {
    render();
    const el = panel.querySelector(selector);
    if (el) el.focus({ preventScroll: true });
  }

  viewField.addEventListener('change', () => { ui.answer = null; render(); });
  const isOpen = () => panel.classList.contains('active');
  document.addEventListener('posterix:tab', (e) => { if (e.detail === 'results') load(true); });
  const clientSelect = document.getElementById('globalClientSelect');
  if (clientSelect) clientSelect.addEventListener('change', () => window.setTimeout(() => { if (isOpen()) load(true); }, 0));
  let width = 0;
  if (window.ResizeObserver) new ResizeObserver(() => { if (body.clientWidth !== width) { width = body.clientWidth; drawChart(); } }).observe(body);
  // Opened straight onto this page: wait for the app to find its server first.
  let tries = 0;
  const wait = window.setInterval(() => {
    tries += 1;
    if (tries > 40) window.clearInterval(wait);
    if (!isOpen()) return;
    if (app.canSync()) { window.clearInterval(wait); if (!view) load(true); } else if (tries === 1) render();
  }, 250);
})();
