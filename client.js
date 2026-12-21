/**
 * The page a client opens from their private link.
 * Everything from the server is put on the page as text, never as HTML.
 */
(() => {
  'use strict';
  const token = (location.hash || '').slice(1);
  // The team opens this page from the app as #preview=<client id>. It then reads
  // the page with their own access and every way to answer is switched off.
  const preview = token.startsWith('preview=') ? decodeURIComponent(token.slice(8)) : '';
  const NAME_KEY = 'posterix-client-name';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const $ = (id) => document.getElementById(id);

  let view = null;
  let shownKey = '';      // what the desk is showing, so a refresh does not wipe typing
  let recordKey = '';
  let asking = false;     // the "what should change" box is open
  let busy = false;
  let reopenedId = '';    // an answered post the client pulled back to change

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
    children.flat().forEach((c) => { if (c) node.append(c); });
    return node;
  }
  const say = (text) => { $('live').textContent = text; };
  const wait = (ms) => new Promise((r) => setTimeout(r, still.matches ? 0 : ms));

  // A plain date such as 2026-12-24 means that day wherever the client is.
  function toDate(value) {
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    const d = day ? new Date(+day[1], day[2] - 1, +day[3]) : new Date(value || NaN);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const fmt = (value, options) => { const d = toDate(value); return d ? d.toLocaleDateString(undefined, options) : ''; };
  const plannedDay = (v) => fmt(v, { weekday: 'short', day: 'numeric', month: 'short' });
  const shortDay = (v) => fmt(v, { day: 'numeric', month: 'short' });
  const period = (r) => {
    const a = fmt(r.from, { day: 'numeric', month: 'short' });
    const b = fmt(r.to, { day: 'numeric', month: 'short', year: 'numeric' });
    return a && b ? a + ' to ' + b : (b || a || 'Latest');
  };
  const number = (n) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n);
  const PLATFORMS = { twitter: 'X', linkedin: 'LinkedIn', tiktok: 'TikTok', youtube: 'YouTube' };
  const platform = (p) => PLATFORMS[p] || (p ? p[0].toUpperCase() + p.slice(1) : '');

  function savedName() { try { return localStorage.getItem(NAME_KEY) || ''; } catch (e) { return ''; } }
  function saveName(v) { try { localStorage.setItem(NAME_KEY, v); } catch (e) { /* private mode */ } }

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
    if (preview) return action === 'view' ? readPreview() : { ok: false, payload: { error: 'This is a preview. Only your client can answer.' } };
    try {
      const res = await fetch('/api/client/' + action, {
        method: 'POST', cache: 'no-store', credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, ...body })
      });
      const payload = await res.json().catch(() => ({}));
      return { ok: res.ok && payload.ok === true, payload };
    } catch (e) {
      return { ok: false, payload: { code: 'OFFLINE', error: 'No connection. Your answer was not sent. Try again.' } };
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

  // ---------- the post on the desk ----------
  const current = () => (view.answered.find((a) => a.id === reopenedId && !a.final)) || view.waiting[0] || null;

  function renderDesk(arriving) {
    const desk = $('desk');
    const post = current();
    const key = post ? [post.id, view.waiting.length, asking].join('|') : 'none';
    if (key === shownKey) return;
    shownKey = key;
    if (!post) { desk.replaceChildren(); return; }

    const more = view.waiting.filter((w) => w.id !== post.id).length;
    const problem = el('p', { class: 'problem', role: 'alert', hidden: true });
    const nameInput = el('input', { type: 'text', autocomplete: 'name', maxlength: '60', placeholder: 'Your name', 'aria-label': 'Your name', id: 'nameInput' });
    nameInput.value = savedName();
    nameInput.addEventListener('input', () => saveName(nameInput.value.trim()));

    const sheet = el('article', { class: 'sheet' + (arriving ? ' is-next' : '') },
      el('div', { class: 'sheet-meta' },
        el('span', { text: post.scheduledDate ? 'Planned for ' + plannedDay(post.scheduledDate) : 'No date set yet' }),
        more ? el('span', { class: 'sheet-more', text: more + ' more' }) : null),
      el('div', { class: 'sheet-words' },
        el('div', { class: 'sheet-text' + (post.content.length > 420 ? ' is-long' : ''), text: post.content, tabindex: '0' })));

    if (asking) {
      const note = el('textarea', { maxlength: '2000', required: true, id: 'noteInput', placeholder: 'For example: swap the opening line, and leave out the price.' });
      if (post.note) note.value = post.note;
      note.addEventListener('input', () => { problem.hidden = true; });
      sheet.append(
        el('label', { class: 'field' }, 'What should change?', note),
        el('div', { class: 'actions' },
          el('button', { class: 'btn btn-quiet', type: 'button', text: 'Back', onclick: () => { asking = false; renderDesk(); $('askBtn')?.focus(); } }),
          el('button', { class: 'btn btn-yes', type: 'button', id: 'sendNote', text: 'Send changes', onclick: () => {
            if (!note.value.trim()) { problem.textContent = 'Say what you would like changed, then send it.'; problem.hidden = false; note.focus(); return; }
            answer(post, 'changes', note.value, sheet, problem);
          } })));
    } else {
      sheet.append(el('div', { class: 'actions' },
        el('button', { class: 'btn btn-quiet', type: 'button', id: 'askBtn', text: 'Ask for changes', onclick: () => { asking = true; renderDesk(); $('noteInput').focus(); } }),
        el('button', { class: 'btn btn-yes', type: 'button', id: 'approveBtn', text: 'Approve', onclick: () => answer(post, 'approved', '', sheet, problem) })));
    }
    if (preview) sheet.querySelectorAll('button, input').forEach((b) => { b.disabled = true; });
    nameInput.disabled = !!preview;
    sheet.append(problem, el('label', { class: 'name-row' }, 'Answering as', nameInput));
    desk.replaceChildren(el('div', { class: 'pile' + (more ? ' has-more' : '') + (more > 1 ? ' has-lots' : '') }, sheet));
  }

  async function answer(post, state, note, sheet, problem) {
    if (busy) return;
    busy = true;
    problem.hidden = true;
    const by = savedName();
    sheet.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    // Stamp straight away; it is taken off again if the answer cannot be saved.
    const stamp = el('div', { class: 'stamp' + (state === 'changes' ? ' is-ask' : ''), 'aria-hidden': 'true' },
      state === 'approved' ? 'Approved' : 'Changes sent', el('small', { text: by ? 'by ' + by : fmt(new Date().toISOString(), { day: 'numeric', month: 'long' }) }));
    sheet.querySelector('.sheet-words').append(stamp);
    const [r] = await Promise.all([api('answer', { approvalId: post.id, state, note, by }), wait(700)]);

    if (!r.ok) {
      stamp.remove();
      sheet.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      busy = false;
      if (r.payload.code === 'LINK_CLOSED') { linkClosed(); return; }
      if (r.payload.code === 'MOVED_ON') { asking = false; reopenedId = ''; shownKey = ''; await load(); say(r.payload.error); showProblem(r.payload.error); return; }
      problem.textContent = r.payload.error || 'Your answer was not saved. Try again.';
      problem.hidden = false;
      return;
    }
    sheet.classList.add('is-leaving');
    await wait(300);
    busy = false;
    asking = false;
    reopenedId = '';
    shownKey = '';
    say(state === 'approved' ? 'Post approved.' : 'Your changes were sent.');
    show(r.payload, true);
    const next = $('approveBtn');
    if (next) next.focus({ preventScroll: true });
  }
  function showProblem(text) {
    const box = document.querySelector('.sheet .problem');
    if (box) { box.textContent = text; box.hidden = false; } else $('subline').textContent = text;
  }

  // ---------- everything settled ----------
  function day(value) {
    const box = el('div', { class: 'day' });
    if (toDate(value)) box.append(el('b', { text: fmt(value, { day: 'numeric' }) }), fmt(value, { month: 'short' }));
    else box.append('No date');
    return box;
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
    requestAnimationFrame(() => { toggle.hidden = p.scrollHeight <= p.clientHeight + 1; });
    return [p, toggle];
  }
  function section(title, rows) {
    return rows.length ? el('section', {}, el('h2', { text: title }), el('ul', { class: 'rows' }, rows)) : null;
  }
  const byName = (a) => (a.answeredBy ? ' by ' + a.answeredBy : '') + (a.answeredAt ? ' on ' + shortDay(a.answeredAt) : '');

  function answeredRow(a) {
    const yes = a.state === 'approved';
    return el('li', { class: 'row' }, day(a.scheduledDate), el('div', {},
      textBlock(a.content),
      el('p', { class: 'row-status ' + (yes ? 'is-yes' : 'is-ask'), text: (yes ? 'Approved' : 'Changes asked for') + byName(a) }),
      a.note ? el('p', { class: 'row-status', text: a.note }) : null,
      a.final || preview ? null : el('button', { class: 'link', type: 'button', text: 'Change my answer', onclick: () => {
        reopenedId = a.id; asking = false; shownKey = '';
        renderHead(); renderDesk(true);
        $('desk').scrollIntoView({ block: 'center', behavior: still.matches ? 'auto' : 'smooth' });
        $('approveBtn')?.focus({ preventScroll: true });
      } })));
  }

  const STATS = [['impressions', 'impression'], ['views', 'view'], ['engagements', 'engagement'], ['likes', 'like'], ['comments', 'comment'], ['replies', 'reply', 'replies'], ['reposts', 'repost'], ['shares', 'share'], ['saves', 'save'], ['clicks', 'click']];
  function publishedRow(p) {
    const stats = STATS.filter(([k]) => typeof p.stats[k] === 'number').slice(0, 4)
      .map(([k, one, many]) => number(p.stats[k]) + ' ' + (p.stats[k] === 1 ? one : many || one + 's')).join(', ');
    return el('li', { class: 'row' }, day(p.at), el('div', {},
      textBlock(p.content),
      el('p', { class: 'row-status', text: 'Posted' + (platform(p.platform) ? ' on ' + platform(p.platform) : '') + (stats ? '. ' + stats + '.' : '') }),
      p.url && /^https?:\/\//i.test(p.url) ? el('a', { class: 'link', href: p.url, target: '_blank', rel: 'noopener noreferrer', text: 'See the post' }) : null));
  }

  function numbersTable(r) {
    return el('table', { class: 'numbers' },
      el('caption', { class: 'sr-only', text: 'Results for ' + period(r) }),
      el('tbody', {}, r.numbers.map((n) => {
        let change = '', up = false;
        if (n.previous != null) {
          const diff = n.value - n.previous;
          up = diff > 0;
          change = diff === 0 ? 'no change' : (diff > 0 ? '+' : '−') + number(Math.abs(diff));
        }
        return el('tr', {}, el('th', { scope: 'row', text: n.label }), el('td', { text: number(n.value) }), el('td', { class: up ? 'is-up' : '', text: change }));
      })));
  }
  const resultBody = (r) => [numbersTable(r), r.note ? el('p', { class: 'prose', text: r.note }) : null];

  function renderRecord() {
    const box = $('record');
    const key = JSON.stringify([view.answered, view.published, view.results, view.reports]);
    if (key === recordKey) return;
    recordKey = key;
    const asked = view.answered.filter((a) => a.state === 'changes');
    const planned = view.answered.filter((a) => a.state === 'approved')
      .sort((a, b) => (a.scheduledDate || '9999').localeCompare(b.scheduledDate || '9999'));
    const parts = [section('Being changed', asked.map(answeredRow)), section('Approved and planned', planned.map(answeredRow))];
    if (view.results.length) {
      const [latest, ...older] = view.results;
      parts.push(el('section', {}, el('h2', { text: 'Results' }), el('p', { class: 'period', text: period(latest) }), resultBody(latest),
        older.map((r) => el('details', {}, el('summary', { text: period(r) }), resultBody(r)))));
    }
    if (view.reports.length) {
      parts.push(el('section', {}, el('h2', { text: 'Reports' }),
        view.reports.map((r, i) => el('details', { open: i === 0 }, el('summary', { text: period(r) }), el('p', { class: 'prose', text: r.text })))));
    }
    parts.push(section('Posted', view.published.map(publishedRow)));
    box.replaceChildren(...parts.filter(Boolean));
  }

  // ---------- page ----------
  function renderHead() {
    const n = view.waiting.length;
    const agency = view.agency.name || 'Your agency';
    $('agencyName').textContent = view.agency.name || '';
    const logo = $('agencyLogo');
    logo.hidden = !view.agency.logo;
    if (view.agency.logo && logo.src !== view.agency.logo) logo.src = view.agency.logo;
    const empty = !n && !view.answered.length && !view.published.length && !view.results.length && !view.reports.length;
    $('headline').textContent = reopenedId ? 'Change your answer'
      : n ? (n === 1 ? 'One post is' : n + ' posts are') + ' waiting for your yes'
      : empty ? 'Nothing here yet' : 'You are all caught up';
    $('subline').textContent = reopenedId ? 'Pick again, and ' + agency + ' will get your new answer.'
      : n ? (n === 1 ? 'Read it' : 'Read each one') + ', then approve it or say what to change. ' + agency + ' gets your answer straight away.'
      : empty ? 'When ' + agency + ' has something for you to look at, it will appear on this page.'
      : 'Nothing needs your answer right now. Keep this link: new posts for ' + (view.client.name || 'you') + ' will appear here.';
    document.title = (n ? '(' + n + ') ' : '') + (view.client.name ? view.client.name + ' posts' : 'Your posts');
    document.querySelector('.layout').classList.toggle('is-calm', !current());
  }
  function show(payload, arriving) {
    view = payload;
    $('closed').hidden = true;
    $('page').hidden = false;
    if (preview) {
      $('previewBar').textContent = 'Preview: this is what ' + (view.client.name || 'your client') + ' sees. Only they can answer.';
      $('previewBar').hidden = false;
    }
    renderHead();
    renderDesk(arriving);
    renderRecord();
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
})();
