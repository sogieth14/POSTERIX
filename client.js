/**
 * The page a client opens from their private link: their posts to approve, a
 * calendar, how their accounts are doing, and requests to their agency.
 * Everything from the server is put on the page as text, never as HTML.
 */
(() => {
  'use strict';
  const token = (location.hash || '').slice(1);
  // The team opens this page from the app as #preview=<client id>. It then reads
  // the page with their own access and every way to answer is switched off.
  const preview = token.startsWith('preview=') ? decodeURIComponent(token.slice(8)) : '';
  const NAME_KEY = 'posterix-client-name';
  const SEEN_KEY = 'posterix-client-replies-seen';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const $ = (id) => document.getElementById(id);

  let view = null;
  let shownKey = '';      // the data on screen, so a refresh with nothing new changes nothing
  let tab = 'posts';
  let asking = false;     // the "what should change" box is open
  let busy = false;
  let reopenedId = '';    // an answered post the client pulled back to change
  const typed = {};       // half-written text by field, kept when the page redraws
  const opened = new Set(); // comment boxes the client opened
  const people = new Set(); // people opened in the outreach list, kept when the page redraws
  const cal = { month: '', day: '' };
  const results = { days: 30, metric: 'growth', account: 0, line: 'followers' };
  const wish = { when: '', day: '', month: '', picking: false };
  let files = [];         // { name, type, size, thumb, progress, id, error }

  // ---------- small helpers ----------
  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    });
    children.flat(3).forEach((c) => { if (c) node.append(c); });
    return node;
  }
  function svg(tag, props, ...children) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(props || {}).forEach(([k, v]) => { if (k === 'text') node.textContent = v; else node.setAttribute(k, v); });
    children.flat().forEach((c) => { if (c) node.append(c); });
    return node;
  }
  const ICONS = {
    posts: 'M4 13.5 9 18.5 20 6.5', calendar: 'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 10h16M8 3v4M16 3v4',
    results: 'M4 20h16M7 16v-5M12 16V6M17 16v-8', requests: 'M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
    pen: 'M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17zM14 8l3 3', idea: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V15h7v-1.1A6 6 0 0 0 12 3z',
    photo: 'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 16l4.5-4.5L13 16l2.5-2.5L20 18M15.5 9.5h.01',
    file: 'M7 3h7l4 4v14H7zM14 3v4h4', send: 'M4 12 20 5l-5 15-3.5-6.5zM11.5 13.5 20 5', left: 'M14 6l-6 6 6 6', right: 'M10 6l6 6-6 6', close: 'M7 7l10 10M17 7 7 17', down: 'M12 4v11M7 11l5 5 5-5M5 20h14'
  };
  const icon = (name) => svg('svg', { viewBox: '0 0 24 24', class: 'ico', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));
  const say = (text) => { $('live').textContent = text; };
  const wait = (ms) => new Promise((r) => setTimeout(r, still.matches ? 0 : ms));
  const plural = (n, one, many) => number(n) + ' ' + (n === 1 ? one : many || one + 's');

  // A plain date such as 2026-12-24 means that day wherever the client is.
  function toDate(value) {
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    const d = day ? new Date(+day[1], day[2] - 1, +day[3]) : new Date(value || NaN);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const dayOf = (value) => { const d = toDate(value); return d ? iso(d) : ''; };
  const today = () => iso(new Date());
  const addDays = (value, n) => { const d = toDate(value); d.setDate(d.getDate() + n); return iso(d); };
  const fmt = (value, options) => { const d = toDate(value); return d ? d.toLocaleDateString(undefined, options) : ''; };
  const plannedDay = (v) => fmt(v, { weekday: 'short', day: 'numeric', month: 'short' });
  const longDay = (v) => fmt(v, { weekday: 'long', day: 'numeric', month: 'long' });
  const shortDay = (v) => fmt(v, { day: 'numeric', month: 'short' });
  const period = (r) => {
    const a = fmt(r.from, { day: 'numeric', month: 'short' });
    const b = fmt(r.to, { day: 'numeric', month: 'short', year: 'numeric' });
    return a && b ? a + ' to ' + b : (b || a || 'Latest');
  };
  const number = (n) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n);
  const brief = (n) => (n == null ? 'Not known' : new Intl.NumberFormat(undefined, Math.abs(n) >= 10000 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 1 }).format(n));
  const signed = (n, end) => (n > 0 ? '+' : n < 0 ? '−' : '') + brief(Math.abs(n)) + (end || '');
  const PLATFORMS = { twitter: 'X', linkedin: 'LinkedIn', tiktok: 'TikTok', youtube: 'YouTube' };
  const platform = (p) => PLATFORMS[p] || (p ? p[0].toUpperCase() + p.slice(1) : '');
  const agencyName = () => view.agency.name || 'your agency';

  const keep = { get: (k) => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } } };
  const savedName = () => keep.get(NAME_KEY);

  /** A text field that keeps what was typed when the page redraws. */
  function field(tag, key, props) {
    const node = el(tag, { class: 'input', 'data-key': key, id: 'f-' + key, disabled: !!preview, ...props });
    node.value = typed[key] || '';
    node.addEventListener('input', () => { typed[key] = node.value; });
    return node;
  }
  function nameRow() {
    const input = el('input', { type: 'text', autocomplete: 'name', maxlength: '60', placeholder: 'Your name', id: 'nameInput', 'data-key': 'name', disabled: !!preview });
    input.value = savedName();
    input.addEventListener('input', () => keep.set(NAME_KEY, input.value.trim()));
    return el('label', { class: 'name-row' }, 'Sending as', input);
  }

  async function readPreview() {
    let key = '';
    try { key = JSON.parse(localStorage.getItem('posterix_settings') || '{}').workspaceKey || ''; } catch (e) { /* no saved settings */ }
    try {
      const res = await fetch('/api/client/preview?key=' + encodeURIComponent(key) + '&clientId=' + encodeURIComponent(preview), { cache: 'no-store' });
      const payload = await res.json().catch(() => ({}));
      return { ok: res.ok && payload.ok === true, payload: { ...payload, code: '' } };
    } catch (e) {
      return { ok: false, payload: {} };
    }
  }

  async function api(action, body) {
    if (preview) return action === 'view' ? readPreview() : { ok: false, payload: { error: 'This is a preview. Only your client can send things from here.' } };
    try {
      const res = await fetch('/api/client/' + action, {
        method: 'POST', cache: 'no-store', credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, ...body })
      });
      const payload = await res.json().catch(() => ({}));
      return { ok: res.ok && payload.ok === true, payload };
    } catch (e) {
      return { ok: false, payload: { code: 'OFFLINE', error: 'No connection. Nothing was sent. Try again.' } };
    }
  }

  // ---------- link closed, or no connection ----------
  function showClosed(title, text, canRetry) {
    $('page').hidden = true;
    $('closed').hidden = false;
    $('closedTitle').textContent = title;
    $('closedText').textContent = text;
    $('closedRetry').hidden = !canRetry;
  }
  const linkClosed = () => { view = null; showClosed('This link is not active', 'It may have been replaced or turned off. Ask your agency to send you the current one.', false); };

  // Some answers mean the page itself is out of date.
  async function outOfDate(r) {
    if (r.payload.code === 'LINK_CLOSED') { linkClosed(); return true; }
    if (r.payload.code !== 'MOVED_ON') return false;
    asking = false;
    reopenedId = '';
    await load();
    if (view) { render(); showProblem(r.payload.error); }
    return true;
  }
  function showProblem(text, key) {
    say(text);
    const box = document.querySelector(key ? '[data-problem="' + key + '"]' : '.problem');
    if (box) { box.textContent = text; box.hidden = false; } else if (document.querySelector('.greet-sub')) document.querySelector('.greet-sub').textContent = text;
  }
  const problemLine = (key) => el('p', { class: 'problem', role: 'alert', hidden: true, 'data-problem': key });

  // ---------- comments and replies ----------
  function talk(messages, key, placeholder, send) {
    const input = field('textarea', key, { rows: '1', maxlength: '2000', placeholder, 'aria-label': placeholder });
    const submit = async () => {
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      if (busy) return;
      busy = true;
      button.disabled = true;
      const r = await api('send', { ...send, text, by: savedName() });
      busy = false;
      if (r.ok) { typed[key] = ''; say('Sent.'); show(r.payload, true); $('f-' + key)?.focus({ preventScroll: true }); return; }
      if (await outOfDate(r)) return;
      button.disabled = false;
      showProblem(r.payload.error || 'That was not sent. Try again.', key);
    };
    const button = el('button', { class: 'btn btn-dark', type: 'button', 'aria-label': 'Send', disabled: !!preview, onclick: submit }, icon('send'));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); });
    return el('div', { class: 'talk' },
      messages.length ? el('ul', { class: 'said' }, messages.map((m) => el('li', { class: m.from === 'client' ? 'is-me' : '' },
        el('small', { text: (m.by || (m.from === 'team' ? agencyName() : 'You')) + ', ' + shortDay(m.at) }), m.text))) : null,
      el('div', { class: 'say' }, input, button), problemLine(key));
  }

  // ---------- posts ----------
  const current = () => (view.answered.find((a) => a.id === reopenedId && !a.final)) || view.waiting[0] || null;
  const planned = () => view.answered.filter((a) => a.state === 'approved').sort((a, b) => (a.scheduledDate || '9999').localeCompare(b.scheduledDate || '9999'));

  function desk(arriving) {
    const post = current();
    if (!post) return null;
    const more = view.waiting.filter((w) => w.id !== post.id).length;
    const sheet = el('article', { class: 'card sheet' + (arriving ? ' is-next' : '') },
      el('div', { class: 'sheet-meta' },
        el('span', { text: post.scheduledDate ? 'Planned for ' + plannedDay(post.scheduledDate) : 'No date set yet' }),
        more ? el('span', { class: 'pill', text: more + ' more after this' }) : null),
      el('div', { class: 'sheet-words' },
        el('div', { class: 'sheet-text' + (post.content.length > 420 ? ' is-long' : ''), text: post.content, tabindex: '0' })));
    const key = 'note-' + post.id;
    if (asking) {
      if (typed[key] == null) typed[key] = post.note || '';
      sheet.append(
        el('label', { class: 'field' }, 'What should change?', field('textarea', key, { maxlength: '2000', placeholder: 'For example: swap the opening line, and leave out the price.' })),
        el('div', { class: 'actions' },
          el('button', { class: 'btn btn-quiet', type: 'button', text: 'Back', onclick: () => { asking = false; render(); $('askBtn')?.focus(); } }),
          el('button', { class: 'btn btn-yes', type: 'button', id: 'sendNote', disabled: !!preview, text: 'Send changes', onclick: () => {
            if (!(typed[key] || '').trim()) { showProblem('Say what you would like changed, then send it.', 'desk'); $('f-' + key).focus(); return; }
            answer(post, 'changes', typed[key], sheet);
          } })), problemLine('desk'), nameRow());
    } else {
      sheet.append(el('div', { class: 'actions' },
        el('button', { class: 'btn btn-quiet', type: 'button', id: 'askBtn', disabled: !!preview, text: 'Ask for changes', onclick: () => { asking = true; render(); $('f-' + key).focus(); } }),
        el('button', { class: 'btn btn-yes', type: 'button', id: 'approveBtn', disabled: !!preview, text: 'Approve', onclick: () => answer(post, 'approved', '', sheet) })),
      problemLine('desk'), nameRow(),
      talk(post.comments, 'comment-' + post.id, 'Add a comment', { kind: 'comment', approvalId: post.id }));
    }
    return el('div', { class: 'pile' + (more ? ' has-more' : '') + (more > 1 ? ' has-lots' : '') }, sheet);
  }

  async function answer(post, state, note, sheet) {
    if (busy) return;
    busy = true;
    const by = savedName();
    sheet.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    sheet.querySelector('.problem').hidden = true;
    // Stamp straight away; it is taken off again if the answer cannot be saved.
    const stamp = el('div', { class: 'stamp' + (state === 'changes' ? ' is-ask' : ''), 'aria-hidden': 'true' },
      state === 'approved' ? 'Approved' : 'Changes sent', el('small', { text: by ? 'by ' + by : fmt(new Date().toISOString(), { day: 'numeric', month: 'long' }) }));
    sheet.querySelector('.sheet-words').append(stamp);
    const [r] = await Promise.all([api('answer', { approvalId: post.id, state, note, by }), wait(700)]);
    if (!r.ok) {
      busy = false;
      stamp.remove();
      sheet.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      if (!(await outOfDate(r))) showProblem(r.payload.error || 'Your answer was not saved. Try again.', 'desk');
      return;
    }
    sheet.classList.add('is-leaving');
    await wait(300);
    busy = false;
    asking = false;
    reopenedId = '';
    say(state === 'approved' ? 'Post approved.' : 'Your changes were sent.');
    show(r.payload, true, true);
    $('approveBtn')?.focus({ preventScroll: true });
  }

  function dayBox(value) {
    return toDate(value) ? el('div', { class: 'day' }, el('b', { text: fmt(value, { day: 'numeric' }) }), fmt(value, { month: 'short' })) : el('div', { class: 'day', text: 'No date' });
  }
  function textBlock(content) {
    // The short version drops blank lines, so its three lines are all words.
    const short = content.replace(/\n\s*\n/g, '\n');
    const p = el('p', { class: 'row-text is-cut', text: short });
    const toggle = el('button', { class: 'link', type: 'button', 'aria-expanded': 'false', text: 'Read all', onclick: () => {
      const cut = p.classList.toggle('is-cut');
      p.textContent = cut ? short : content;
      toggle.textContent = cut ? 'Read all' : 'Show less';
      toggle.setAttribute('aria-expanded', String(!cut));
    } });
    toggle.hidden = true;
    requestAnimationFrame(() => { toggle.hidden = p.scrollHeight <= p.clientHeight + 1; });
    return [p, toggle];
  }
  const byName = (a) => (a.answeredBy ? ' by ' + a.answeredBy : '') + (a.answeredAt ? ' on ' + shortDay(a.answeredAt) : '');

  function answeredRow(a) {
    const yes = a.state === 'approved';
    const [words, toggle] = textBlock(a.content);
    const open = opened.has(a.id);
    return el('li', { class: 'row' }, dayBox(a.scheduledDate), el('div', {}, words,
      el('p', { class: 'row-status' }, el('span', { class: 'pill ' + (yes ? 'is-yes' : 'is-ask'), text: yes ? 'Approved' : 'Being changed' }), byName(a)),
      a.note ? el('p', { class: 'row-status', text: '“' + a.note + '”' }) : null,
      el('div', { class: 'row-links' }, toggle,
        a.final || preview ? null : el('button', { class: 'link', type: 'button', text: 'Change my answer', onclick: () => {
          reopenedId = a.id; asking = false; go('posts', true);
          $('approveBtn')?.focus({ preventScroll: true });
        } }),
        open ? null : el('button', { class: 'link', type: 'button', text: a.comments.length ? plural(a.comments.length, 'comment') : 'Comment', onclick: () => { opened.add(a.id); render(); $('f-comment-' + a.id)?.focus(); } })),
      open ? talk(a.comments, 'comment-' + a.id, 'Add a comment', { kind: 'comment', approvalId: a.id }) : null));
  }

  const STATS = [['impressions', 'impression'], ['views', 'view'], ['engagements', 'engagement'], ['likes', 'like'], ['comments', 'comment'], ['replies', 'reply', 'replies'], ['reposts', 'repost'], ['shares', 'share'], ['saves', 'save'], ['clicks', 'click']];
  const postStats = (p) => STATS.filter(([k]) => typeof p.stats[k] === 'number').slice(0, 4).map(([k, one, many]) => plural(p.stats[k], one, many)).join(', ');
  function publishedRow(p) {
    const [words, toggle] = textBlock(p.content);
    const stats = postStats(p);
    return el('li', { class: 'row' }, dayBox(p.at), el('div', {}, words,
      el('p', { class: 'row-status', text: 'Posted' + (platform(p.platform) ? ' on ' + platform(p.platform) : '') + (stats ? '. ' + stats + '.' : '') }),
      el('div', { class: 'row-links' }, toggle, p.url && /^https?:\/\//i.test(p.url) ? el('a', { class: 'link', href: p.url, target: '_blank', rel: 'noopener noreferrer', text: 'See the post' }) : null)));
  }
  function listCard(title, rows, limit) {
    if (!rows.length) return null;
    const box = el('ul', { class: 'rows' }, rows.slice(0, limit));
    const rest = rows.length - limit;
    const moreBtn = rest > 0 ? el('button', { class: 'link', type: 'button', text: 'Show ' + rest + ' more', onclick: () => { box.append(...rows.slice(limit)); moreBtn.remove(); } }) : null;
    return el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', { text: title })), box, moreBtn);
  }

  function banner() {
    const n = view.waiting.length;
    const nothing = !n && !view.answered.length && !view.published.length && !view.accounts.length && !view.results.length && !view.reports.length && !view.outreach;
    const title = reopenedId ? 'Change your answer' : n ? (n === 1 ? 'One post is' : n + ' posts are') + ' waiting for your yes' : nothing ? 'Welcome to your page' : 'You are all caught up';
    const sub = reopenedId ? 'Pick again, and ' + agencyName() + ' will get your new answer.'
      : n ? (n === 1 ? 'Read it' : 'Read each one') + ', then approve it or say what to change.'
      : nothing ? 'Posts to approve, your calendar and your results will appear here. You can already send ' + agencyName() + ' a request.'
      : 'Nothing needs your answer right now. New posts will appear here.';
    const month = today().slice(0, 7);
    const total = totals(30);
    const stats = [[planned().length, 'Planned'], [view.published.filter((p) => dayOf(p.at).startsWith(month)).length, 'Posted this month'], total.followers == null ? null : [brief(total.followers), 'Followers']];
    const done = view.answered.length, all = done + n;
    const C = 2 * Math.PI * 47;
    return el('section', { class: 'greet' },
      el('div', {}, el('p', { class: 'greet-who', text: view.client.name || 'Your page' }), el('h1', { text: title }), el('p', { class: 'greet-sub', text: sub })),
      el('div', { class: 'greet-stats' }, stats.filter(Boolean).map(([v, label]) => el('div', {}, el('b', { text: String(v) }), el('span', { text: label })))),
      all ? el('div', { class: 'ring', role: 'img', 'aria-label': done + ' of ' + all + ' posts answered' },
        svg('svg', { viewBox: '0 0 104 104' }, svg('circle', { class: 'track', cx: 52, cy: 52, r: 47 }),
          done ? svg('circle', { class: 'fill', cx: 52, cy: 52, r: 47, 'stroke-dasharray': C, 'stroke-dashoffset': C * (1 - done / all) }) : null),
        el('p', { 'aria-hidden': 'true' }, el('b', { text: done + '/' + all }), 'answered')) : null);
  }

  function accountsCard() {
    if (!view.accounts.length) return null;
    const t = totals(30);
    return el('section', { class: 'card' },
      el('div', { class: 'card-head' }, el('h2', { text: 'How your accounts are doing' }), delta(t.followersDiff, t.followersPct)),
      t.followers == null ? null : [el('p', { class: 'big', text: number(t.followers) }), el('p', { class: 'quiet small', text: 'Followers across ' + plural(view.accounts.length, 'account') + ', last 30 days' })],
      bars('followers', 30, false),
      el('button', { class: 'link', type: 'button', text: 'See all results', onclick: () => go('results') }));
  }
  function comingUp() {
    const from = today();
    const items = calendarItems().filter((i) => i.day >= from && i.kind !== 'done').slice(0, 3);
    if (!items.length) return null;
    const all = calendarItems();
    return el('section', { class: 'card' },
      el('div', { class: 'card-head' }, el('h2', { text: 'Coming up' })),
      el('div', { class: 'strip', 'aria-hidden': 'true' }, Array.from({ length: 7 }, (x, i) => addDays(from, i)).map((d) =>
        el('div', { class: (d === from ? 'is-today ' : '') + (all.some((i) => i.day === d) ? 'has-any' : '') }, fmt(d, { weekday: 'short' }), el('b', { text: fmt(d, { day: 'numeric' }) }), el('i', {})))),
      el('ul', { class: 'next' }, items.map((i) => el('li', {}, el('span', { text: i.text }), el('span', { class: 'quiet', text: i.day === from ? 'Today' : plannedDay(i.day) })))),
      el('button', { class: 'link', type: 'button', text: 'Open the calendar', onclick: () => go('calendar') }));
  }
  function asksCard() {
    const start = (hint, pick) => () => { wish.hint = hint; go('requests'); (pick ? $('filePick') : $('f-wish'))?.focus({ preventScroll: true }); if (pick && !preview) $('filePick').click(); };
    const ask = (name, text, hint, pick) => el('button', { class: 'ask', type: 'button', onclick: start(hint, pick) }, icon(name), text);
    return el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', { text: 'Need something?' })),
      el('div', { class: 'asks' }, ask('pen', 'Ask for a post', 'What should the post be about?'), ask('idea', 'Share an idea', 'What is on your mind?'),
        ask('photo', view.uploads.kinds === 'all' ? 'Send photos or video' : 'Send photos', 'What are these for?', true)));
  }
  function postsView(arriving) {
    const asked = view.answered.filter((a) => a.state === 'changes' && a.id !== reopenedId);
    const left = [desk(arriving), listCard('Being changed', asked.map(answeredRow), 5), listCard('Approved and planned', planned().filter((a) => a.id !== reopenedId).map(answeredRow), 5), listCard('Posted', view.published.map(publishedRow), 5)].filter(Boolean);
    return [banner(), el('div', { class: 'grid' },
      el('div', { class: 'col' }, left.length ? left : el('p', { class: 'card empty', text: 'When ' + agencyName() + ' sends you a post, it will be here for you to read and approve.' })),
      el('div', { class: 'col' }, accountsCard(), comingUp(), asksCard()))];
  }

  // ---------- calendar ----------
  function calendarItems() {
    return [
      ...view.waiting.map((w) => ({ day: dayOf(w.scheduledDate), kind: 'wait', text: w.content, id: w.id })),
      ...view.answered.map((a) => ({ day: dayOf(a.scheduledDate), kind: a.state === 'approved' ? 'yes' : 'ask', text: a.content, id: a.id })),
      ...view.published.map((p) => ({ day: dayOf(p.at), kind: 'done', text: p.content, post: p }))
    ].sort((a, b) => a.day.localeCompare(b.day));
  }
  const KINDS = { wait: 'Waiting for you', yes: 'Approved', ask: 'Being changed', done: 'Posted' };
  function monthGrid(month, cell) {
    const first = toDate(month + '-01');
    const lead = (first.getDay() + 6) % 7;
    const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const monday = new Date(2024, 0, 1);
    return [
      Array.from({ length: 7 }, (x, i) => el('span', { 'aria-hidden': 'true', text: new Date(2024, 0, monday.getDate() + i).toLocaleDateString(undefined, { weekday: 'short' }) })),
      Array.from({ length: lead }, () => el('div', { class: 'cal-day is-out' })),
      Array.from({ length: count }, (x, i) => cell(month + '-' + String(i + 1).padStart(2, '0')))
    ];
  }
  const shiftMonth = (month, n) => { const d = toDate(month + '-01'); return iso(new Date(d.getFullYear(), d.getMonth() + n, 1)).slice(0, 7); };
  function monthHead(month, move, small) {
    return el('div', { class: 'cal-head' }, el(small ? 'strong' : 'h2', { text: fmt(month + '-01', { month: 'long', year: 'numeric' }) }),
      el('button', { class: 'round', type: 'button', 'aria-label': 'Month before', onclick: () => move(-1) }, icon('left')),
      el('button', { class: 'round', type: 'button', 'aria-label': 'Month after', onclick: () => move(1) }, icon('right')));
  }
  function calendarView() {
    const items = calendarItems();
    const now = today();
    if (!cal.month) {
      const next = items.find((i) => i.day >= now) || items.filter((i) => i.day).pop();
      cal.day = next ? next.day : now;
      cal.month = cal.day.slice(0, 7);
    }
    const on = (d) => items.filter((i) => i.day === d);
    const picked = on(cal.day);
    const undated = items.filter((i) => !i.day);
    const line = (i) => el('li', { class: 'row' }, dayBox(i.day), el('div', {}, textBlock(i.text),
      el('p', { class: 'row-status' }, el('span', { class: 'pill' + (i.kind === 'done' ? '' : ' is-' + i.kind), text: i.kind === 'done' ? 'Posted' + (platform(i.post.platform) ? ' on ' + platform(i.post.platform) : '') : KINDS[i.kind] })),
      i.kind === 'wait' ? el('button', { class: 'link', type: 'button', text: 'Read and answer', onclick: () => { view.waiting.sort((a, b) => (b.id === i.id) - (a.id === i.id)); reopenedId = ''; asking = false; go('posts'); } }) : null));
    return [
      titleBar('Calendar', 'What is planned, and what has gone out.'),
      el('div', { class: 'grid' },
        el('section', { class: 'card cal-main' },
          monthHead(cal.month, (n) => { cal.month = shiftMonth(cal.month, n); render(); }),
          el('div', { class: 'cal' }, monthGrid(cal.month, (d) => {
            const here = on(d);
            return el('button', { class: 'cal-day' + (here.length ? ' has-any' : '') + (d === now ? ' is-today' : ''), type: 'button', 'data-key': 'day-' + d, 'aria-pressed': String(d === cal.day), 'aria-label': longDay(d) + (here.length ? ', ' + plural(here.length, 'post') : ', nothing planned'), onclick: () => { cal.day = d; render(); } },
              el('span', { class: 'cal-n', text: String(+d.slice(8)) }),
              here.length ? el('span', { class: 'dots' }, here.slice(0, 3).map((i) => el('span', { class: 'chip is-' + i.kind, text: i.text }))) : null);
          })),
          el('div', { class: 'key' }, Object.entries(KINDS).filter(([k]) => items.some((i) => i.kind === k)).map(([k, label]) => el('span', { class: 'pill' + (k === 'done' ? '' : ' is-' + k), text: label })))),
        el('div', { class: 'col' },
          el('section', { class: 'card', 'aria-live': 'polite' }, el('div', { class: 'card-head' }, el('h2', { text: cal.day === now ? 'Today' : longDay(cal.day) })),
            picked.length ? el('ul', { class: 'rows' }, picked.map(line)) : el('div', { class: 'empty' }, el('p', { text: 'Nothing planned for this day.' }),
              cal.day >= now ? el('button', { class: 'link', type: 'button', text: 'Ask for a post on this day', onclick: () => { wish.when = 'day'; wish.day = cal.day; wish.month = cal.month; wish.picking = false; wish.hint = 'What should the post be about?'; go('requests'); $('f-wish')?.focus({ preventScroll: true }); } }) : null)),
          undated.length ? listCard('No date yet', undated.map(line), 5) : null))
    ];
  }

  // ---------- results ----------
  function totals(days) {
    const of = (a) => a.ranges[days];
    const add = (k) => { const l = view.accounts.map((a) => of(a)[k]).filter((n) => typeof n === 'number'); return l.length ? l.reduce((x, y) => x + y, 0) : null; };
    // Growth counts only accounts with a number at both ends.
    const pair = (now, before) => {
      const l = view.accounts.map(of).filter((r) => typeof r[now] === 'number' && typeof r[before] === 'number');
      const was = l.reduce((n, r) => n + r[before], 0), is = l.reduce((n, r) => n + r[now], 0);
      return l.length ? { diff: is - was, pct: was ? ((is - was) / was) * 100 : null } : { diff: null, pct: null };
    };
    const f = pair('followers', 'followersStart'), i = pair('interactions', 'interactionsPrev');
    return { followers: add('followers'), followersDiff: f.diff, followersPct: f.pct, interactions: add('interactions'), interactionsDiff: i.diff, interactionsPct: i.pct, posts: add('posts'), views: add('views') };
  }
  function delta(diff, pct) {
    if (diff == null) return null;
    return el('span', { class: 'pill' + (diff > 0 ? ' is-yes' : ''), text: diff === 0 ? 'No change' : signed(diff) + (pct == null ? '' : ' (' + signed(pct, '%') + ')') });
  }
  const growth = (r) => (typeof r.followers === 'number' && r.followersStart ? ((r.followers - r.followersStart) / r.followersStart) * 100 : null);
  const METRICS = { growth: ['Follower growth', growth, '%'], followers: ['Followers', (r) => r.followers], interactions: ['Interactions', (r) => r.interactions], perPost: ['Per post', (r) => r.perPost], views: ['Views', (r) => r.views] };

  // Busy accounts: posts may only be known for part of the period, so their counts and totals say from when.
  const since = (r) => (r.partialFrom && r.posts != null ? 'since ' + shortDay(r.partialFrom) : '');
  const partial = (days) => view.accounts.filter((a) => since(a.ranges[days]));
  function partialPill(days) {
    if (!partial(days).length) return null;
    return el('span', { class: 'pill', text: view.accounts.length === 1 ? 'S' + since(view.accounts[0].ranges[days]).slice(1) : 'Part of ' + days + ' days' });
  }
  function partialNote(days) {
    const l = partial(days);
    return l.length ? el('p', { class: 'quiet small partial-note', text: 'Posts are only known ' + l.map((a) => since(a.ranges[days]) + ' for ' + a.platform + (a.handle ? ' @' + a.handle.replace(/^@/, '') : '')).join(', ') + '. Post, interaction and view totals start from there, not the full ' + days + ' days.' }) : null;
  }

  function bars(metric, days, canPick) {
    const [, read, unit] = METRICS[metric];
    const rows = view.accounts.map((a, index) => ({ a, index, value: read(a.ranges[days]) })).sort((x, y) => (y.value ?? -Infinity) - (x.value ?? -Infinity));
    const known = rows.map((r) => r.value).filter((v) => v != null);
    const hi = Math.max(0, ...known), lo = Math.min(0, ...known), span = hi - lo || 1;
    // Room is kept at the ends for the numbers beside the bars.
    const zero = lo < 0 ? 18 + (-lo / span) * 56 : 0;
    const scale = lo < 0 ? 56 : 74;
    return el('div', { class: 'bars' }, rows.map(({ a, index, value }) => {
      const track = el('span', { class: 'bar-track' });
      if (value == null) track.append(el('span', { class: 'bar-val quiet', text: metric === 'growth' ? 'Needs a second count' : 'Not known yet' }));
      else {
        const w = (Math.abs(value) / span) * scale;
        const fill = el('span', { class: 'bar-fill' + (value < 0 ? ' is-neg' : '') });
        fill.style.width = w + '%';
        fill.style.left = (value < 0 ? zero - w : zero) + '%';
        const val = el('span', { class: 'bar-val', text: unit ? signed(value, unit) : brief(value) });
        if (value < 0) val.style.right = 'calc(' + (100 - zero + w) + '% + 8px)'; else val.style.left = 'calc(' + (zero + w) + '% + 8px)';
        track.append(fill, val);
        if (lo < 0) { const z = el('span', { class: 'bar-zero' }); z.style.left = zero + '%'; track.append(z); }
      }
      const who = el('span', { class: 'bar-who' }, a.platform, a.handle ? el('small', { text: '@' + a.handle.replace(/^@/, '') }) : null);
      return canPick
        ? el('button', { class: 'bar-row', type: 'button', 'data-key': 'account-' + index, 'aria-pressed': String(index === results.account), onclick: () => { results.account = index; render(); } }, who, track)
        : el('div', { class: 'bar-row' }, who, track);
    }));
  }

  function niceTicks(lo, hi) {
    const raw = (hi - lo) / 3 || 1;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw));
    const out = [];
    for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(v);
    return out;
  }
  function drawChart(box, points, kind, name) {
    const line = kind === 'followers';
    if (points.length < (line ? 2 : 1) || (!line && points.every((p) => !p.value))) {
      box.replaceChildren(el('p', { class: 'empty', text: line ? 'The line starts once there are follower counts for two different days.' : 'No interactions known for this period.' }));
      return;
    }
    const W = box.clientWidth || 320, H = box.clientHeight || 190;
    const values = points.map((p) => p.value);
    const min = line ? Math.min(...values) : 0, max = Math.max(...values);
    const ticks = niceTicks(line && min === max ? min - 1 : min, max);
    const lo = ticks[0], hi = ticks[ticks.length - 1];
    const L = 12 + Math.max(...ticks.map((v) => brief(v).length)) * 7, B = 22, T = 8, R = 10;
    const time = (p) => Date.parse(p.date), x0 = time(points[0]), x1 = time(points[points.length - 1]);
    const slot = (W - L - R) / points.length;
    const x = (i) => (line ? L + ((time(points[i]) - x0) / (x1 - x0 || 1)) * (W - L - R) : L + slot * (i + 0.5));
    const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
    const pic = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', tabindex: '0', 'aria-label': name + ' ' + kind + ', ' + shortDay(points[0].date) + ' to ' + shortDay(points[points.length - 1].date) + ', from ' + number(values[0]) + ' to ' + number(values[values.length - 1]) },
      ticks.map((v) => [svg('line', { class: 'rule', x1: L, x2: W - R, y1: y(v), y2: y(v) }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end', text: brief(v) })]).flat());
    if (line) {
      const path = points.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.value).toFixed(1)).join('');
      const last = points.length - 1;
      pic.append(svg('path', { class: 'area', d: path + 'L' + x(last) + ' ' + (H - B) + 'L' + x(0) + ' ' + (H - B) + 'Z' }), svg('path', { class: 'line', d: path }), svg('circle', { class: 'dot', cx: x(last), cy: y(points[last].value), r: 5 }));
    } else {
      const w = Math.min(24, Math.max(2, slot - 2));
      points.forEach((p, i) => {
        if (!p.value) return;
        const h = H - B - y(p.value), r = Math.min(4, w / 2, h);
        pic.append(svg('path', { class: 'stick', d: `M${x(i) - w / 2} ${H - B}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` }));
      });
    }
    (points.length > 1 ? [0, points.length - 1] : [0]).forEach((i, k) => pic.append(svg('text', { x: k ? W - R : L, y: H - 4, 'text-anchor': k ? 'end' : 'start', text: shortDay(points[i].date) })));
    const hover = svg('g', {}), tip = el('div', { class: 'tip', hidden: true });
    pic.append(hover);
    box.replaceChildren(pic, tip);
    let at = points.length - 1;
    const point = (i) => {
      at = i;
      const p = points[i];
      hover.replaceChildren(svg('line', { class: 'cross', x1: x(i), x2: x(i), y1: T, y2: H - B }), ...(line ? [svg('circle', { class: 'dot', cx: x(i), cy: y(p.value), r: 5 })] : []));
      tip.replaceChildren(el('b', { text: number(p.value) + (line ? ' followers' : ' interactions') }), shortDay(p.date) + (p.posts != null ? ', ' + plural(p.posts, 'post') : ''));
      tip.hidden = false;
      tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, x(i) - tip.offsetWidth / 2)) + 'px';
    };
    const away = () => { tip.hidden = true; hover.replaceChildren(); };
    const nearest = (e) => {
      const px = e.clientX - box.getBoundingClientRect().left;
      point(points.reduce((best, p, i) => (Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best), 0));
    };
    pic.addEventListener('pointermove', nearest);
    pic.addEventListener('pointerdown', nearest);
    pic.addEventListener('pointerleave', away);
    pic.addEventListener('focus', () => point(at));
    pic.addEventListener('blur', away);
    pic.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      point(Math.max(0, Math.min(points.length - 1, at + (e.key === 'ArrowRight' ? 1 : -1))));
    });
  }

  function segment(label, options, picked, pick) {
    return el('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(([value, text]) =>
      el('button', { type: 'button', 'data-key': label + value, 'aria-pressed': String(value === picked), text, onclick: () => pick(value) })));
  }
  function accountsTable(days) {
    const cell = (v, note) => el('td', {}, v == null ? '' : brief(v), v != null && note ? el('small', { text: note }) : null);
    return el('div', { class: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, ['Account', 'Followers', 'Growth', 'Posts', 'Interactions', 'Views'].map((t) => el('th', { scope: 'col', text: t })))),
      el('tbody', {}, view.accounts.map((a) => {
        const r = a.ranges[days], g = growth(r);
        return el('tr', {}, el('th', { scope: 'row', text: a.platform }), cell(r.followers), el('td', { text: g == null ? '' : signed(g, '%') }), cell(r.posts, since(r)), cell(r.interactions, since(r)), cell(r.views, since(r)));
      }))));
  }
  function typedTable(r) {
    return el('table', {}, el('caption', { class: 'sr-only', text: 'Results for ' + period(r) }),
      el('tbody', {}, r.numbers.map((n) => {
        const diff = n.previous == null ? null : n.value - n.previous;
        return el('tr', {}, el('th', { scope: 'row', text: n.label }), el('td', { text: number(n.value) }), el('td', {}, delta(diff, null)));
      })));
  }
  const typedBody = (r) => [typedTable(r), r.note ? el('p', { class: 'prose', text: r.note }) : null];

  const STAGES = { contacted: ['Contacted', ''], replied: ['Replied', ' is-yes'], won: ['Said yes', ' is-yes'], lost: ['Not a fit', ''] };
  const outreachNumbers = (t) => [['People contacted', t.people], ['Messages sent', t.sent], ['Replied', t.replied], ['Said yes', t.won]];
  function outreachCard() {
    if (!view.outreach) return null;
    const t = view.outreach.totals, shown = view.outreach.people || [];
    return el('section', { class: 'card outreach', id: 'outreachCard' },
      el('div', { class: 'card-head' }, el('div', {}, el('h2', { text: 'Outreach for you' }),
        el('p', { class: 'quiet small', text: t.sentRecent || t.repliedRecent ? 'Last 30 days: ' + plural(t.sentRecent, 'message') + ' sent, ' + plural(t.repliedRecent, 'reply', 'replies') + '.' : 'People ' + agencyName() + ' contacted on your behalf.' }))),
      el('dl', { class: 'stats' }, outreachNumbers(t).map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: brief(v) })))),
      shown.map((p) => {
        const id = p.name + '|' + p.company + '|' + p.platform;
        const name = p.name || p.company || 'Name not given';
        const under = [p.name ? p.company : '', p.platform, p.at ? shortDay(p.at) : ''].filter(Boolean).join(', ');
        const top = [el('span', { class: 'person-name' }, el('b', { text: name }), under ? el('small', { text: under }) : null), el('span', { class: 'pill' + STAGES[p.state][1], text: STAGES[p.state][0] })];
        return p.messages.length
          ? el('details', { class: 'person', open: people.has(id), ontoggle: (e) => people[e.target.open ? 'add' : 'delete'](id) }, el('summary', {}, top), el('div', {}, p.messages.map((m) => [el('p', { class: 'quiet small', text: 'Sent ' + shortDay(m.at) }), el('p', { class: 'prose', text: m.text })])))
          : el('div', { class: 'person is-plain' }, top);
      }),
      shown.length && shown.length < t.people ? el('p', { class: 'quiet small person-more', text: 'The latest ' + shown.length + ' of ' + number(t.people) + ' people.' }) : null);
  }

  function resultsView() {
    const days = results.days, t = totals(days);
    const has = view.accounts.length;
    const body = [];
    const side = [];
    if (view.reports.length) side.push(el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', { text: 'Reports from ' + agencyName() })),
      view.reports.map((r, i) => el('details', { open: i === 0 }, el('summary', { text: period(r) }), el('div', {}, el('p', { class: 'prose', text: r.text }), el('button', { class: 'link', type: 'button', text: 'Download this report', onclick: () => openReport(r) }))))));
    if (view.results.length) side.push(el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', { text: 'Numbers from ' + agencyName() })),
      view.results.map((r, i) => el('details', { open: i === 0 }, el('summary', { text: period(r) }), el('div', {}, typedBody(r))))));
    if (has) {
      if (!view.accounts[results.account]) results.account = 0;
      const a = view.accounts[results.account], r = a.ranges[days];
      const metrics = Object.entries(METRICS).filter(([k, [, read]]) => k === 'growth' || view.accounts.some((x) => read(x.ranges[days]) != null)).map(([k, [text]]) => [k, text]);
      if (!metrics.some(([k]) => k === results.metric)) results.metric = 'growth';
      const kpi = (label, value, d, dark) => (value == null ? null : el('section', { class: 'card kpi' + (dark ? ' is-dark' : '') }, el('span', { text: label }), el('b', { text: brief(value) }), d || el('span', { class: 'pill', text: 'Last ' + days + ' days' })));
      const chart = el('div', { class: 'chart' });
      const g = growth(r);
      body.push(
        el('div', { class: 'kpis' }, kpi('Total followers', t.followers, delta(t.followersDiff, t.followersPct), true), kpi('Interactions', t.interactions, partialPill(days) || delta(t.interactionsDiff, t.interactionsPct)), kpi('Posts', t.posts, partialPill(days)), kpi('Views', t.views, partialPill(days))),
        el('div', { class: 'grid is-results' },
          el('div', { class: 'col' }, el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', { text: 'Account by account' })),
            segment('Compare by', metrics, results.metric, (m) => { results.metric = m; render(); }), bars(results.metric, days, true), partialNote(days),
            el('details', {}, el('summary', { text: 'See every number' }), accountsTable(days))), side),
          el('section', { class: 'card' },
            el('div', { class: 'card-head' }, el('div', {}, el('h2', { text: a.platform }), a.handle ? el('p', { class: 'quiet small', text: '@' + a.handle.replace(/^@/, '') }) : null), g == null ? null : el('span', { class: 'pill' + (g > 0 ? ' is-yes' : ''), text: signed(g, '%') + ' followers' })),
            el('dl', { class: 'stats' }, [['Followers', r.followers], ['Interactions per post', r.perPost], ['Posts', r.posts], ['Views', r.views]].filter(([, v]) => v != null).map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: brief(v) }), since(r) && (k === 'Posts' || k === 'Views') ? el('dd', { class: 'since', text: since(r) }) : null))),
            segment('Chart', [['followers', 'Followers'], ['interactions', 'Interactions']], results.line, (v) => { results.line = v; render(); }), chart,
            r.best ? el('p', { class: 'best' }, 'Best post, ' + shortDay(r.best.at) + ': ', el('q', { text: r.best.text.slice(0, 180) + (r.best.text.length > 180 ? '...' : '') }), ' ' + plural(r.best.interactions, 'interaction') + '. ',
              /^https?:\/\//i.test(r.best.url) ? el('a', { href: r.best.url, target: '_blank', rel: 'noopener noreferrer', text: 'See the post' }) : null) : null)));
      requestAnimationFrame(() => { if (chart.isConnected) drawChart(chart, r.lines[results.line], results.line, a.platform); });
    }
    if (!has && side.length) body.push(el('div', { class: side.length > 1 ? 'grid' : '' }, side));
    if (view.outreach) body.push(outreachCard());
    if (!body.length) body.push(el('p', { class: 'card empty', text: 'Followers, interactions and views for each of your accounts will show here once ' + agencyName() + ' adds them.' }));
    return [titleBar('Results', has ? 'Every account, side by side.' : 'How your accounts are doing.',
      has ? segment('Period', [[7, '7 days'], [30, '30 days'], [90, '90 days']], days, (d) => { results.days = d; render(); }) : null,
      has || view.results.length || view.reports.length || view.outreach ? el('button', { class: 'btn btn-yes btn-small', type: 'button', id: 'reportBtn', onclick: () => openReport() }, icon('down'), 'Download report') : null), ...body];
  }

  // ---------- the report to keep ----------
  // Without a chosen report this covers the period on screen.
  function openReport(chosen) {
    const days = results.days;
    const to = chosen ? chosen.to : today(), from = chosen ? chosen.from : addDays(to, -days);
    const inside = (a, b) => (a || b) <= to && b >= from;
    const words = chosen ? [chosen] : view.reports.filter((r) => inside(r.from, r.to)).slice(0, 1);
    const typedOnes = view.results.filter((r) => inside(r.from, r.to)).slice(0, 1);
    const posts = view.published.filter((p) => dayOf(p.at) >= from && dayOf(p.at) <= to);
    const t = totals(days), live = !chosen && view.accounts.length;
    const kpis = live ? [['Followers', t.followers, t.followersDiff], ['Interactions', t.interactions, partial(days).length ? null : t.interactionsDiff], ['Posts', t.posts], ['Views', t.views]].filter(([, v]) => v != null) : [];
    const dialog = $('reportDialog');
    const print = () => {
      const title = document.title;
      document.title = (view.client.name || 'Report') + ' ' + from + ' to ' + to;   // the file name when saved as a PDF
      window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
      // Browsers cut off pages printed out of a dialog, so a plain copy is printed.
      document.querySelector('.paper')?.remove();
      document.body.append(el('div', { class: 'paper', 'aria-hidden': 'true' }, dialog.querySelector('.report').cloneNode(true)));
      window.print();
    };
    dialog.onclose = () => document.querySelector('.paper')?.remove();
    dialog.replaceChildren(
      el('div', { class: 'report-tools' }, el('strong', { text: 'Your report' }), el('div', { class: 'title-tools' },
        el('button', { class: 'btn btn-yes btn-small', type: 'button', id: 'savePdf', text: 'Save as PDF', onclick: print }), el('button', { class: 'round', type: 'button', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('close')))),
      el('article', { class: 'report' },
        el('div', { class: 'report-brand' }, view.agency.logo ? el('img', { class: 'agency-logo', src: view.agency.logo, alt: '' }) : null, view.agency.name),
        el('h1', {}, view.client.name || 'Your report', el('i', { text: '.' })), el('p', { class: 'quiet', text: period({ from, to }) }),
        kpis.length ? el('div', { class: 'report-kpis' }, kpis.map(([k, v, d]) => el('div', {}, el('span', { text: k }), el('b', { text: brief(v) }), d ? el('span', { text: signed(d) + ' in ' + days + ' days' }) : null))) : null,
        words.map((r) => [el('h2', { text: chosen ? 'What happened' : 'What happened, ' + period(r) }), el('p', { class: 'prose', text: r.text })]),
        live ? [el('h2', { text: 'Account by account' }), bars('followers', days, false), accountsTable(days), partialNote(days)] : null,
        typedOnes.map((r) => [el('h2', { text: 'Numbers, ' + period(r) }), typedBody(r)]),
        !chosen && view.outreach ? [el('h2', { text: 'Outreach for you, so far' }), el('div', { class: 'report-kpis' }, outreachNumbers(view.outreach.totals).map(([k, v]) => el('div', {}, el('span', { text: k }), el('b', { text: brief(v) }))))] : null,
        posts.length ? [el('h2', { text: 'Posts that went out' }), el('ul', { class: 'rows' }, posts.map((p) => el('li', { class: 'row' }, dayBox(p.at), el('div', {}, el('p', { class: 'row-text', text: p.content }), el('p', { class: 'row-status', text: platform(p.platform) + (postStats(p) ? ', ' + postStats(p) : '') })))))] : null,
        el('p', { class: 'report-foot', text: 'Made on ' + fmt(today(), { day: 'numeric', month: 'long', year: 'numeric' }) + '. Posterix from Subaru Labs.' })));
    dialog.showModal();
  }

  // ---------- requests ----------
  const MB = 1024 * 1024;
  const sizeText = (n) => (n >= MB ? (n / MB).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  // Makes a photo small enough to send on this device, before it leaves.
  async function shrinkPhoto(file, limit) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      for (const [edge, quality] of [[2048, 0.86], [1600, 0.8], [1280, 0.7]]) {
        const scale = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = el('canvas', { width: Math.max(1, Math.round(img.naturalWidth * scale)), height: Math.max(1, Math.round(img.naturalHeight * scale)) });
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', quality);
        if (data.length * 0.75 <= limit) return data;
      }
      return '';
    } catch (e) {
      return '';
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function putFile(url, file, onProgress) {
    return new Promise((resolve) => {
      const x = new XMLHttpRequest();
      x.open('PUT', url);
      x.upload.addEventListener('progress', (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); });
      x.addEventListener('load', () => resolve(x.status >= 200 && x.status < 300));
      x.addEventListener('error', () => resolve(false));
      x.addEventListener('abort', () => resolve(false));
      x.send(file);
      file.stopSending = () => x.abort();
    });
  }
  async function addFiles(picked) {
    if (preview) return;
    const added = Array.from(picked).slice(0, Math.max(0, 10 - files.length)).map((raw) => ({ raw, name: raw.name, type: raw.type, size: raw.size, progress: 0, id: '', error: '', thumb: /^image\/(jpeg|png|webp|gif)$/.test(raw.type) ? URL.createObjectURL(raw) : '' }));
    files.push(...added);
    render();
    for (const f of added) {
      if (!files.includes(f)) continue;
      await sendFile(f);
      showFiles();
    }
  }
  async function sendFile(f) {
    const { kinds, maxBytes } = view.uploads;
    let body = { name: f.name, size: f.size };
    if (kinds === 'photos') {
      if (!f.type.startsWith('image/')) { f.error = 'Only photos can be sent here. Paste a link to this file instead.'; return; }
      const data = await shrinkPhoto(f.raw, maxBytes);
      if (!data) { f.error = 'This photo could not be read. Try a JPG or PNG.'; return; }
      body = { name: f.name.replace(/\.[a-z0-9]+$/i, '') + '.jpg', data };
    } else if (f.size > maxBytes) { f.error = 'Over ' + Math.round(maxBytes / MB) + ' MB. Paste a link to it instead.'; return; }
    f.progress = 0.05;
    showFiles();
    const r = await api('upload', body);
    if (!r.ok) { f.error = r.payload.error || 'This file was not sent. Remove it and try again.'; if (r.payload.code === 'LINK_CLOSED') linkClosed(); return; }
    if (r.payload.uploadUrl && !(await putFile(r.payload.uploadUrl, f.raw, (p) => { f.progress = Math.max(0.05, p); showFiles(); }))) {
      f.error = 'This file did not finish sending. Remove it and try again.';
      return;
    }
    f.id = r.payload.file.id;
    f.progress = 1;
  }
  function fileRow(f) {
    return el('li', { class: 'file' },
      f.thumb ? el('img', { class: 'file-pic', src: f.thumb, alt: '' }) : el('span', { class: 'file-pic' }, icon('file')),
      el('div', {}, el('b', { text: f.name }), f.error ? el('span', { class: 'problem', role: 'alert', text: f.error }) : f.id ? el('span', { class: 'quiet', text: sizeText(f.size) + ', ready to send' }) : el('progress', { max: '1', value: String(f.progress), 'aria-label': 'Sending ' + f.name })),
      el('button', { class: 'round', type: 'button', 'aria-label': 'Remove ' + f.name, onclick: () => { if (f.raw.stopSending) f.raw.stopSending(); if (f.thumb) URL.revokeObjectURL(f.thumb); files = files.filter((x) => x !== f); showFiles(); } }, icon('close')));
  }
  function showFiles() {
    const box = $('files');
    if (!box) return;
    box.replaceChildren(...files.map(fileRow));
    const sending = files.some((f) => !f.id && !f.error);
    $('sendWish').disabled = !!preview || sending;
    $('sendWish').textContent = sending ? 'Adding your files' : 'Send to ' + agencyName();
  }

  function whenPicker() {
    const pick = (value) => () => { wish.when = value; wish.picking = value === 'day'; if (value === 'day' && !wish.month) wish.month = today().slice(0, 7); render(); };
    const choice = (value, text) => el('button', { class: 'choice', type: 'button', 'data-key': 'when-' + value, disabled: !!preview, 'aria-pressed': String(wish.when === value), text, onclick: pick(value) });
    return el('div', { class: 'when', role: 'group', 'aria-label': 'When do you need it?' }, el('strong', { text: 'When do you need it?' }),
      el('div', { class: 'chips' }, choice('', 'No rush'), choice('week', 'This week'), choice('next', 'Next week'), choice('day', wish.when === 'day' && wish.day ? plannedDay(wish.day) : 'Pick a day')),
      wish.when === 'day' && wish.picking ? [el('div', { class: 'cal' }, monthGrid(wish.month, (d) => el('button', { class: 'cal-day' + (d === today() ? ' is-today' : ''), type: 'button', disabled: d < today(), 'aria-pressed': String(d === wish.day), 'aria-label': longDay(d), onclick: () => { wish.day = d; wish.picking = false; render(); } }, el('span', { class: 'cal-n', text: String(+d.slice(8)) })))),
        monthHead(wish.month, (n) => { wish.month = shiftMonth(wish.month, n); render(); }, true)] : null);
  }
  const wantedDay = () => {
    const now = today(), left = (7 - toDate(now).getDay()) % 7;   // days to Sunday
    return wish.when === 'week' ? addDays(now, left) : wish.when === 'next' ? addDays(now, left + 7) : wish.when === 'day' ? wish.day : '';
  };
  async function sendWish() {
    if (busy) return;
    const ready = files.filter((f) => f.id);
    if (!(typed.wish || '').trim() && !ready.length && !(typed.link || '').trim()) { showProblem('Write what you need, or add a file or link first.', 'wish'); $('f-wish').focus(); return; }
    busy = true;
    $('sendWish').disabled = true;
    const r = await api('send', { kind: 'request', text: typed.wish || '', link: typed.link || '', wantedBy: wantedDay(), files: ready.map((f) => f.id), by: savedName() });
    busy = false;
    if (!r.ok) {
      if (await outOfDate(r)) return;
      $('sendWish').disabled = false;
      showProblem(r.payload.error || 'Your request was not sent. Try again.', 'wish');
      return;
    }
    files.forEach((f) => { if (f.thumb) URL.revokeObjectURL(f.thumb); });
    files = [];
    typed.wish = typed.link = '';
    Object.assign(wish, { when: '', day: '', month: '', picking: false, hint: '' });
    say('Sent to ' + agencyName() + '.');
    show(r.payload, true);
  }

  const STATES = { sent: ['Sent', ''], seen: ['Seen', ''], making: ['Being made', 'is-ask'], posted: ['Posted', 'is-yes'] };
  function requestRow(m) {
    const [label, tone] = STATES[m.state] || STATES.sent;
    return el('li', { class: 'request' },
      el('div', { class: 'request-top' }, el('span', { text: shortDay(m.at) + (m.by ? ', ' + m.by : '') + (m.wantedBy ? '. Needed by ' + plannedDay(m.wantedBy) : '') }), el('span', { class: 'pill ' + tone, text: label })),
      m.text ? el('p', { class: 'row-text', text: m.text }) : null,
      m.link ? el('p', {}, el('a', { href: m.link, target: '_blank', rel: 'noopener noreferrer', text: m.link.replace(/^https?:\/\//, '').slice(0, 60) })) : null,
      m.files.length ? el('p', { class: 'row-status', text: plural(m.files.length, 'file') + ': ' + m.files.map((f) => f.name).join(', ') }) : null,
      m.replies.length || opened.has(m.id) ? talk(m.replies, 'reply-' + m.id, 'Reply', { kind: 'reply', parentId: m.id })
        : el('button', { class: 'link', type: 'button', text: 'Add to this', onclick: () => { opened.add(m.id); render(); $('f-reply-' + m.id)?.focus(); } }));
  }
  function requestsView() {
    const all = view.uploads.kinds === 'all';
    const pick = el('input', { type: 'file', id: 'filePick', multiple: true, accept: view.uploads.accept, disabled: !!preview, 'aria-label': all ? 'Add photos, videos or files' : 'Add photos', onchange: () => { addFiles(pick.files); pick.value = ''; } });
    const drop = el('div', { class: 'drop' }, icon('photo'), el('div', {}, el('b', { text: all ? 'Add photos, videos or files' : 'Add photos' }),
      el('span', { class: 'quiet small', text: all ? 'Up to 200 MB each' : 'For videos and other files, paste a link below' })), pick);
    ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, () => drop.classList.add('is-over')));
    ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('is-over')));
    const parts = [titleBar('Requests', 'Ask for a post, share an idea, or send something to use.'),
      el('div', { class: 'grid' },
        el('section', { class: 'card' },
          el('label', { class: 'field' }, 'What do you need?', field('textarea', 'wish', { maxlength: '2000', rows: '4', placeholder: wish.hint || 'For example: we open a second shop on Saturday, can we announce it?' })),
          drop, el('ul', { class: 'files', id: 'files' }),
          el('label', { class: 'field when' }, 'Link', field('input', 'link', { type: 'url', inputmode: 'url', maxlength: '500', placeholder: 'Google Drive or Dropbox link' })),
          whenPicker(), problemLine('wish'), nameRow(),
          el('button', { class: 'btn btn-yes when', type: 'button', id: 'sendWish', onclick: sendWish })),
        el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', { text: 'What you have sent' })),
          view.requests.length ? el('ul', {}, view.requests.map(requestRow)) : el('p', { class: 'empty', text: 'Your requests and the replies will be listed here.' })))];
    queueMicrotask(showFiles);
    return parts;
  }

  // ---------- page ----------
  function titleBar(title, sub, ...tools) {
    return el('div', { class: 'title' }, el('div', {}, el('h1', {}, title, el('i', { text: '.', 'aria-hidden': 'true' })), el('p', { text: sub })), el('div', { class: 'title-tools' }, tools));
  }
  const newestReply = () => [...view.requests.flatMap((r) => r.replies), ...view.waiting.flatMap((w) => w.comments), ...view.answered.flatMap((a) => a.comments)].filter((m) => m.from === 'team').reduce((t, m) => (m.at > t ? m.at : t), '');
  const requestReplies = () => view.requests.flatMap((r) => r.replies).filter((m) => m.from === 'team' && m.at > keep.get(SEEN_KEY)).length;

  function renderTabs() {
    const tabs = [['posts', 'Posts', view.waiting.length], ['calendar', 'Calendar', 0], ['results', 'Results', 0], ['requests', 'Requests', tab === 'requests' ? 0 : requestReplies()]];
    $('tabs').replaceChildren(...tabs.map(([id, label, count]) => el('button', { class: 'tab', type: 'button', 'data-tab': id, 'aria-current': tab === id ? 'page' : null, onclick: () => go(id) },
      icon(id), label, count ? el('span', { class: 'tab-count' }, el('span', { 'aria-hidden': 'true', text: String(count) }), el('span', { class: 'sr-only', text: id === 'posts' ? count + ' waiting for you' : count + ' new' })) : null)));
  }
  const VIEWS = { posts: postsView, calendar: calendarView, results: resultsView, requests: requestsView };
  function render(arriving) {
    const box = $('view');
    // Keep the caret where it was when the page redraws under someone typing.
    const was = document.activeElement, key = was && box.contains(was) ? was.dataset.key : '';
    const caret = key && 'selectionStart' in was ? [was.selectionStart, was.selectionEnd] : null;
    box.classList.remove('is-new');
    box.replaceChildren(...VIEWS[tab](arriving).flat().filter(Boolean));
    const back = key && box.querySelector('[data-key="' + CSS.escape(key) + '"]');
    if (back) { back.focus({ preventScroll: true }); if (caret && back.setSelectionRange && back.type !== 'url') back.setSelectionRange(...caret); }
    renderTabs();
    if (tab === 'requests' && !preview) keep.set(SEEN_KEY, newestReply() || keep.get(SEEN_KEY));
  }
  function go(next, stay) {
    const moved = tab !== next;
    tab = next;
    if (next !== 'posts') { reopenedId = ''; asking = false; }
    render(stay);
    if (moved) { $('view').classList.add('is-new'); }
    window.scrollTo({ top: 0, behavior: moved || still.matches ? 'auto' : 'smooth' });
  }
  function show(payload, force, arriving) {
    view = payload;
    const key = JSON.stringify(payload) + today();
    if (!force && key === shownKey) return;
    shownKey = key;
    $('closed').hidden = true;
    $('page').hidden = false;
    if (preview) {
      $('previewBar').textContent = 'Preview: this is what ' + (view.client.name || 'your client') + ' sees. Only they can answer.';
      $('previewBar').hidden = false;
    }
    $('agencyName').textContent = view.agency.name || (view.agency.logo ? '' : view.client.name);
    const logo = $('agencyLogo');
    logo.hidden = !view.agency.logo;
    if (view.agency.logo && logo.src !== view.agency.logo) logo.src = view.agency.logo;
    const n = view.waiting.length;
    document.title = (n ? '(' + n + ') ' : '') + (view.client.name || 'Your page');
    render(arriving);
  }

  async function load() {
    const r = await api('view');
    if (busy) return;
    if (r.ok) { show(r.payload); return; }
    if (r.payload.code === 'LINK_CLOSED') { linkClosed(); return; }
    if (!view) showClosed('This page could not load', preview ? (r.payload.error || 'Check your connection, then try again.') : 'Check your connection, then try again.', true);
  }

  $('closedRetry').addEventListener('click', load);
  window.addEventListener('hashchange', () => location.reload());
  if (!preview && !/^[a-f0-9]{48}$/.test(token)) { linkClosed(); return; }
  load();
  const refresh = () => { if (!document.hidden && !busy) load(); };
  setInterval(refresh, preview ? 5000 : 60000);
  document.addEventListener('visibilitychange', refresh);
  let width = innerWidth;
  window.addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; if (view && tab === 'results') render(); } });
})();
