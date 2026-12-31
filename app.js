/**
 * Posterix - local-first workspace for posts and outreach.
 * Plain JavaScript, no dependencies. Data is stored in localStorage.
 */
(() => {
  'use strict';

  // --------------------------------------------------
  // Constants & storage
  // --------------------------------------------------
  const STORAGE_KEY = 'posterix_data';
  const SETTINGS_KEY = 'posterix_settings';
  const DATA_VERSION = 2;
  const SYNC_POLL_MS = 15000;

  function defaultSettings() {
    return {
      workspaceKey: '',
      syncUrl: '',
      syncEnabled: true,
      notificationsEnabled: false
    };
  }
  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return defaultSettings();
      return { ...defaultSettings(), ...JSON.parse(raw) };
    } catch (e) {
      return defaultSettings();
    }
  }

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }

  let settings = loadSettings();
  let data = defaultData();
  let selectedClientId = '';
  // Id of the client / lead whose form has unsaved typing. Background sync
  // will not overwrite those fields until the person saves or switches item.
  let clientEditorDirtyId = '';
  let leadEditorDirtyId = '';
  let clientEditorShownId = '';
  let leadEditorShownId = '';

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function defaultData() {
    return {
      version: DATA_VERSION,
      activeClientId: '',
      activeAccountId: '',
      clients: [],
      leads: [],
      drafts: [],
      accounts: [],
      outbox: [],
      templates: [],
      campaigns: [],
      campaignItems: [],
      leadLists: [],
      postStats: [],
      promptNotes: '',
      promptNotesUpdatedAt: '',
      deleted: {},
      syncRevision: 0,
      updatedAt: new Date().toISOString()
    };
  }
  function normalizeLead(l) {
    const str = (v) => (typeof v === 'string' ? v : '');
    return {
      id: typeof l.id === 'string' ? l.id : uid(),
      name: typeof l.name === 'string' ? l.name : 'Untitled lead',
      handle: str(l.handle),
      platform: str(l.platform),
      stage: ['new', 'warm', 'replied', 'won', 'lost'].includes(l.stage) ? l.stage : 'new',
      notes: str(l.notes),
      listId: str(l.listId),
      email: str(l.email),
      company: str(l.company),
      role: str(l.role),
      website: str(l.website),
      signal: str(l.signal),
      detail: str(l.detail),
      dmDraft: str(l.dmDraft),
      skippedAt: str(l.skippedAt),
      createdAt: typeof l.createdAt === 'string' ? l.createdAt : new Date().toISOString(),
      updatedAt: typeof l.updatedAt === 'string' ? l.updatedAt : new Date().toISOString()
    };
  }

  function normalizeData(raw) {
    const base = defaultData();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

    const data = { ...base, ...raw };
    if (typeof data.syncRevision !== 'number') data.syncRevision = 0;
    if (typeof data.updatedAt !== 'string') data.updatedAt = new Date().toISOString();

    // Migrate old single-voice shape into a client.
    if ((!Array.isArray(data.clients) || data.clients.length === 0) && typeof raw.voicePosts === 'string' && raw.voicePosts.trim()) {
      const migratedClient = {
        id: uid(),
        name: 'My Voice',
        voiceProfile: raw.voicePosts,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      data.clients = [migratedClient];
      data.activeClientId = migratedClient.id;
    }

    if (!Array.isArray(data.clients)) data.clients = [];
    if (!Array.isArray(data.leads)) data.leads = [];
    if (!Array.isArray(data.drafts)) data.drafts = [];
    if (!Array.isArray(data.accounts)) data.accounts = [];
    if (!Array.isArray(data.outbox)) data.outbox = [];
    if (!Array.isArray(data.templates)) data.templates = [];
    data.leadLists = (Array.isArray(data.leadLists) ? data.leadLists : []).filter((l) => l && typeof l === 'object').map(normalizeLeadList);
    data.campaigns = (Array.isArray(data.campaigns) ? data.campaigns : []).filter((c) => c && typeof c === 'object').map(normalizeCampaign);
    data.campaignItems = (Array.isArray(data.campaignItems) ? data.campaignItems : []).filter((it) => it && typeof it === 'object').map(normalizeCampaignItem);
    if (typeof data.promptNotes !== 'string') data.promptNotes = '';
    if (typeof data.promptNotesUpdatedAt !== 'string') data.promptNotesUpdatedAt = '';
    const deleted = {};
    if (data.deleted && typeof data.deleted === 'object' && !Array.isArray(data.deleted)) {
      Object.keys(data.deleted).forEach((id) => {
        if (typeof data.deleted[id] === 'string') deleted[id] = data.deleted[id];
      });
    }
    data.deleted = deleted;
    if (typeof data.activeClientId !== 'string') data.activeClientId = '';
    if (typeof data.activeAccountId !== 'string') data.activeAccountId = '';

    // Ensure client objects have required fields.
    data.clients = data.clients
      .filter((c) => c && typeof c === 'object')
      .map((c) => ({
        id: typeof c.id === 'string' ? c.id : uid(),
        name: typeof c.name === 'string' ? c.name : 'Untitled client',
        clientType: typeof c.clientType === 'string' ? c.clientType : '',
        platform: typeof c.platform === 'string' ? c.platform : '',
        goal: typeof c.goal === 'string' ? c.goal : '',
        tone: typeof c.tone === 'string' ? c.tone : '',
        voiceProfile: typeof c.voiceProfile === 'string' ? c.voiceProfile : '',
        createdAt: typeof c.createdAt === 'string' ? c.createdAt : new Date().toISOString(),
        updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : new Date().toISOString()
      }));

    // Ensure drafts have required fields.
    data.drafts = data.drafts
      .filter((d) => d && typeof d === 'object')
      .map((d) => ({
        id: typeof d.id === 'string' ? d.id : uid(),
        clientId: typeof d.clientId === 'string' ? d.clientId : '',
        content: typeof d.content === 'string' ? d.content : '',
        status: ['review', 'keep', 'edit', 'skip'].includes(d.status) ? d.status : 'review',
        scheduledDate: typeof d.scheduledDate === 'string' ? d.scheduledDate : '',
        // Real posts made from this draft (filled in by the server) and their stats.
        posts: Array.isArray(d.posts) ? d.posts.filter((p) => p && typeof p === 'object') : [],
        publishedAt: typeof d.publishedAt === 'string' ? d.publishedAt : '',
        xStats: d.xStats && typeof d.xStats === 'object' ? d.xStats : null,
        createdAt: typeof d.createdAt === 'string' ? d.createdAt : new Date().toISOString(),
        updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString()
      }));
    data.postStats = (Array.isArray(data.postStats) ? data.postStats : []).filter((r) => r && typeof r === 'object' && typeof r.id === 'string');

    // Ensure leads have required fields.
    data.leads = data.leads
      .filter((l) => l && typeof l === 'object')
      .map(normalizeLead);

    // Ensure accounts have required fields.
    data.accounts = data.accounts
      .filter((a) => a && typeof a === 'object')
      .map((a) => ({
        id: typeof a.id === 'string' ? a.id : uid(),
        platform: typeof a.platform === 'string' ? a.platform : 'X (Twitter)',
        handle: typeof a.handle === 'string' ? a.handle : '',
        status: a.status === 'connected' ? 'connected' : 'not_connected',
        createdAt: typeof a.createdAt === 'string' ? a.createdAt : new Date().toISOString(),
        updatedAt: typeof a.updatedAt === 'string' ? a.updatedAt : new Date().toISOString()
      }));

    // Ensure outbox items have required fields.
    data.outbox = data.outbox
      .filter((m) => m && typeof m === 'object')
      .map((m) => ({
        id: typeof m.id === 'string' ? m.id : uid(),
        accountId: typeof m.accountId === 'string' ? m.accountId : '',
        channel: typeof m.channel === 'string' ? m.channel : 'X DM',
        recipient: typeof m.recipient === 'string' ? m.recipient : '',
        message: typeof m.message === 'string' ? m.message : '',
        status: ['draft', 'approved', 'sending', 'sent', 'failed'].includes(m.status) ? m.status : 'draft',
        createdAt: typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
        updatedAt: typeof m.updatedAt === 'string' ? m.updatedAt : new Date().toISOString(),
        approvedAt: typeof m.approvedAt === 'string' ? m.approvedAt : '',
        sentAt: typeof m.sentAt === 'string' ? m.sentAt : '',
        sendRequestedAt: typeof m.sendRequestedAt === 'string' ? m.sendRequestedAt : '',
        sendError: typeof m.sendError === 'string' ? m.sendError : '',
        subject: typeof m.subject === 'string' ? m.subject : '',
        leadId: typeof m.leadId === 'string' ? m.leadId : '',
        followUpDays: [0, 2, 3, 5, 7, 14].includes(Number(m.followUpDays)) ? Number(m.followUpDays) : 0,
        followUpOf: typeof m.followUpOf === 'string' ? m.followUpOf : '',
        followUpStep: Number.isInteger(m.followUpStep) && m.followUpStep > 0 ? m.followUpStep : 0,
        followUpClosedAt: typeof m.followUpClosedAt === 'string' ? m.followUpClosedAt : '',
        repliedAt: typeof m.repliedAt === 'string' ? m.repliedAt : '',
        bouncedAt: typeof m.bouncedAt === 'string' ? m.bouncedAt : '',
        sentVia: typeof m.sentVia === 'string' ? m.sentVia : '',
        sentFrom: typeof m.sentFrom === 'string' ? m.sentFrom : '',
        gmailMessageId: typeof m.gmailMessageId === 'string' ? m.gmailMessageId : '',
        gmailThreadId: typeof m.gmailThreadId === 'string' ? m.gmailThreadId : '',
        rfcMessageId: typeof m.rfcMessageId === 'string' ? m.rfcMessageId : ''
      }));

    // Ensure saved message templates have required fields.
    data.templates = data.templates
      .filter((t) => t && typeof t === 'object')
      .map((t) => ({
        id: typeof t.id === 'string' ? t.id : uid(),
        name: typeof t.name === 'string' && t.name.trim() ? t.name : 'Untitled template',
        channel: typeof t.channel === 'string' ? t.channel : '',
        subject: typeof t.subject === 'string' ? t.subject : '',
        body: typeof t.body === 'string' ? t.body : '',
        createdAt: typeof t.createdAt === 'string' ? t.createdAt : new Date().toISOString(),
        updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : new Date().toISOString()
      }));

    if (data.activeAccountId && !data.accounts.some((a) => a.id === data.activeAccountId)) {
      data.activeAccountId = data.accounts[0] ? data.accounts[0].id : '';
    }
    if (!data.activeAccountId && data.accounts.length === 1) {
      data.activeAccountId = data.accounts[0].id;
    }

    // Ensure active client exists.
    if (data.activeClientId && !data.clients.some((c) => c.id === data.activeClientId)) {
      data.activeClientId = data.clients[0] ? data.clients[0].id : '';
    }
    if (!data.activeClientId && data.clients.length === 1) {
      data.activeClientId = data.clients[0].id;
    }

    data.version = DATA_VERSION;
    return data;
  }

  function loadData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        data = defaultData();
        saveData(true);
        return;
      }
      data = normalizeData(JSON.parse(raw));
    } catch (err) {
      console.warn('Posterix: could not load saved data, starting fresh.', err);
      data = defaultData();
      data.updatedAt = new Date().toISOString();
    }
  }

  // BEGIN POSTERIX MERGE (keep identical in posterix.html, app.js, _worker.js and server.js)
  // Merges two copies of a workspace item by item, so edits from different
  // people and devices are combined instead of one copy replacing the other.
  // The newest version of each item wins (by updatedAt). Deleted items are
  // remembered in `deleted` (id -> deletedAt) so they do not come back.
  var MERGE_COLLECTIONS = ['clients', 'leads', 'drafts', 'accounts', 'outbox', 'templates', 'campaigns', 'campaignItems', 'leadLists', 'postStats', 'reports', 'approvals', 'clientResults', 'clientMessages', 'goals', 'onboarding'];
  var TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

  function mergeTime(value) {
    var t = Date.parse(value || '');
    return Number.isNaN(t) ? 0 : t;
  }

  function mergeWorkspaces(local, remote) {
    var a = local && typeof local === 'object' && !Array.isArray(local) ? local : {};
    var b = remote && typeof remote === 'object' && !Array.isArray(remote) ? remote : {};
    var merged = Object.assign({}, b, a);

    var deleted = {};
    [a.deleted, b.deleted].forEach(function (map) {
      if (!map || typeof map !== 'object') return;
      Object.keys(map).forEach(function (id) {
        if (typeof map[id] !== 'string') return;
        if (!deleted[id] || mergeTime(map[id]) > mergeTime(deleted[id])) deleted[id] = map[id];
      });
    });
    var cutoff = Date.now() - TOMBSTONE_TTL_MS;
    Object.keys(deleted).forEach(function (id) {
      if (mergeTime(deleted[id]) < cutoff) delete deleted[id];
    });
    merged.deleted = deleted;

    MERGE_COLLECTIONS.forEach(function (name) {
      var byId = {};
      var order = [];
      [a[name], b[name]].forEach(function (list) {
        if (!Array.isArray(list)) return;
        list.forEach(function (item) {
          if (!item || typeof item !== 'object' || typeof item.id !== 'string') return;
          var existing = byId[item.id];
          if (!existing) {
            byId[item.id] = item;
            order.push(item.id);
          } else if (mergeTime(item.updatedAt) > mergeTime(existing.updatedAt)) {
            byId[item.id] = item;
          }
        });
      });
      var items = order.map(function (id) { return byId[id]; }).filter(function (item) {
        var gone = deleted[item.id];
        return !gone || mergeTime(item.updatedAt) > mergeTime(gone);
      });
      if (name === 'drafts' || name === 'outbox') {
        // Newest first, keeping the original order inside a batch.
        items = items.map(function (item, i) { return { item: item, i: i }; })
          .sort(function (x, y) { return (mergeTime(y.item.createdAt) - mergeTime(x.item.createdAt)) || (x.i - y.i); })
          .map(function (x) { return x.item; });
      } else {
        // Oldest first, so every device lists things in the same order.
        items = items.map(function (item, i) { return { item: item, i: i }; })
          .sort(function (x, y) { return (mergeTime(x.item.createdAt) - mergeTime(y.item.createdAt)) || (x.i - y.i); })
          .map(function (x) { return x.item; });
      }
      merged[name] = items;
    });

    if (mergeTime(b.promptNotesUpdatedAt) > mergeTime(a.promptNotesUpdatedAt)) {
      merged.promptNotes = b.promptNotes;
      merged.promptNotesUpdatedAt = b.promptNotesUpdatedAt;
    }
    merged.updatedAt = mergeTime(b.updatedAt) > mergeTime(a.updatedAt) ? b.updatedAt : a.updatedAt;
    merged.syncRevision = Math.max(Number(a.syncRevision) || 0, Number(b.syncRevision) || 0);
    return merged;
  }

  // Same content, ignoring the order of items, per-device fields and timestamps of the whole workspace.
  function workspaceSignature(ws) {
    var w = ws || {};
    var out = { deleted: w.deleted || {}, promptNotes: w.promptNotes || '' };
    MERGE_COLLECTIONS.forEach(function (name) {
      out[name] = (Array.isArray(w[name]) ? w[name] : []).map(function (item) {
        return item && item.id + '@' + item.updatedAt;
      }).sort();
    });
    out.deleted = Object.keys(out.deleted).sort().map(function (id) { return id + '@' + w.deleted[id]; });
    return JSON.stringify(out);
  }
  // END POSTERIX MERGE

  const PENDING_PUSH_KEY = 'posterix_pending_push';

  let saveTimer = null;
  let syncTimer = null;
  let syncInFlight = false;
  let syncQueued = false;
  let localChangeSeq = 0;
  let lastSyncAt = 0;
  let lastKnownApprovedIds = new Set();
  let backendAvailable = null; // null = not checked yet, true/false after /api/health
  let localDirty = loadPendingPush();

  function loadPendingPush() {
    try { return localStorage.getItem(PENDING_PUSH_KEY) === '1'; } catch (e) { return false; }
  }

  function setPendingPush(value) {
    localDirty = !!value;
    try {
      if (value) localStorage.setItem(PENDING_PUSH_KEY, '1');
      else localStorage.removeItem(PENDING_PUSH_KEY);
    } catch (e) { /* ignore */ }
  }

  function getSyncBase() {
    const custom = (settings.syncUrl || '').trim().replace(/\/+$/, '');
    if (custom) return custom;
    if (location.protocol === 'http:' || location.protocol === 'https:') return location.origin;
    return '';
  }

  function sanitizeWorkspaceKey(value) {
    return String(value == null ? '' : value)
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[.-]+|[.-]+$/g, '')
      .slice(0, 80);
  }

  function randomWorkspaceKey() {
    const bytes = new Uint8Array(8);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return 'posterix-' + Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function hasLocalContent() {
    return !!(data.clients.length || data.drafts.length || data.leads.length ||
      data.accounts.length || data.outbox.length || data.promptNotes);
  }

  function localItemCount() {
    return data.clients.length + data.drafts.length + data.leads.length + data.accounts.length + data.outbox.length;
  }

  async function detectBackend() {
    const base = getSyncBase();
    if (!base) { backendAvailable = false; return false; }
    try {
      const res = await fetch(base + '/api/health', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      const payload = await res.json().catch(() => null);
      backendAvailable = !!(res.ok && payload && payload.ok);
    } catch (err) {
      backendAvailable = false;
    }
    return backendAvailable;
  }

  function syncEnabled() {
    return !!(settings.syncEnabled && settings.workspaceKey && getSyncBase() && backendAvailable !== false);
  }

  function setSyncMeta(text, tone) {
    const el = document.getElementById('syncMeta');
    const pill = document.getElementById('syncStatusPill');
    const available = !!getSyncBase() && backendAvailable !== false;
    if (el) {
      el.textContent = text;
      el.className = 'meta' + (tone ? ' sync-' + tone : '');
    }
    if (pill) {
      pill.textContent = !settings.syncEnabled ? 'Sync off' : (available ? (tone === 'error' ? 'Sync issue' : 'Sync on') : 'Local only');
      pill.className = 'sync-pill' + (available && settings.syncEnabled && tone !== 'error' ? ' on' : '') + (tone === 'error' ? ' err' : '');
    }
  }

  function markLocalChange() {
    localChangeSeq += 1;
    data.syncRevision = (Number(data.syncRevision) || 0) + 1;
    data.updatedAt = new Date().toISOString();
    setPendingPush(true);
  }

  // Remember a deleted item so the deletion reaches every device.
  function recordDeletion(id) {
    if (!id) return;
    if (!data.deleted || typeof data.deleted !== 'object') data.deleted = {};
    data.deleted[id] = new Date().toISOString();
  }

  // Apply a merged workspace locally. Re-renders only when something changed.
  function applyMerged(merged) {
    const next = normalizeData(merged);
    if (workspaceSignature(next) === workspaceSignature(data)) return false;
    data = next;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }
    renderAll();
    checkApprovedNotifications();
    return true;
  }

  function workspaceUrl() {
    return getSyncBase() + '/api/data?key=' + encodeURIComponent(settings.workspaceKey);
  }

  // One sync round: fetch the shared copy, merge it with this device's copy,
  // and send the result back if the server is missing anything.
  let currentSync = null;

  function syncNow(silent) {
    if (!syncEnabled()) return Promise.resolve(false);
    if (syncInFlight) { syncQueued = true; return currentSync; }
    syncInFlight = true;
    currentSync = runSync(silent);
    return currentSync;
  }

  async function runSync(silent) {
    try {
      const res = await fetch(workspaceUrl(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (res.status === 401 && account.required) { showAuthGate('Your sign-in has ended. Please sign in again.', 'error'); throw new Error('signed out'); }
      if (res.status === 403) { setSyncMeta('You no longer have access to this workspace.', 'error'); throw new Error('no access'); }
      if (!res.ok) throw new Error('Sync server unavailable');
      const payload = await res.json();
      const remote = payload && payload.data ? normalizeData(payload.data) : null;
      if (remote) applyMerged(mergeWorkspaces(data, remote));

      if (!remote || localDirty || workspaceSignature(data) !== workspaceSignature(remote)) {
        const seqAtPush = localChangeSeq;
        const put = await fetch(workspaceUrl(), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ data: data })
        });
        if (!put.ok) throw new Error('push failed');
        const result = await put.json().catch(() => null);
        if (result && result.data) applyMerged(mergeWorkspaces(data, result.data));
        // Only clear the pending flag if nothing changed while the request was running.
        if (localChangeSeq === seqAtPush) setPendingPush(false);
      }

      lastSyncAt = Date.now();
      setSyncMeta('Synced ' + new Date(lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), 'ok');
      return true;
    } catch (err) {
      if (!silent) showToast('Could not sync right now. Data is still saved in this browser.', 'error');
      setSyncMeta('Sync unavailable (saved locally).', 'error');
      return false;
    } finally {
      syncInFlight = false;
      if (syncQueued) {
        syncQueued = false;
        window.setTimeout(function () { syncNow(true); }, 50);
      }
    }
  }

  function scheduleSyncPush() {
    if (!syncEnabled()) {
      setSyncMeta(backendAvailable === false
        ? 'Local only: no sync backend on this site.'
        : 'Local only (sync not set up).', '');
      return;
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { syncNow(true); }, 900);
  }

  async function startSyncLoop() {
    clearInterval(syncTimer);
    if (!settings.syncEnabled) {
      setSyncMeta('Sync is off. Data stays on this device.', '');
      return;
    }
    if (!getSyncBase()) {
      backendAvailable = false;
      setSyncMeta('Local only. Open Posterix from a hosted link or the local server to sync.', '');
      return;
    }
    if (backendAvailable === null) await detectBackend();
    if (!backendAvailable) {
      setSyncMeta('Local only: this site has no sync backend.', '');
      return;
    }
    if (!settings.workspaceKey) {
      settings.workspaceKey = randomWorkspaceKey();
      saveSettings();
      const keyEl = document.getElementById('syncWorkspaceInput');
      if (keyEl) keyEl.value = settings.workspaceKey;
    }
    await syncNow(true);
    syncTimer = setInterval(function () { syncNow(true); }, SYNC_POLL_MS);
  }

  function saveData(skipSync) {
    try {
      if (!skipSync) markLocalChange();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      showSaveStatus();
      if (!skipSync) scheduleSyncPush();
    } catch (err) {
      console.error('Posterix: could not save data.', err);
      showToast('Could not save to this browser. Your changes may be lost.', 'error');
    }
  }

  function showSaveStatus(message) {
    const el = document.getElementById('saveStatus');
    if (!el) return;
    el.textContent = message || 'Saved just now.';
    clearTimeout(showSaveStatus._t);
    showSaveStatus._t = setTimeout(() => {
      el.textContent = 'All data is saved in this browser.';
    }, 2000);
  }

  // --------------------------------------------------
  // Utilities
  // --------------------------------------------------
  function uid() {
    return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDisplayDate(isoDate) {
    if (!isoDate) return '';
    const parts = String(isoDate).split('-');
    if (parts.length !== 3) return isoDate;
    const [y, m, d] = parts.map(Number);
    const date = new Date(y, m - 1, d);
    if (Number.isNaN(date.getTime())) return isoDate;
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function relativeSavedLabel(isoDate) {
    if (!isoDate) return 'Not saved yet';
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return 'Saved';
    return 'Saved ' + d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  // --------------------------------------------------
  // Interface motion helpers
  // --------------------------------------------------
  const reduceMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function prefersReducedMotion() {
    return !!(reduceMotionQuery && reduceMotionQuery.matches);
  }

  let lastPointer = null;
  window.addEventListener('pointerdown', (event) => {
    lastPointer = { x: event.clientX, y: event.clientY };
  }, { passive: true, capture: true });

  function showToast(message, type) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.classList.remove('show');
    void toast.offsetWidth;
    toast.textContent = message;
    toast.className = 'toast show' + (type ? ' ' + type : '');
    if (lastPointer) {
      const rect = toast.getBoundingClientRect();
      const originX = Math.min(Math.max(lastPointer.x - rect.left, 10), Math.max(10, rect.width - 10));
      const originY = Math.min(Math.max(lastPointer.y - rect.top, 10), Math.max(10, rect.height - 10));
      toast.style.transformOrigin = originX + 'px ' + originY + 'px';
    }
    window.clearTimeout(showToast._t);
    showToast._t = window.setTimeout(() => {
      toast.classList.remove('show');
    }, 2600);
  }

  function animateCount(el, value) {
    if (!el) return;
    const target = Math.max(0, Math.round(Number(value) || 0));
    const hasPrevious = el.dataset.value !== undefined && el.dataset.value !== '';
    const previous = hasPrevious ? Number(el.dataset.value) || 0 : 0;
    el.dataset.value = String(target);
    el.dataset.roll = '1';
    if (previous !== target) {
      el.classList.remove('count-bump');
      void el.offsetWidth;
      el.classList.add('count-bump');
    }
    if (prefersReducedMotion() || previous === target) {
      el.textContent = String(target) + (el.dataset.suffix || '');
      return;
    }
    window.cancelAnimationFrame(el._countRaf);
    const start = window.performance && performance.now ? performance.now() : Date.now();
    const duration = Math.min(900, 420 + Math.abs(target - previous) * 55);
    function frame(now) {
      const elapsed = (now || Date.now()) - start;
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = String(Math.round(previous + (target - previous) * eased)) + (el.dataset.suffix || '');
      if (progress < 1) {
        el._countRaf = window.requestAnimationFrame(frame);
      } else {
        el.textContent = String(target) + (el.dataset.suffix || '');
      }
    }
    el._countRaf = window.requestAnimationFrame(frame);
  }

  function staggerChildren(container, step) {
    if (!container || prefersReducedMotion()) return;
    const items = Array.from(container.children).filter((el) => el.nodeType === 1);
    if (!items.length) return;
    if (container.dataset.staggerCount === String(items.length) && container.dataset.staggerSeen === '1') return;
    container.dataset.staggerSeen = '1';
    container.dataset.staggerCount = String(items.length);
    items.forEach((el) => el.classList.remove('stagger-in'));
    void container.offsetWidth;
    items.forEach((el, index) => {
      el.style.setProperty('--stagger', Math.min(index, 8) * (step || 45) + 'ms');
      el.classList.add('stagger-in');
    });
  }

  function positionDockIndicator(animate) {
    const dock = document.getElementById('mainDock');
    const indicator = document.getElementById('dockIndicator');
    if (!dock || !indicator) return;
    const active = dock.querySelector('.tab.active');
    if (!active) return;
    if (!animate) dock.classList.add('is-resizing');
    indicator.style.setProperty('--indicator-x', active.offsetLeft + 'px');
    indicator.style.setProperty('--indicator-w', active.offsetWidth + 'px');
    indicator.style.setProperty('--indicator-y', active.offsetTop + 'px');
    indicator.style.setProperty('--indicator-h', active.offsetHeight + 'px');
    dock.classList.add('is-ready');
    if (!animate) {
      void indicator.offsetWidth;
      window.requestAnimationFrame(() => dock.classList.remove('is-resizing'));
    }
  }

  function keepDockTabVisible(tab) {
    const dock = tab ? tab.closest('.dock') : null;
    if (!dock || dock.scrollWidth <= dock.clientWidth + 2) return;
    const target = tab.offsetLeft - (dock.clientWidth - tab.offsetWidth) / 2;
    dock.scrollTo({
      left: Math.max(0, target),
      behavior: prefersReducedMotion() ? 'auto' : 'smooth'
    });
  }

  function pulseOutboxCard(id) {
    if (!id) return;
    const card = document.querySelector('[data-outbox-id="' + String(id).replace(/"/g, '\\"') + '"]');
    if (!card) return;
    card.classList.remove('is-celebrated');
    void card.offsetWidth;
    card.classList.add('is-celebrated');
    window.setTimeout(() => card.classList.remove('is-celebrated'), 1500);
  }

  function getActiveClient() {
    return data.clients.find((c) => c.id === data.activeClientId) || null;
  }

  function getSelectedClient() {
    return data.clients.find((c) => c.id === selectedClientId) || null;
  }

  function ensureSelection() {
    if (selectedClientId && data.clients.some((c) => c.id === selectedClientId)) return;
    selectedClientId = data.activeClientId || (data.clients[0] ? data.clients[0].id : '');
  }

  function countWords(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }

  // --------------------------------------------------
  // Tabs
  // --------------------------------------------------
  function initTabs() {
    const tabs = Array.from(document.querySelectorAll('.tab[data-tab]'));
    const panels = Array.from(document.querySelectorAll('.panel[data-panel]'));
    const dock = document.getElementById('mainDock');
    if (!tabs.length) return;

    let currentTab = '';

    function activateTab(name, options) {
      const opts = options || {};
      const nextTab = tabs.find((tab) => tab.dataset.tab === name);
      if (!nextTab) return;
      if (name === 'accounts' && accountMode()) renderMembers();
      const previousIndex = tabs.findIndex((tab) => tab.dataset.tab === currentTab);
      const nextIndex = tabs.findIndex((tab) => tab.dataset.tab === name);
      const direction = previousIndex === -1 || previousIndex === nextIndex
        ? 0
        : (nextIndex > previousIndex ? 1 : -1);

      tabs.forEach((tab) => {
        const isActive = tab === nextTab;
        tab.classList.toggle('active', isActive);
        tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
        tab.setAttribute('tabindex', isActive ? '0' : '-1');
      });

      panels.forEach((panel) => {
        const isActive = panel.dataset.panel === name;
        panel.classList.toggle('active', isActive);
        panel.hidden = !isActive;
        if (!isActive) return;

        panel.classList.remove('reveal');
        panel.style.setProperty('--reveal-x', direction === 0 ? '0px' : direction > 0 ? '18px' : '-18px');
        const revealSelector = '.panel-header, .greet, .kpi-row > .kpi, .console-grid > .card, .hero-banner, .today-grid, .drafts-layout > .card, .clients-layout > .card, .outreach-layout > .card, .accounts-layout > .card, :scope > .card, .placeholder-card';
        const revealables = Array.from(new Set(panel.querySelectorAll(revealSelector)));
        revealables.forEach((el, index) => {
          el.style.setProperty('--stagger', Math.min(index, 8) * 45 + 'ms');
        });
        void panel.offsetWidth;
        panel.classList.add('reveal');
      });

      currentTab = name;
      if (dock) {
        dock.dataset.activeTab = name;
        positionDockIndicator(!opts.initial);
        keepDockTabVisible(nextTab);
      }
      if (opts.scroll !== false) {
        window.scrollTo({ top: 0, behavior: opts.initial || prefersReducedMotion() ? 'auto' : 'smooth' });
      }
      try { localStorage.setItem('posterix_active_tab', name); } catch (_) { /* ignore */ }
    }

    tabs.forEach((tab) => tab.addEventListener('click', () => activateTab(tab.dataset.tab)));

    if (dock) {
      dock.addEventListener('keydown', (event) => {
        const key = event.key;
        if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
        event.preventDefault();
        const index = tabs.findIndex((tab) => tab.classList.contains('active'));
        let nextIndex = index;
        if (key === 'ArrowRight' || key === 'ArrowDown') nextIndex = (index + 1) % tabs.length;
        else if (key === 'ArrowLeft' || key === 'ArrowUp') nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (key === 'Home') nextIndex = 0;
        else nextIndex = tabs.length - 1;
        tabs[nextIndex].focus();
        activateTab(tabs[nextIndex].dataset.tab);
      });
    }

    let initial = 'today';
    try {
      const saved = localStorage.getItem('posterix_active_tab');
      if (saved && tabs.some((tab) => tab.dataset.tab === saved)) initial = saved;
    } catch (_) { /* ignore */ }
    activateTab(initial, { initial: true });

    // Expose for internal use (e.g. "create client" can jump to clients tab)
    initTabs.activate = activateTab;
  }

  // --------------------------------------------------
  // Clients
  // --------------------------------------------------
  function renderClientSelects() {
    const select = document.getElementById('globalClientSelect');
    if (!select) return;
    const clients = data.clients.slice().sort((a, b) => a.name.localeCompare(b.name));

    select.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = clients.length ? 'No client selected' : 'No clients yet';
    select.appendChild(placeholder);

    clients.forEach((client) => {
      const opt = document.createElement('option');
      opt.value = client.id;
      opt.textContent = client.name + (client.id === data.activeClientId ? ' (active)' : '');
      select.appendChild(opt);
    });

    select.value = data.activeClientId && clients.some((c) => c.id === data.activeClientId) ? data.activeClientId : '';
  }

  function renderClientsList() {
    const container = document.getElementById('clientsList');
    if (!container) return;

    ensureSelection();
    const clients = data.clients.slice().sort((a, b) => a.name.localeCompare(b.name));

    if (clients.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">No clients yet</p>
          <p>Create a client to save their voice and use it when building drafts.</p>
        </div>`;
      return;
    }

    container.innerHTML = clients.map((client) => {
      const isSelected = client.id === selectedClientId;
      const isActive = client.id === data.activeClientId;
      const voiceLen = String(client.voiceProfile || '').trim().length;
      const metaParts = [];
      if (client.clientType) metaParts.push(client.clientType);
      if (client.platform) metaParts.push(client.platform);
      const meta = metaParts.length ? metaParts.join(' · ') : (voiceLen ? `${countWords(client.voiceProfile)} words in voice profile` : 'No voice profile yet');
      return `
        <button type="button" class="client-card ${isSelected ? 'selected' : ''}" data-client-id="${escapeHtml(client.id)}">
          <div class="client-card-main">
            <span class="client-card-name">${escapeHtml(client.name || 'Untitled client')}</span>
            <span class="client-card-meta">${escapeHtml(meta)}</span>
          </div>
          <div class="client-card-badges">
            ${isActive ? '<span class="active-badge">Active</span>' : ''}
          </div>
        </button>`;
    }).join('');

    container.querySelectorAll('[data-client-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedClientId = btn.getAttribute('data-client-id') || '';
        clientEditorDirtyId = '';
        renderClients();
      });
    });

    staggerChildren(container, 40);
  }

  function renderClientEditor() {
    const empty = document.getElementById('clientEditorEmpty');
    const editor = document.getElementById('clientEditor');
    const title = document.getElementById('clientDetailTitle');
    const sub = document.getElementById('clientDetailSub');
    const actions = document.getElementById('clientDetailActions');
    const nameInput = document.getElementById('clientNameInput');
    const typeInput = document.getElementById('clientTypeInput');
    const platformInput = document.getElementById('clientPlatformInput');
    const goalInput = document.getElementById('clientGoalInput');
    const toneInput = document.getElementById('clientToneInput');
    const voiceInput = document.getElementById('clientVoiceInput');
    const saveMeta = document.getElementById('clientSaveMeta');
    const setActiveBtn = document.getElementById('setActiveClientBtn');

    const client = getSelectedClient();

    if (!client) {
      if (empty) empty.style.display = 'block';
      if (editor) editor.style.display = 'none';
      if (actions) actions.style.display = 'none';
      if (title) title.textContent = 'Client profile';
      if (sub) sub.textContent = 'Pick a client from the list, or create a new one.';
      return;
    }

    if (empty) empty.style.display = 'none';
    if (editor) editor.style.display = 'block';
    if (actions) actions.style.display = 'flex';
    if (title) title.textContent = client.name || 'Untitled client';
    if (sub) sub.textContent = client.id === data.activeClientId
      ? 'This is the active client. Drafts will use this profile and voice.'
      : 'Save this profile, then set it as active to use it in Drafts.';
    if (clientEditorShownId !== client.id) clientEditorDirtyId = '';
    clientEditorShownId = client.id;
    if (clientEditorDirtyId === client.id) return;
    if (nameInput) nameInput.value = client.name || '';
    if (typeInput) typeInput.value = client.clientType || '';
    if (platformInput) platformInput.value = client.platform || '';
    if (goalInput) goalInput.value = client.goal || '';
    if (toneInput) toneInput.value = client.tone || '';
    if (voiceInput) voiceInput.value = client.voiceProfile || '';
    if (saveMeta) saveMeta.textContent = relativeSavedLabel(client.updatedAt);
    if (setActiveBtn) {
      setActiveBtn.textContent = client.id === data.activeClientId ? 'Active client' : 'Set as active';
      setActiveBtn.disabled = client.id === data.activeClientId;
    }
  }

  function renderClients() {
    ensureSelection();
    renderClientSelects();
    renderClientsList();
    renderClientEditor();
    renderDraftsHeader();
  }

  function addClient() {
    const now = new Date().toISOString();
    const n = data.clients.filter((c) => /^New client\b/i.test(c.name || "")).length + 1;
    const client = {
      id: uid(),
      name: n === 1 ? "New client" : `New client ${n}`,
      clientType: "",
      platform: "",
      goal: "",
      tone: "",
      voiceProfile: "",
      createdAt: now,
      updatedAt: now
    };
    data.clients.push(client);
    selectedClientId = client.id;
    if (!data.activeClientId) data.activeClientId = client.id;
    saveData();
    renderClients();
    renderToday();
    showToast("Client created. Pick a few options and save.", "success");
    const nameInput = document.getElementById("clientNameInput");
    if (nameInput) { nameInput.focus(); nameInput.select(); }
  }

  function saveSelectedClient() {
    const client = getSelectedClient();
    if (!client) {
      showToast('Choose a client first.', 'error');
      return;
    }
    const nameInput = document.getElementById('clientNameInput');
    const typeInput = document.getElementById('clientTypeInput');
    const platformInput = document.getElementById('clientPlatformInput');
    const goalInput = document.getElementById('clientGoalInput');
    const toneInput = document.getElementById('clientToneInput');
    const voiceInput = document.getElementById('clientVoiceInput');

    const name = (nameInput ? nameInput.value : '').trim();
    const clientType = typeInput ? typeInput.value : '';
    const platform = platformInput ? platformInput.value : '';
    const goal = goalInput ? goalInput.value : '';
    const tone = toneInput ? toneInput.value : '';
    const voiceProfile = (voiceInput ? voiceInput.value : '').trim();

    if (!name) {
      showToast('Client name is required.', 'error');
      if (nameInput) nameInput.focus();
      return;
    }

    client.name = name;
    client.clientType = clientType;
    client.platform = platform;
    client.goal = goal;
    client.tone = tone;
    client.voiceProfile = voiceProfile;
    client.updatedAt = new Date().toISOString();
    clientEditorDirtyId = '';
    saveData();
    renderClients();
    renderToday();
    showToast('Client saved.', 'success');
  }

  function deleteSelectedClient() {
    const client = getSelectedClient();
    if (!client) return;

    const confirmed = window.confirm(`Delete "${client.name}"? This removes the client and their voice profile. Drafts you already created will stay.`);
    if (!confirmed) return;

    data.clients = data.clients.filter((c) => c.id !== client.id);
    recordDeletion(client.id);
    clientEditorDirtyId = '';
    if (data.activeClientId === client.id) {
      data.activeClientId = data.clients[0] ? data.clients[0].id : '';
    }
    if (selectedClientId === client.id) {
      selectedClientId = data.activeClientId || (data.clients[0] ? data.clients[0].id : '');
    }
    saveData();
    renderClients();
    renderToday();
    showToast('Client deleted.', 'success');
  }

  function setSelectedClientAsActive() {
    const client = getSelectedClient();
    if (!client) return;
    data.activeClientId = client.id;
    saveData();
    renderClients();
    renderToday();
    showToast(`"${client.name}" is now the active client.`, 'success');
  }

  function initClients() {
    const addBtn = document.getElementById('addClientBtn');
    const emptyAddBtn = document.getElementById('emptyAddClientBtn');
    const saveBtn = document.getElementById('saveClientBtn');
    const deleteBtn = document.getElementById('deleteClientBtn');
    const setActiveBtn = document.getElementById('setActiveClientBtn');
    const globalSelect = document.getElementById('globalClientSelect');

    if (addBtn) addBtn.addEventListener('click', addClient);
    if (emptyAddBtn) emptyAddBtn.addEventListener('click', addClient);
    if (saveBtn) saveBtn.addEventListener('click', saveSelectedClient);
    if (deleteBtn) deleteBtn.addEventListener('click', deleteSelectedClient);
    if (setActiveBtn) setActiveBtn.addEventListener('click', setSelectedClientAsActive);
    ['clientNameInput', 'clientTypeInput', 'clientPlatformInput', 'clientGoalInput', 'clientToneInput', 'clientVoiceInput'].forEach((fieldId) => {
      const field = document.getElementById(fieldId);
      if (!field) return;
      const markDirty = () => { if (selectedClientId) clientEditorDirtyId = selectedClientId; };
      field.addEventListener('input', markDirty);
      field.addEventListener('change', markDirty);
    });

    if (globalSelect) {
      globalSelect.addEventListener('change', (e) => {
        data.activeClientId = e.target.value || '';
        selectedClientId = data.activeClientId || selectedClientId;
        saveData();
        renderClients();
        renderDraftsHeader();
        renderToday();
        const active = getActiveClient();
        if (active) {
          showToast(`Active client: ${active.name}`, 'success');
        } else {
          showToast('No active client selected.', 'success');
        }
      });
    }
  }

  // --------------------------------------------------
  // Outreach
  // --------------------------------------------------
  const LEAD_STAGES = [
    { id: 'new', label: 'New' },
    { id: 'warm', label: 'Warm' },
    { id: 'replied', label: 'Replied' },
    { id: 'won', label: 'Won' },
    { id: 'lost', label: 'Lost' }
  ];

  let selectedLeadId = '';
  let leadStageFilter = 'all';

  function leadInitials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    const first = parts[0].charAt(0);
    const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
    return (first + last).toUpperCase();
  }

  function leadStageMeta(stage) {
    return LEAD_STAGES.find((item) => item.id === stage) || LEAD_STAGES[0];
  }

  function filteredLeads() {
    const list = data.leads.slice().sort((a, b) => {
      const at = Date.parse(a.updatedAt || '') || 0;
      const bt = Date.parse(b.updatedAt || '') || 0;
      return bt - at;
    });
    if (leadStageFilter === 'all') return list;
    return list.filter((lead) => lead.stage === leadStageFilter);
  }

  function ensureLeadSelection() {
    const visible = filteredLeads();
    if (selectedLeadId && visible.some((lead) => lead.id === selectedLeadId)) return;
    selectedLeadId = visible[0] ? visible[0].id : '';
  }

  function renderOutreachFilters() {
    const container = document.getElementById('outreachFilters');
    if (!container) return;
    const hadFocus = container.contains(document.activeElement);
    const options = [{ id: 'all', label: 'All' }].concat(LEAD_STAGES);
    container.innerHTML = options.map((option) => {
      const count = option.id === 'all'
        ? data.leads.length
        : data.leads.filter((lead) => lead.stage === option.id).length;
      const active = leadStageFilter === option.id;
      return `<button class="lead-filter ${active ? 'active' : ''}" type="button" data-lead-filter="${option.id}" aria-pressed="${active}">${option.label}<span>${count}</span></button>`;
    }).join('');
    container.querySelectorAll('[data-lead-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        leadStageFilter = btn.getAttribute('data-lead-filter') || 'all';
        ensureLeadSelection();
        renderOutreach();
      });
    });
    if (hadFocus) {
      const activeFilter = container.querySelector('.lead-filter.active');
      if (activeFilter) activeFilter.focus({ preventScroll: true });
    }
  }

  function renderLeadsList() {
    const container = document.getElementById('leadsList');
    if (!container) return;
    ensureLeadSelection();
    const leads = filteredLeads();

    if (!leads.length) {
      const noLeads = data.leads.length === 0;
      container.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">${noLeads ? 'No leads yet' : 'No leads in this stage'}</p>
          <p>${noLeads ? 'Add the first person you want to keep in touch with. Their details stay private in this workspace.' : 'Try another filter, or add a new lead to this stage.'}</p>
          <button class="btn btn-primary btn-sm mt-16" type="button" data-add-lead>${noLeads ? 'Add your first lead' : 'Add a lead'}</button>
        </div>`;
      container.querySelectorAll('[data-add-lead]').forEach((btn) => btn.addEventListener('click', addLead));
      return;
    }

    container.innerHTML = leads.map((lead) => {
      const stage = leadStageMeta(lead.stage);
      const meta = [lead.handle, lead.platform].filter(Boolean).join(' · ');
      const stamp = lead.updatedAt
        ? new Date(lead.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        : '';
      return `
        <button type="button" class="lead-card ${lead.id === selectedLeadId ? 'selected' : ''}" data-lead-id="${escapeHtml(lead.id)}">
          <span class="lead-avatar" aria-hidden="true">${escapeHtml(leadInitials(lead.name))}</span>
          <span class="lead-card-main">
            <span class="lead-card-top">
              <span class="lead-card-name">${escapeHtml(lead.name || 'Untitled lead')}</span>
              <span class="lead-stage lead-stage-${stage.id}">${stage.label}</span>
            </span>
            <span class="lead-card-meta">${meta ? escapeHtml(meta) : 'No contact details yet'}</span>
            ${lead.notes ? `<span class="lead-card-notes">${escapeHtml(lead.notes)}</span>` : ''}
          </span>
          ${stamp ? `<span class="lead-card-time">${escapeHtml(stamp)}</span>` : ''}
        </button>`;
    }).join('');

    container.querySelectorAll('[data-lead-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedLeadId = btn.getAttribute('data-lead-id') || '';
        leadEditorDirtyId = '';
        container.querySelectorAll('[data-lead-id]').forEach((card) => {
          card.classList.toggle('selected', card === btn);
        });
        renderLeadEditor();
        revealLeadEditor();
      });
    });

    staggerChildren(container, 36);
  }

  function revealLeadEditor() {
    if (!window.matchMedia || !window.matchMedia('(max-width: 1100px)').matches) return;
    const card = document.querySelector('.lead-detail-card');
    if (!card) return;
    card.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start'
    });
  }

  function renderLeadEditor() {
    const empty = document.getElementById('leadEditorEmpty');
    const editor = document.getElementById('leadEditor');
    const title = document.getElementById('leadDetailTitle');
    const sub = document.getElementById('leadDetailSub');
    const actions = document.getElementById('leadDetailActions');
    const nameInput = document.getElementById('leadNameInput');
    const handleInput = document.getElementById('leadHandleInput');
    const platformInput = document.getElementById('leadPlatformInput');
    const stageInput = document.getElementById('leadStageInput');
    const notesInput = document.getElementById('leadNotesInput');
    const saveMeta = document.getElementById('leadSaveMeta');
    const lead = data.leads.find((item) => item.id === selectedLeadId);

    if (!lead) {
      if (empty) empty.style.display = 'block';
      if (editor) editor.style.display = 'none';
      if (actions) actions.style.display = 'none';
      if (title) title.textContent = 'Lead profile';
      if (sub) sub.textContent = 'Pick a lead to see their details and next step.';
      return;
    }

    if (empty) empty.style.display = 'none';
    if (editor) editor.style.display = 'block';
    if (actions) actions.style.display = 'flex';
    if (title) title.textContent = lead.name || 'Untitled lead';
    if (sub) {
      const parts = [lead.handle, lead.platform].filter(Boolean);
      sub.textContent = parts.length ? parts.join(' · ') : 'Add a handle or platform so follow-ups have a destination.';
    }
    if (leadEditorShownId !== lead.id) {
      leadEditorDirtyId = '';
      const replyIn = document.getElementById('leadReplyInput');
      const replyOut = document.getElementById('leadReplyOutput');
      const replyUse = document.getElementById('leadReplyUseBtn');
      if (replyIn) replyIn.value = '';
      if (replyOut) { replyOut.value = ''; replyOut.parentElement.style.display = 'none'; }
      if (replyUse) replyUse.style.display = 'none';
    }
    leadEditorShownId = lead.id;
    if (leadEditorDirtyId === lead.id) return;
    if (nameInput) nameInput.value = lead.name || '';
    if (handleInput) handleInput.value = lead.handle || '';
    if (platformInput) platformInput.value = lead.platform || '';
    if (stageInput) stageInput.value = leadStageMeta(lead.stage).id;
    if (notesInput) notesInput.value = lead.notes || '';
    renderListSelect();
    [['leadListInput', 'listId'], ['leadEmailInput', 'email'], ['leadCompanyInput', 'company'], ['leadRoleInput', 'role'], ['leadWebsiteInput', 'website'], ['leadSignalInput', 'signal'], ['leadDetailInput', 'detail']].forEach(([id, key]) => {
      const el = document.getElementById(id);
      if (el) el.value = lead[key] || '';
    });
    if (saveMeta) saveMeta.textContent = relativeSavedLabel(lead.updatedAt);
  }

  function renderOutreach() {
    renderLeadLists();
    renderOutreachFilters();
    renderLeadsList();
    renderLeadEditor();
  }

  function addLead() {
    const now = new Date().toISOString();
    const count = data.leads.filter((lead) => /^New lead\b/i.test(lead.name || '')).length + 1;
    const lead = {
      id: uid(),
      name: count === 1 ? 'New lead' : `New lead ${count}`,
      handle: '',
      platform: '',
      stage: 'new',
      notes: '',
      listId: selectedListId || '',
      createdAt: now,
      updatedAt: now
    };
    data.leads.push(lead);
    selectedLeadId = lead.id;
    leadStageFilter = 'all';
    saveData();
    renderOutreach();
    renderToday();
    showToast('Lead created. Add a name and the next step.', 'success');
    const nameInput = document.getElementById('leadNameInput');
    if (nameInput) { nameInput.focus(); nameInput.select(); }
  }

  function saveSelectedLead() {
    const lead = data.leads.find((item) => item.id === selectedLeadId);
    if (!lead) {
      showToast('Choose a lead first.', 'error');
      return;
    }
    const name = (document.getElementById('leadNameInput')?.value || '').trim();
    const handle = (document.getElementById('leadHandleInput')?.value || '').trim();
    const platform = document.getElementById('leadPlatformInput')?.value || '';
    const stage = document.getElementById('leadStageInput')?.value || 'new';
    const notes = (document.getElementById('leadNotesInput')?.value || '').trim();

    if (!name) {
      showToast('Lead name is required.', 'error');
      const nameInput = document.getElementById('leadNameInput');
      if (nameInput) nameInput.focus();
      return;
    }

    lead.name = name;
    lead.handle = handle;
    lead.platform = platform;
    lead.stage = LEAD_STAGES.some((item) => item.id === stage) ? stage : 'new';
    lead.notes = notes;
    [['leadListInput', 'listId'], ['leadEmailInput', 'email'], ['leadCompanyInput', 'company'], ['leadRoleInput', 'role'], ['leadWebsiteInput', 'website'], ['leadSignalInput', 'signal'], ['leadDetailInput', 'detail']].forEach(([id, key]) => {
      const el = document.getElementById(id);
      if (el) lead[key] = String(el.value || '').trim();
    });
    lead.updatedAt = new Date().toISOString();
    leadEditorDirtyId = '';
    saveData();
    renderOutreach();
    renderToday();
    showToast('Lead saved.', 'success');
  }

  function deleteSelectedLead() {
    const lead = data.leads.find((item) => item.id === selectedLeadId);
    if (!lead) return;
    const confirmed = window.confirm(`Delete "${lead.name || 'this lead'}"? This removes their notes from this workspace.`);
    if (!confirmed) return;
    data.leads = data.leads.filter((item) => item.id !== lead.id);
    recordDeletion(lead.id);
    leadEditorDirtyId = '';
    selectedLeadId = '';
    ensureLeadSelection();
    saveData();
    renderOutreach();
    renderToday();
    showToast('Lead deleted.', 'success');
  }

  function messageSelectedLead() {
    const lead = data.leads.find((item) => item.id === selectedLeadId);
    if (!lead) {
      showToast('Choose a lead first.', 'error');
      return;
    }
    if (initTabs.activate) initTabs.activate('outbox', { scroll: false });
    openOutboxComposer(null, { leadId: lead.id });
    const recipientEl = document.getElementById('outboxRecipientInput');
    const channelEl = document.getElementById('outboxChannelSelect');
    const platform = String(lead.platform || '').toLowerCase();
    if (recipientEl) recipientEl.value = lead.handle || lead.name || '';
    if (channelEl) {
      if (platform.includes('linkedin')) channelEl.value = 'LinkedIn DM';
      else if (platform.includes('email') || extractEmail(lead.handle)) channelEl.value = 'Email';
      else if (platform.includes('instagram')) channelEl.value = 'Instagram DM';
      else if (platform.includes('tiktok')) channelEl.value = 'TikTok DM';
      else if (!platform || platform.includes('x') || platform.includes('twitter')) channelEl.value = 'X DM';
      else channelEl.value = 'Other';
    }
    updateComposerChannelFields();
    showToast('Lead loaded into a new message. Pick a template or write it, then review before approving.', 'success');
    const messageEl = document.getElementById('outboxMessageInput');
    if (messageEl) messageEl.focus({ preventScroll: true });
  }

  function initOutreach() {
    const addBtn = document.getElementById('addLeadBtn');
    const emptyAddBtn = document.getElementById('emptyAddLeadBtn');
    const saveBtn = document.getElementById('saveLeadBtn');
    const deleteBtn = document.getElementById('deleteLeadBtn');
    const messageBtn = document.getElementById('leadMessageBtn');

    if (addBtn) addBtn.addEventListener('click', addLead);
    if (emptyAddBtn) emptyAddBtn.addEventListener('click', addLead);
    if (saveBtn) saveBtn.addEventListener('click', saveSelectedLead);
    if (deleteBtn) deleteBtn.addEventListener('click', deleteSelectedLead);
    if (messageBtn) messageBtn.addEventListener('click', messageSelectedLead);
    ['leadNameInput', 'leadHandleInput', 'leadPlatformInput', 'leadStageInput', 'leadNotesInput', 'leadListInput', 'leadEmailInput', 'leadCompanyInput', 'leadRoleInput', 'leadWebsiteInput', 'leadSignalInput', 'leadDetailInput'].forEach((fieldId) => {
      const field = document.getElementById(fieldId);
      if (!field) return;
      const markDirty = () => { if (selectedLeadId) leadEditorDirtyId = selectedLeadId; };
      field.addEventListener('input', markDirty);
      field.addEventListener('change', markDirty);
    });
  }

  // --------------------------------------------------
  // Campaigns (clipping, UGC, paid ads)
  // --------------------------------------------------
  // BEGIN POSTERIX CAMPAIGN MATH (pure functions, checked by tests/campaigns.test.mjs)
  var CAMPAIGN_TYPES = [
    { id: 'clipping', label: 'Clipping', itemLabel: 'clip', personLabel: 'Account' },
    { id: 'ugc', label: 'UGC', itemLabel: 'deliverable', personLabel: 'Creator' },
    { id: 'ads', label: 'Paid ads', itemLabel: 'ad', personLabel: 'Ad set' }
  ];
  var CAMPAIGN_STATUSES = [
    { id: 'planning', label: 'Planning' },
    { id: 'live', label: 'Live' },
    { id: 'paused', label: 'Paused' },
    { id: 'done', label: 'Done' }
  ];
  var CAMPAIGN_ITEM_STATUSES = {
    clipping: [
      { id: 'draft', label: 'Draft' },
      { id: 'submitted', label: 'Submitted' },
      { id: 'approved', label: 'Approved' },
      { id: 'rejected', label: 'Rejected' },
      { id: 'paid', label: 'Paid' }
    ],
    ugc: [
      { id: 'briefed', label: 'Briefed' },
      { id: 'in_review', label: 'In review' },
      { id: 'changes', label: 'Changes asked' },
      { id: 'approved', label: 'Approved' },
      { id: 'posted', label: 'Posted' },
      { id: 'paid', label: 'Paid' }
    ],
    ads: [
      { id: 'planned', label: 'Planned' },
      { id: 'live', label: 'Live' },
      { id: 'paused', label: 'Paused' },
      { id: 'ended', label: 'Ended' }
    ]
  };

  function campaignNumber(value) {
    var n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  // Money one item has earned (clipping: per 1,000 views up to the per-clip
  // cap; UGC: its own fee, or the campaign's flat rate).
  function campaignItemValue(campaign, item) {
    var c = campaign || {};
    var it = item || {};
    if (c.type === 'clipping') {
      var earned = campaignNumber(it.views) / 1000 * campaignNumber(c.rate);
      var cap = campaignNumber(c.capPerItem);
      if (cap && earned > cap) earned = cap;
      return Math.round(earned * 100) / 100;
    }
    if (c.type === 'ugc') {
      return campaignNumber(it.amount) || campaignNumber(c.rate);
    }
    return 0;
  }

  function campaignSummary(campaign, items) {
    var c = campaign || {};
    var list = (Array.isArray(items) ? items : []).filter(function (it) { return it && it.campaignId === c.id; });
    var s = {
      items: list.length,
      views: 0,
      expected: 0,
      approved: 0,
      paid: 0,
      owed: 0,
      spend: 0,
      results: 0,
      revenue: 0,
      costPerResult: 0,
      roas: 0,
      budgetLeft: 0,
      rulesMissing: 0
    };
    var counted = c.type === 'clipping'
      ? ['approved', 'paid']
      : ['approved', 'posted', 'paid'];
    list.forEach(function (it) {
      s.views += campaignNumber(it.views);
      if (c.type === 'ads') {
        s.spend += campaignNumber(it.spend);
        s.results += campaignNumber(it.results);
        s.revenue += campaignNumber(it.revenue);
        return;
      }
      if (it.status === 'rejected') return;
      var value = campaignItemValue(c, it);
      s.expected += value;
      if (counted.indexOf(it.status) >= 0) s.approved += value;
      if (it.status === 'paid' || it.paid === true) s.paid += value;
      if (c.rules && !it.rulesOk && it.status !== 'paid') s.rulesMissing += 1;
    });
    s.owed = Math.max(0, s.approved - s.paid);
    if (s.results) s.costPerResult = s.spend / s.results;
    if (s.spend) s.roas = s.revenue / s.spend;
    var budget = campaignNumber(c.budget);
    var used = c.type === 'ads' ? s.spend : s.approved;
    s.budgetLeft = budget ? budget - used : 0;
    ['expected', 'approved', 'paid', 'owed', 'spend', 'revenue', 'costPerResult', 'roas', 'budgetLeft'].forEach(function (k) {
      s[k] = Math.round(s[k] * 100) / 100;
    });
    return s;
  }
  // END POSTERIX CAMPAIGN MATH

  let selectedCampaignId = '';
  let campaignTypeFilter = 'all';
  let campaignEditorDirtyId = '';
  let campaignEditorShownId = '';

  function campaignTypeMeta(id) {
    return CAMPAIGN_TYPES.find((t) => t.id === id) || CAMPAIGN_TYPES[0];
  }

  function campaignStatusMeta(id) {
    return CAMPAIGN_STATUSES.find((s) => s.id === id) || CAMPAIGN_STATUSES[0];
  }

  function campaignItemStatuses(type) {
    return CAMPAIGN_ITEM_STATUSES[type] || CAMPAIGN_ITEM_STATUSES.clipping;
  }

  function formatMoney(amount, currency) {
    const code = /^[A-Z]{3}$/.test(currency || '') ? currency : 'USD';
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: code, maximumFractionDigits: 2 }).format(amount || 0);
    } catch (e) {
      return code + ' ' + (amount || 0).toFixed(2);
    }
  }

  function formatCount(n) {
    try { return new Intl.NumberFormat(undefined, { notation: n >= 100000 ? 'compact' : 'standard' }).format(n || 0); } catch (e) { return String(n || 0); }
  }

  function normalizeCampaign(c) {
    const now = new Date().toISOString();
    const str = (v) => (typeof v === 'string' ? v : '');
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
    return {
      id: typeof c.id === 'string' ? c.id : uid(),
      name: str(c.name) || 'Untitled campaign',
      type: CAMPAIGN_TYPES.some((t) => t.id === c.type) ? c.type : 'clipping',
      status: CAMPAIGN_STATUSES.some((s) => s.id === c.status) ? c.status : 'planning',
      clientId: str(c.clientId),
      brand: str(c.brand),
      currency: /^[A-Z]{3}$/.test(c.currency || '') ? c.currency : 'USD',
      rate: num(c.rate),
      capPerItem: num(c.capPerItem),
      budget: num(c.budget),
      startDate: str(c.startDate),
      endDate: str(c.endDate),
      platforms: str(c.platforms),
      sourceLink: str(c.sourceLink),
      brief: str(c.brief),
      rules: str(c.rules),
      createdAt: str(c.createdAt) || now,
      updatedAt: str(c.updatedAt) || now
    };
  }

  function normalizeCampaignItem(it) {
    const now = new Date().toISOString();
    const str = (v) => (typeof v === 'string' ? v : '');
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
    return {
      id: typeof it.id === 'string' ? it.id : uid(),
      campaignId: str(it.campaignId),
      title: str(it.title),
      person: str(it.person),
      link: str(it.link),
      status: str(it.status),
      views: num(it.views),
      amount: num(it.amount),
      spend: num(it.spend),
      results: num(it.results),
      revenue: num(it.revenue),
      rulesOk: it.rulesOk === true,
      paid: it.paid === true,
      caption: str(it.caption),
      createdAt: str(it.createdAt) || now,
      updatedAt: str(it.updatedAt) || now
    };
  }

  function filteredCampaigns() {
    const list = data.campaigns.slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    if (campaignTypeFilter === 'all') return list;
    return list.filter((c) => c.type === campaignTypeFilter);
  }

  function ensureCampaignSelection() {
    const visible = filteredCampaigns();
    if (selectedCampaignId && visible.some((c) => c.id === selectedCampaignId)) return;
    selectedCampaignId = visible[0] ? visible[0].id : '';
  }

  function selectedCampaign() {
    return data.campaigns.find((c) => c.id === selectedCampaignId) || null;
  }

  function renderCampaignFilters() {
    const container = document.getElementById('campaignFilters');
    if (!container) return;
    const options = [{ id: 'all', label: 'All' }].concat(CAMPAIGN_TYPES);
    container.innerHTML = options.map((option) => {
      const count = option.id === 'all'
        ? data.campaigns.length
        : data.campaigns.filter((c) => c.type === option.id).length;
      const active = campaignTypeFilter === option.id;
      return `<button class="lead-filter ${active ? 'active' : ''}" type="button" data-campaign-filter="${option.id}" aria-pressed="${active}">${option.label}<span>${count}</span></button>`;
    }).join('');
    container.querySelectorAll('[data-campaign-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        campaignTypeFilter = btn.getAttribute('data-campaign-filter') || 'all';
        campaignEditorDirtyId = '';
        ensureCampaignSelection();
        renderCampaigns();
      });
    });
  }

  function campaignHeadline(c, s) {
    if (c.type === 'ads') {
      return s.spend ? `${formatMoney(s.spend, c.currency)} spent` : 'No spend yet';
    }
    if (s.owed) return `${formatMoney(s.owed, c.currency)} owed`;
    if (s.paid) return `${formatMoney(s.paid, c.currency)} paid`;
    return `${s.items} ${campaignTypeMeta(c.type).itemLabel}${s.items === 1 ? '' : 's'}`;
  }

  function renderCampaignList() {
    const container = document.getElementById('campaignsList');
    if (!container) return;
    ensureCampaignSelection();
    const list = filteredCampaigns();
    if (!list.length) {
      const none = data.campaigns.length === 0;
      container.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">${none ? 'No campaigns yet' : 'No campaigns of this type'}</p>
          <p>${none ? 'Track a clipping bounty, a UGC brief or a paid ads push: the brief, who delivers what, approvals and the money.' : 'Try another filter, or start a new campaign.'}</p>
          <button class="btn btn-primary btn-sm mt-16" type="button" data-add-campaign>New campaign</button>
        </div>`;
      container.querySelectorAll('[data-add-campaign]').forEach((btn) => btn.addEventListener('click', () => addCampaign()));
      return;
    }
    container.innerHTML = list.map((c) => {
      const s = campaignSummary(c, data.campaignItems);
      const type = campaignTypeMeta(c.type);
      const status = campaignStatusMeta(c.status);
      const client = data.clients.find((cl) => cl.id === c.clientId);
      const meta = [client ? client.name : c.brand, c.platforms].filter(Boolean).join(' · ');
      return `
        <button type="button" class="lead-card campaign-card ${c.id === selectedCampaignId ? 'selected' : ''}" data-campaign-id="${escapeHtml(c.id)}">
          <span class="lead-avatar campaign-type-${type.id}" aria-hidden="true">${escapeHtml(type.label.slice(0, 2).toUpperCase())}</span>
          <span class="lead-card-main">
            <span class="lead-card-top">
              <span class="lead-card-name">${escapeHtml(c.name)}</span>
              <span class="campaign-status campaign-status-${status.id}">${status.label}</span>
            </span>
            <span class="lead-card-meta">${escapeHtml(type.label)}${meta ? ' · ' + escapeHtml(meta) : ''}</span>
            <span class="lead-card-notes">${escapeHtml(campaignHeadline(c, s))}</span>
          </span>
        </button>`;
    }).join('');
    container.querySelectorAll('[data-campaign-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCampaignId = btn.getAttribute('data-campaign-id') || '';
        campaignEditorDirtyId = '';
        renderCampaigns();
        const card = document.querySelector('.campaign-detail-card');
        if (card && window.matchMedia && window.matchMedia('(max-width: 1100px)').matches) {
          card.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
        }
      });
    });
    staggerChildren(container, 36);
  }

  function setFieldVisibility(type) {
    document.querySelectorAll('[data-campaign-only]').forEach((el) => {
      const kinds = (el.getAttribute('data-campaign-only') || '').split(' ');
      el.style.display = kinds.includes(type) ? '' : 'none';
    });
    const rateLabel = document.getElementById('campaignRateLabel');
    if (rateLabel) rateLabel.textContent = type === 'ugc' ? 'Fee per deliverable' : 'Pay per 1,000 views';
  }

  function renderCampaignEditor() {
    const empty = document.getElementById('campaignEditorEmpty');
    const editor = document.getElementById('campaignEditor');
    const title = document.getElementById('campaignDetailTitle');
    const sub = document.getElementById('campaignDetailSub');
    const actions = document.getElementById('campaignDetailActions');
    const c = selectedCampaign();
    if (!c) {
      if (empty) empty.style.display = 'block';
      if (editor) editor.style.display = 'none';
      if (actions) actions.style.display = 'none';
      if (title) title.textContent = 'Campaign';
      if (sub) sub.textContent = 'Pick a campaign to see its brief, deliverables and money.';
      return;
    }
    if (empty) empty.style.display = 'none';
    if (editor) editor.style.display = 'block';
    if (actions) actions.style.display = 'flex';
    if (title) title.textContent = c.name;
    if (sub) sub.textContent = `${campaignTypeMeta(c.type).label} campaign · ${campaignStatusMeta(c.status).label}`;

    renderCampaignStats(c);
    renderCampaignItems(c);

    if (campaignEditorShownId !== c.id) campaignEditorDirtyId = '';
    campaignEditorShownId = c.id;
    if (campaignEditorDirtyId === c.id) return;

    const clientSelect = document.getElementById('campaignClientInput');
    if (clientSelect) {
      const clients = data.clients.slice().sort((a, b) => a.name.localeCompare(b.name));
      clientSelect.innerHTML = '<option value="">No client</option>' + clients.map((cl) => `<option value="${escapeHtml(cl.id)}">${escapeHtml(cl.name)}</option>`).join('');
    }
    const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
    set('campaignNameInput', c.name);
    set('campaignTypeInput', c.type);
    set('campaignStatusInput', c.status);
    set('campaignClientInput', c.clientId);
    set('campaignBrandInput', c.brand);
    set('campaignCurrencyInput', c.currency);
    set('campaignRateInput', c.rate || '');
    set('campaignCapInput', c.capPerItem || '');
    set('campaignBudgetInput', c.budget || '');
    set('campaignStartInput', c.startDate);
    set('campaignEndInput', c.endDate);
    set('campaignPlatformsInput', c.platforms);
    set('campaignSourceInput', c.sourceLink);
    set('campaignBriefInput', c.brief);
    set('campaignRulesInput', c.rules);
    setFieldVisibility(c.type);
    const meta = document.getElementById('campaignSaveMeta');
    if (meta) meta.textContent = relativeSavedLabel(c.updatedAt);
  }

  function renderCampaignStats(c) {
    const box = document.getElementById('campaignStats');
    if (!box) return;
    const s = campaignSummary(c, data.campaignItems);
    const money = (n) => formatMoney(n, c.currency);
    let stats;
    if (c.type === 'ads') {
      stats = [
        ['Spend', money(s.spend)],
        ['Results', formatCount(s.results)],
        ['Cost per result', s.results ? money(s.costPerResult) : '-'],
        ['ROAS', s.spend ? s.roas.toFixed(2) + 'x' : '-']
      ];
    } else {
      stats = [
        [c.type === 'clipping' ? 'Views' : 'Deliverables', c.type === 'clipping' ? formatCount(s.views) : String(s.items)],
        ['Expected', money(s.expected)],
        ['Approved', money(s.approved)],
        ['Owed', money(s.owed)]
      ];
    }
    if (c.budget) stats.push(['Budget left', money(s.budgetLeft)]);
    box.innerHTML = stats.map(([label, value]) => `<div class="campaign-stat"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('')
      + (s.rulesMissing ? `<p class="campaign-warn">${s.rulesMissing} ${s.rulesMissing === 1 ? 'item has' : 'items have'} not been checked against the campaign rules.</p>` : '');
  }

  function campaignItemRow(c, it) {
    const statuses = campaignItemStatuses(c.type);
    const type = campaignTypeMeta(c.type);
    const statusOptions = statuses.map((s) => `<option value="${s.id}" ${s.id === it.status ? 'selected' : ''}>${s.label}</option>`).join('');
    const field = (name, label, value, extra) => `<label class="campaign-item-field"><span>${label}</span><input class="input input-sm" data-item-field="${name}" value="${escapeHtml(value)}" ${extra || ''}></label>`;
    const num = (name, label, value) => field(name, label, value ? String(value) : '', 'type="number" min="0" step="any" inputmode="decimal"');
    let cols = '';
    if (c.type === 'clipping') {
      cols = num('views', 'Views', it.views) + `<div class="campaign-item-value"><span>Earned</span><strong>${escapeHtml(formatMoney(campaignItemValue(c, it), c.currency))}</strong></div>`;
    } else if (c.type === 'ugc') {
      cols = num('amount', 'Fee', it.amount || '') + num('views', 'Views', it.views);
    } else {
      cols = num('spend', 'Spend', it.spend) + num('results', 'Results', it.results) + num('revenue', 'Revenue', it.revenue);
    }
    const linkOpen = /^https?:\/\//i.test(it.link) ? `<a class="campaign-item-open" href="${escapeHtml(it.link)}" target="_blank" rel="noopener noreferrer">Open</a>` : '';
    const aiBtn = c.type !== 'ads' ? '<button class="btn btn-ghost btn-sm" type="button" data-item-ai>' + (it.caption ? 'New AI caption' : 'AI caption') + '</button>' : '';
    const captionBox = it.caption
      ? `<label class="campaign-item-field campaign-item-caption"><span>Hook and caption</span><textarea class="textarea" rows="4" data-item-field="caption">${escapeHtml(it.caption)}</textarea></label>`
      : '';
    const rules = c.rules && c.type !== 'ads'
      ? `<label class="campaign-item-check"><input type="checkbox" data-item-field="rulesOk" ${it.rulesOk ? 'checked' : ''}> Rules checked</label>`
      : '';
    return `
      <div class="campaign-item" data-item-id="${escapeHtml(it.id)}">
        <div class="campaign-item-grid">
          ${field('title', type.itemLabel.charAt(0).toUpperCase() + type.itemLabel.slice(1), it.title, 'placeholder="Name it"')}
          ${field('person', type.personLabel, it.person, 'placeholder="' + (c.type === 'clipping' ? '@account' : c.type === 'ugc' ? 'Creator name' : 'Ad set') + '"')}
          ${field('link', 'Link', it.link, 'type="url" placeholder="https://"')}
          <label class="campaign-item-field"><span>Status</span><select class="select input-sm" data-item-field="status">${statusOptions}</select></label>
          ${cols}
        </div>
        ${captionBox}
        <div class="campaign-item-actions">
          ${rules}
          ${aiBtn}
          ${linkOpen}
          <button class="btn btn-ghost btn-sm" type="button" data-item-delete>Remove</button>
        </div>
      </div>`;
  }

  function renderCampaignItems(c) {
    const box = document.getElementById('campaignItems');
    const heading = document.getElementById('campaignItemsTitle');
    const addBtn = document.getElementById('addCampaignItemBtn');
    if (!box) return;
    const type = campaignTypeMeta(c.type);
    if (heading) heading.textContent = c.type === 'clipping' ? 'Clips' : c.type === 'ugc' ? 'Creators and deliverables' : 'Ads';
    if (addBtn) addBtn.textContent = `+ Add ${type.itemLabel}`;
    if (box.contains(document.activeElement) && box.dataset.campaignId === c.id) return; // don't clobber typing
    box.dataset.campaignId = c.id;
    const items = data.campaignItems.filter((it) => it.campaignId === c.id);
    if (!items.length) {
      box.innerHTML = `<p class="field-hint">No ${type.itemLabel}s yet. Add one for each ${c.type === 'clipping' ? 'clip you post' : c.type === 'ugc' ? 'video a creator owes you' : 'ad or creative you run'}.</p>`;
      return;
    }
    box.innerHTML = items.map((it) => campaignItemRow(c, it)).join('');
  }

  function renderCampaigns() {
    if (!Array.isArray(data.campaigns)) return;
    renderCampaignFilters();
    renderCampaignList();
    renderCampaignEditor();
  }

  function addCampaign(type) {
    const now = new Date().toISOString();
    const kind = type || (campaignTypeFilter !== 'all' ? campaignTypeFilter : 'clipping');
    const c = normalizeCampaign({
      id: uid(),
      name: `New ${campaignTypeMeta(kind).label} campaign`,
      type: kind,
      status: 'planning',
      clientId: data.activeClientId || '',
      createdAt: now,
      updatedAt: now
    });
    data.campaigns.push(c);
    selectedCampaignId = c.id;
    campaignEditorDirtyId = '';
    saveData();
    renderCampaigns();
    showToast('Campaign created. Add the brief and the money terms.', 'success');
    const nameInput = document.getElementById('campaignNameInput');
    if (nameInput) { nameInput.focus(); nameInput.select(); }
  }

  function saveSelectedCampaign() {
    const c = selectedCampaign();
    if (!c) { showToast('Choose a campaign first.', 'error'); return; }
    const val = (id) => (document.getElementById(id)?.value || '').trim();
    const name = val('campaignNameInput');
    if (!name) {
      showToast('Campaign name is required.', 'error');
      document.getElementById('campaignNameInput')?.focus();
      return;
    }
    const next = normalizeCampaign({
      ...c,
      name,
      type: val('campaignTypeInput'),
      status: val('campaignStatusInput'),
      clientId: val('campaignClientInput'),
      brand: val('campaignBrandInput'),
      currency: val('campaignCurrencyInput').toUpperCase(),
      rate: Number(val('campaignRateInput')) || 0,
      capPerItem: Number(val('campaignCapInput')) || 0,
      budget: Number(val('campaignBudgetInput')) || 0,
      startDate: val('campaignStartInput'),
      endDate: val('campaignEndInput'),
      platforms: val('campaignPlatformsInput'),
      sourceLink: val('campaignSourceInput'),
      brief: val('campaignBriefInput'),
      rules: val('campaignRulesInput'),
      updatedAt: new Date().toISOString()
    });
    Object.assign(c, next);
    campaignEditorDirtyId = '';
    saveData();
    renderCampaigns();
    showToast('Campaign saved.', 'success');
  }

  function deleteSelectedCampaign() {
    const c = selectedCampaign();
    if (!c) return;
    if (!window.confirm(`Delete "${c.name}" and its tracked items?`)) return;
    data.campaignItems.filter((it) => it.campaignId === c.id).forEach((it) => recordDeletion(it.id));
    data.campaignItems = data.campaignItems.filter((it) => it.campaignId !== c.id);
    data.campaigns = data.campaigns.filter((x) => x.id !== c.id);
    recordDeletion(c.id);
    selectedCampaignId = '';
    campaignEditorDirtyId = '';
    ensureCampaignSelection();
    saveData();
    renderCampaigns();
    showToast('Campaign deleted.', 'success');
  }

  function addCampaignItem() {
    const c = selectedCampaign();
    if (!c) return;
    const now = new Date().toISOString();
    const it = normalizeCampaignItem({
      id: uid(),
      campaignId: c.id,
      status: campaignItemStatuses(c.type)[0].id,
      createdAt: now,
      updatedAt: now
    });
    data.campaignItems.push(it);
    saveData();
    const box = document.getElementById('campaignItems');
    if (box) box.dataset.campaignId = '';
    renderCampaigns();
    const row = document.querySelector(`[data-item-id="${it.id}"] [data-item-field="title"]`);
    if (row) row.focus();
  }

  function updateCampaignItemField(itemId, field, target) {
    const it = data.campaignItems.find((x) => x.id === itemId);
    if (!it) return;
    if (field === 'rulesOk') it.rulesOk = !!target.checked;
    else if (['views', 'amount', 'spend', 'results', 'revenue'].includes(field)) {
      const n = Number(target.value);
      it[field] = Number.isFinite(n) && n > 0 ? n : 0;
    } else it[field] = String(target.value || '').trim();
    if (field === 'status') it.paid = it.status === 'paid';
    it.updatedAt = new Date().toISOString();
    saveData();
    const c = selectedCampaign();
    if (!c) return;
    renderCampaignStats(c);
    renderCampaignList();
    if (field === 'views' && c.type === 'clipping') {
      const valueEl = target.closest('.campaign-item')?.querySelector('.campaign-item-value strong');
      if (valueEl) valueEl.textContent = formatMoney(campaignItemValue(c, it), c.currency);
    }
    if (field === 'link') {
      const box = document.getElementById('campaignItems');
      if (box) { box.dataset.campaignId = ''; renderCampaignItems(c); }
    }
  }

  function initCampaigns() {
    document.getElementById('addCampaignBtn')?.addEventListener('click', () => addCampaign());
    document.getElementById('emptyAddCampaignBtn')?.addEventListener('click', () => addCampaign());
    document.getElementById('saveCampaignBtn')?.addEventListener('click', saveSelectedCampaign);
    document.getElementById('deleteCampaignBtn')?.addEventListener('click', deleteSelectedCampaign);
    document.getElementById('addCampaignItemBtn')?.addEventListener('click', addCampaignItem);
    const typeInput = document.getElementById('campaignTypeInput');
    if (typeInput) typeInput.addEventListener('change', () => setFieldVisibility(typeInput.value));
    ['campaignNameInput', 'campaignTypeInput', 'campaignStatusInput', 'campaignClientInput', 'campaignBrandInput', 'campaignCurrencyInput', 'campaignRateInput', 'campaignCapInput', 'campaignBudgetInput', 'campaignStartInput', 'campaignEndInput', 'campaignPlatformsInput', 'campaignSourceInput', 'campaignBriefInput', 'campaignRulesInput'].forEach((fieldId) => {
      const field = document.getElementById(fieldId);
      if (!field) return;
      const markDirty = () => { if (selectedCampaignId) campaignEditorDirtyId = selectedCampaignId; };
      field.addEventListener('input', markDirty);
      field.addEventListener('change', markDirty);
    });
    const box = document.getElementById('campaignItems');
    if (box) {
      box.addEventListener('change', (event) => {
        const target = event.target;
        const row = target.closest('[data-item-id]');
        const field = target.getAttribute('data-item-field');
        if (!row || !field) return;
        updateCampaignItemField(row.getAttribute('data-item-id'), field, target);
      });
      box.addEventListener('click', (event) => {
        const aiBtn = event.target.closest('[data-item-ai]');
        if (aiBtn) {
          const aiRow = aiBtn.closest('[data-item-id]');
          if (aiRow) aiCaptionForItem(aiRow.getAttribute('data-item-id'), aiBtn);
          return;
        }
        const btn = event.target.closest('[data-item-delete]');
        if (!btn) return;
        const row = btn.closest('[data-item-id]');
        const id = row && row.getAttribute('data-item-id');
        if (!id) return;
        data.campaignItems = data.campaignItems.filter((it) => it.id !== id);
        recordDeletion(id);
        saveData();
        box.dataset.campaignId = '';
        renderCampaigns();
      });
    }
  }

  // --------------------------------------------------
  // Sniper lists + daily DM queue (sent by hand)
  // --------------------------------------------------
  // BEGIN POSTERIX OUTREACH QUEUE (pure functions, checked by tests/outreach.test.mjs)
  var LEAD_CSV_COLUMNS = ['name', 'handle', 'platform', 'email', 'company', 'role', 'website', 'signal', 'detail'];
  // Everything a sheet column can be read as. '' leaves the column out.
  var LEAD_IMPORT_FIELDS = [
    ['', 'Leave out'], ['name', 'Name'], ['company', 'Company'], ['handle', 'Handle or profile'], ['handle:X', 'X handle'], ['handle:Instagram', 'Instagram handle'],
    ['handle:TikTok', 'TikTok handle'], ['handle:LinkedIn', 'LinkedIn profile'], ['socials', 'Other socials'], ['platform', 'Platform'], ['email', 'Email'],
    ['dmDraft', 'DM text'], ['status', 'Status'], ['notes', 'Notes'], ['website', 'Website'], ['role', 'Role'], ['signal', 'Timing signal'], ['detail', 'Personal detail']
  ];

  // Splits pasted cells or a CSV file into rows. Cells may hold line breaks.
  function readTable(text) {
    var s = String(text || '').replace(/^\uFEFF/, '');
    var head = s.replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n/).filter(function (l) { return /[\t,;]/.test(l); })[0] || '';
    var sep = head.indexOf('\t') >= 0 ? '\t' : (head.split(';').length > head.split(',').length ? ';' : ',');
    var rows = [], row = [], cell = '', quoted = false;
    var endRow = function () {
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = []; cell = '';
    };
    for (var i = 0; i < s.length; i += 1) {
      var ch = s[i];
      if (quoted) {
        if (ch === '"' && s[i + 1] === '"') { cell += '"'; i += 1; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; }
      else if (ch === sep) { row.push(cell.trim()); cell = ''; }
      else if (ch === '\n') endRow();
      else cell += ch;
    }
    endRow();
    return rows;
  }

  // What a column heading most likely holds.
  function leadColumnFor(heading) {
    var h = String(heading || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    var squashed = h.replace(/ /g, '');
    if (!h || /follow ?up|subject|source|listed|\bdate\b/.test(h)) return '';
    if (/\bstatus\b/.test(h) || h === 'stage') return 'status';
    if (/\be ?mail\b/.test(h)) return /^(public |contact |work |business )?e ?mail( address)?$/.test(h) ? 'email' : '';
    if (/\b(dm|dms|message|opener|draft)\b/.test(h)) return 'dmDraft';
    var network = h.match(/^(x|twitter|x twitter|instagram|ig|tiktok|linkedin)( (handle|username|profile|url|link|account))?$/);
    if (network) return 'handle:' + ({ instagram: 'Instagram', ig: 'Instagram', tiktok: 'TikTok', linkedin: 'LinkedIn' }[network[1]] || 'X');
    if (/\bsocials?\b/.test(h)) return 'socials';
    if (/^(company|startup|brand|business|organi[sz]ation|project)( name)?$/.test(h)) return 'company';
    if (LEAD_CSV_COLUMNS.indexOf(squashed) >= 0) return squashed;
    return { fullname: 'name', firstname: 'name', contactname: 'name', leadname: 'name', username: 'handle', profile: 'handle', profilelink: 'handle', mail: 'email', title: 'role', jobtitle: 'role', site: 'website', url: 'website', channel: 'platform', network: 'platform', trigger: 'signal', raise: 'signal', funding: 'signal', hook: 'detail', whattheydo: 'detail', about: 'detail', description: 'detail', note: 'notes', notes: 'notes' }[squashed] || '';
  }

  var LEAD_BLANK = /^(none|not (found|checked|live|listed|available)|n\/?a|no|unknown|null|tbd|-+)\b/i;

  function cleanLeadHandle(value) {
    var v = String(value || '').trim();
    if (!v || LEAD_BLANK.test(v)) return '';
    var link = v.match(/(https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,}\/[^\s,;)]+)/i);
    if (link) return (link[1] || 'https://') + link[2];
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return v;
    var at = v.match(/@[\w.-]+/);
    if (at) return at[0].replace(/\.+$/, '');
    return /\s/.test(v) ? '' : v;
  }

  // Finds "Instagram glowstudio, LinkedIn linkedin.com/company/glow" style mentions.
  function placesInText(text) {
    var out = [];
    ['Instagram', 'TikTok', 'LinkedIn'].forEach(function (name) {
      var m = String(text || '').match(new RegExp('\\b' + name + '\\b(?!\\.com)[: ]*([^,;\\s]*)', 'i'));
      if (!m) return;
      var word = /^(on|and|or|is|link|links|icon|icons|page|only|profile|account)$/i.test(m[1]) || !/^@?[\w./:-]+$/.test(m[1]) ? '' : cleanLeadHandle(m[1]);
      // LinkedIn can still be searched by name; the others need a handle.
      if (word || name === 'LinkedIn') out.push({ platform: name, handle: word });
    });
    return out;
  }

  // Reads the sheet's own status wording. Anything unclear is never treated as unsent.
  function leadStatusMeans(status) {
    var s = String(status || '').toLowerCase().trim();
    if (!s) return 'todo';
    if (/\b(skip|skipped|unsubscribed|not interested)\b|\b(do not|don't) (contact|message|send|dm)\b/.test(s)) return 'skipped';
    var dmSent = false, dmUnsent = false, sent = false, unsent = false;
    s.split(/[.;\n]+/).forEach(function (sentence) {
      var dm = false;
      sentence.split(/,|\b(?:and|but)\b/).forEach(function (part) {
        // "DM draft, not sent": the second half is still about the DM.
        if (/\b(dms?|dmed|messaged?)\b|dm'd/.test(part)) dm = true;
        else if (/\b(e-?mail(ed)?|follow-?ups?)\b/.test(part)) dm = false;
        if (/\b(not|never|to be|isn't|wasn't|haven't)( yet| been)* (sent|contacted|messaged|emailed|dmed)\b|\bunsent\b/.test(part)) { if (dm) dmUnsent = true; else unsent = true; }
        else if (/\b(sent|contacted|messaged|emailed|bounced|followed up|dmed)\b|dm'd/.test(part)) { sent = true; if (dm) dmSent = true; }
      });
    });
    if (/^(won|signed|client)\b/.test(s)) return 'won';
    if (/^(lost|closed)\b/.test(s)) return 'lost';
    if (/^(replied|reply received|in conversation|responded)\b/.test(s)) return 'replied';
    if (dmSent) return 'contacted';
    if (dmUnsent) return 'todo';
    if (sent) return 'contacted';
    if (unsent) return 'todo';
    return /^(draft|drafted|new|to ?do|to paste|to send|to contact|pending|queued|ready|lead)\b/.test(s) ? 'todo' : 'unclear';
  }

  // Turns pasted cells or a CSV file into people. A heading row is used when it
  // names known columns; otherwise columns are read in LEAD_CSV_COLUMNS order.
  // `chosen` replaces the guessed columns.
  function readLeadSheet(text, chosen) {
    var table = readTable(text);
    // Skip a lone title line above the headings.
    while (table.length > 1 && table[0].filter(Boolean).length === 1 && table[1].filter(Boolean).length > 2) table.shift();
    if (!table.length) return { headings: null, columns: [], people: [] };
    var guess = table[0].map(leadColumnFor);
    var hasHeadings = guess.filter(Boolean).length >= 2 || guess[0] === 'name';
    if (hasHeadings) ['email', 'dmDraft', 'status', 'name', 'company'].forEach(function (f) { // only the first of each counts
      guess.forEach(function (g, i) { if (g === f && guess.indexOf(f) < i) guess[i] = ''; });
    });
    var columns = chosen || (hasHeadings ? guess : LEAD_CSV_COLUMNS);
    var people = (hasHeadings ? table.slice(1) : table).map(function (cells) {
      var lead = {}, places = [], socials = '';
      columns.forEach(function (col, i) {
        var v = cells[i];
        if (!col || !v) return;
        if (col === 'socials') socials += v + ', ';
        else if (col.indexOf('handle') === 0) {
          var h = cleanLeadHandle(v);
          if (h) places.push({ platform: col.slice(7), handle: h });
        } else if (col === 'email') {
          var mail = v.match(/[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}/i);
          if (mail) lead.email = mail[0];
        } else if (col === 'notes' && lead.notes) lead.notes += '\n' + v;
        else if ((col === 'website' || col === 'platform' || col === 'name') && LEAD_BLANK.test(v)) return;
        else if (!lead[col]) lead[col] = v;
      });
      places = places.concat(placesInText(socials));
      // A note like "DM on Instagram" decides between several profiles.
      var hint = String(lead.notes || '').match(/\bdm (?:goes |them |sent )?(?:on|to|via) (x|instagram|tiktok|linkedin)\b/i);
      var want = String(lead.platform || (hint && hint[1]) || '').toLowerCase();
      var place = places.filter(function (p) { return want && p.platform.toLowerCase() === want; })[0] || places[0];
      if (place) {
        if (place.handle) lead.handle = place.handle;
        if (!lead.platform && place.platform) lead.platform = place.platform;
      }
      if (!lead.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.handle || '')) lead.email = lead.handle;
      return lead;
    }).filter(function (l) { return l.name || l.company || l.handle || l.email; });
    return { headings: hasHeadings ? table[0] : null, columns: columns, people: people };
  }

  function leadKeys(l, byCompany) {
    var keys = [];
    var handle = String(l.handle || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/^(x|twitter|instagram|tiktok)\.com\//, '').replace(/^@/, '').replace(/[/?#]+$/, '');
    if (l.email) keys.push('e:' + String(l.email).toLowerCase());
    if (handle.indexOf('@') > 0) keys.push('e:' + handle);
    else if (handle) keys.push('h:' + handle);
    if (byCompany) keys.push('n:' + String(l.name || '').toLowerCase().trim());
    return keys;
  }

  // Sorts every row before anything is saved:
  //   send      goes into the daily DM queue
  //   contacted the sheet says it was already sent, or its status is unclear
  //   nowhere   no profile to send a DM to
  //   nodm      the sheet has a DM column and this row's is empty
  //   skipped   the sheet says to skip them
  //   known     already in Posterix (or twice in the sheet)
  function planLeadImport(sheet, leads, outbox) {
    var hasDmColumn = sheet.columns.indexOf('dmDraft') >= 0;
    var seen = {};
    var messaged = {};
    (outbox || []).forEach(function (m) { if (m && m.leadId) messaged[m.leadId] = true; });
    (leads || []).forEach(function (l) { leadKeys(l, true).forEach(function (k) { if (!seen[k]) seen[k] = l; }); });
    return sheet.people.map(function (p) {
      var person = Object.assign({}, p);
      var status = person.status || '';
      delete person.status;
      var companyOnly = !person.name;
      person.name = person.name || person.company || person.handle || person.email;
      if (status) person.notes = [person.notes, 'Sheet status: ' + status].filter(Boolean).join('\n');
      var means = leadStatusMeans(status);
      person.stage = { contacted: 'warm', unclear: 'warm', replied: 'replied', won: 'won', lost: 'lost' }[means] || 'new';
      var reachable = !!(person.handle || person.platform === 'LinkedIn' || (!hasDmColumn && person.email));
      var kind = means === 'skipped' ? 'skipped' : means !== 'todo' ? 'contacted' : hasDmColumn && !person.dmDraft ? 'nodm' : !reachable ? 'nowhere' : 'send';
      var keys = leadKeys(person, companyOnly);
      var match = keys.map(function (k) { return seen[k]; }).filter(Boolean)[0];
      var row = { person: person, status: status, unclear: means === 'unclear', kind: kind, canSend: reachable && (!!person.dmDraft || !hasDmColumn), send: kind === 'send' };
      if (match) {
        row.kind = 'known'; row.send = false; row.canSend = false;
        if (match.id) {
          row.leadId = match.id;
          var fill = {};
          ['dmDraft', 'email', 'company', 'role', 'website', 'signal', 'detail', 'notes'].forEach(function (f) { if (!match[f] && person[f]) fill[f] = person[f]; });
          if (!match.handle && person.handle) { fill.handle = person.handle; fill.platform = person.platform || match.platform || ''; }
          // The sheet can move someone out of the queue, never back into it.
          if (match.stage === 'new' && person.stage !== 'new') fill.stage = person.stage;
          else if (match.stage === 'new' && kind === 'send' && !match.listId && !match.skippedAt && !messaged[match.id]) row.joinList = true;
          row.fill = fill;
        }
      } else keys.forEach(function (k) { seen[k] = row; });
      return row;
    });
  }

  // The people to contact today from one list: never contacted, still New,
  // oldest first, up to the daily target minus what was already sent today.
  function buildDailyQueue(leads, outbox, listId, target, todayIso) {
    var contacted = {};
    var sentToday = 0;
    (outbox || []).forEach(function (m) {
      if (!m || !m.leadId) return;
      contacted[m.leadId] = true;
      if (m.status === 'sent' && String(m.sentAt || '').slice(0, 10) === todayIso && !m.followUpOf) {
        var lead = (leads || []).find(function (l) { return l.id === m.leadId; });
        if (lead && lead.listId === listId) sentToday += 1;
      }
    });
    var waiting = (leads || []).filter(function (l) {
      return l && l.listId === listId && l.stage === 'new' && !contacted[l.id] && !l.skippedAt;
    }).sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
    var room = Math.max(0, (Number(target) || 0) - sentToday);
    return { sentToday: sentToday, waiting: waiting.length, queue: waiting.slice(0, room) };
  }

  function leadProfileUrl(lead) {
    var l = lead || {};
    var handle = String(l.handle || '').trim();
    if (/^https?:\/\//i.test(handle)) return handle;
    var bare = handle.replace(/^@/, '');
    var platform = String(l.platform || '').toLowerCase();
    if (!bare && l.name && platform.indexOf('linkedin') >= 0) return 'https://www.linkedin.com/search/results/all/?keywords=' + encodeURIComponent(l.name);
    if (!bare) return /^https?:\/\//i.test(l.website || '') ? l.website : '';
    if (platform.indexOf('instagram') >= 0) return 'https://www.instagram.com/' + encodeURIComponent(bare) + '/';
    if (platform.indexOf('tiktok') >= 0) return 'https://www.tiktok.com/@' + encodeURIComponent(bare);
    if (platform.indexOf('linkedin') >= 0) return 'https://www.linkedin.com/search/results/all/?keywords=' + encodeURIComponent(l.name || bare);
    if (platform === 'x' || platform.indexOf('twitter') >= 0 || platform.indexOf('x ') === 0) return 'https://x.com/' + encodeURIComponent(bare);
    return '';
  }

  function channelForLead(lead) {
    var platform = String((lead && lead.platform) || '').toLowerCase();
    if (platform.indexOf('email') >= 0) return 'Email';
    if (platform.indexOf('linkedin') >= 0) return 'LinkedIn DM';
    if (platform.indexOf('instagram') >= 0) return 'Instagram DM';
    if (platform.indexOf('tiktok') >= 0) return 'TikTok DM';
    if (platform === 'x' || platform.indexOf('twitter') >= 0) return 'X DM';
    return 'Other';
  }
  // END POSTERIX OUTREACH QUEUE

  const DEFAULT_LIST_OPENER = 'Hey {first_name}! {detail}\n\nSaw that {signal}. We help {avatar} with {offer}. Worth a quick chat?';
  let selectedListId = '';
  let listEditorDirtyId = '';

  function normalizeLeadList(l) {
    const now = new Date().toISOString();
    const str = (v) => (typeof v === 'string' ? v : '');
    const target = Number(l.dailyTarget);
    return {
      id: typeof l.id === 'string' ? l.id : uid(),
      name: str(l.name) || 'Untitled list',
      signal: str(l.signal),
      avatar: str(l.avatar),
      offer: str(l.offer),
      opener: typeof l.opener === 'string' ? l.opener : DEFAULT_LIST_OPENER,
      dailyTarget: Number.isFinite(target) && target > 0 ? Math.min(Math.round(target), 200) : 20,
      createdAt: str(l.createdAt) || now,
      updatedAt: str(l.updatedAt) || now
    };
  }

  function selectedList() {
    return (data.leadLists || []).find((l) => l.id === selectedListId) || null;
  }

  function listOpenerFor(list, lead) {
    if (lead.dmDraft) return lead.dmDraft; // already written for this person
    const firstSentence = (text) => String(text || '').trim().replace(/\s+/g, ' ');
    const values = {
      signal: firstSentence(lead.signal || list.signal),
      detail: firstSentence(lead.detail),
      avatar: firstSentence(list.avatar),
      offer: firstSentence(list.offer),
      company: firstSentence(lead.company),
      role: firstSentence(lead.role)
    };
    let text = String(list.opener || DEFAULT_LIST_OPENER).replace(/\{(signal|detail|avatar|offer|company|role)\}/g, (w, key) => values[key] || '');
    text = fillPlaceholders(text, lead, lead.handle);
    // Tidy gaps left by empty fields ("saw . " -> "").
    return text.replace(/ +([.,!?])/g, '$1').replace(/\bSaw that\s*\.\s*/i, '').replace(/^(Hey [^,\n]*), *\n/, '$1,\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/ {2,}/g, ' ').trim();
  }

  function aiPromptFor(list, lead) {
    return [
      'Write a short, friendly first DM (under 60 words) to this person. No hype, no emoji, one clear question at the end.',
      '',
      `Who we help: ${list.avatar || '(not set)'}`,
      `What we offer them first: ${list.offer || '(not set)'}`,
      `Why now (list signal): ${list.signal || '(not set)'}`,
      '',
      `Name: ${lead.name || ''}`,
      lead.role || lead.company ? `Role / company: ${[lead.role, lead.company].filter(Boolean).join(' at ')}` : '',
      lead.platform ? `Platform: ${lead.platform}` : '',
      lead.website ? `Website: ${lead.website}` : '',
      lead.signal ? `Their timing signal: ${lead.signal}` : '',
      lead.detail ? `Personal detail to mention: ${lead.detail}` : ''
    ].filter((line, i, all) => line !== '' || (all[i - 1] !== '')).join('\n').trim();
  }

  function renderListSelect() {
    const select = document.getElementById('leadListSelect');
    if (!select) return;
    const lists = (data.leadLists || []).slice().sort((a, b) => a.name.localeCompare(b.name));
    if (selectedListId && !lists.some((l) => l.id === selectedListId)) selectedListId = '';
    if (!selectedListId && lists[0]) selectedListId = lists[0].id;
    select.innerHTML = lists.length
      ? lists.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)} (${data.leads.filter((x) => x.listId === l.id).length})</option>`).join('')
      : '<option value="">No lists yet</option>';
    select.value = selectedListId;
    const leadListInput = document.getElementById('leadListInput');
    if (leadListInput) {
      const current = leadListInput.value;
      leadListInput.innerHTML = '<option value="">No list</option>' + lists.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join('');
      leadListInput.value = current;
    }
  }

  function renderListEditor() {
    const list = selectedList();
    const editor = document.getElementById('leadListEditor');
    const empty = document.getElementById('leadListEmpty');
    if (editor) editor.style.display = list ? '' : 'none';
    if (empty) empty.style.display = list ? 'none' : '';
    if (!list || listEditorDirtyId === list.id) return;
    const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
    set('listNameInput', list.name);
    set('listSignalInput', list.signal);
    set('listAvatarInput', list.avatar);
    set('listOfferInput', list.offer);
    set('listTargetInput', String(list.dailyTarget));
    set('listOpenerInput', list.opener);
  }

  function renderDmQueue(force) {
    const box = document.getElementById('dmQueue');
    const progress = document.getElementById('dmQueueProgress');
    if (!box) return;
    const list = selectedList();
    if (!list) {
      box.innerHTML = '<p class="field-hint">Create a list to get a daily queue of people to message.</p>';
      if (progress) progress.textContent = '';
      return;
    }
    if (!force && document.activeElement && document.activeElement.classList.contains('dm-message') && box.contains(document.activeElement)) return; // keep edits while typing
    const q = buildDailyQueue(data.leads, data.outbox, list.id, list.dailyTarget, todayISO());
    if (progress) progress.textContent = `${q.sentToday} of ${list.dailyTarget} sent today · ${q.waiting} waiting in this list`;
    if (!q.queue.length) {
      box.innerHTML = `<p class="field-hint">${q.waiting ? 'Daily target reached. Nice work. Follow-ups show up in the Outbox when they are due.' : 'Nobody new left in this list. Add or paste more people below.'}</p>`;
      return;
    }
    box.innerHTML = q.queue.map((lead) => {
      const url = leadProfileUrl(lead);
      const meta = [lead.handle, lead.platform, [lead.role, lead.company].filter(Boolean).join(' at ')].filter(Boolean).join(' · ');
      return `
        <div class="dm-row" data-queue-lead="${escapeHtml(lead.id)}">
          <div class="dm-row-head">
            <div>
              <strong>${escapeHtml(lead.name || lead.handle || 'Unnamed')}</strong>
              <span>${escapeHtml(meta)}</span>
            </div>
            ${lead.signal ? `<span class="dm-signal">${escapeHtml(lead.signal)}</span>` : ''}
          </div>
          <textarea class="textarea dm-message" rows="5" aria-label="Message to ${escapeHtml(lead.name || 'this lead')}">${escapeHtml(listOpenerFor(list, lead))}</textarea>
          <div class="dm-row-actions">
            <button class="btn btn-primary btn-sm" type="button" data-queue-action="copy-open">${url ? 'Copy &amp; open profile' : 'Copy message'}</button>
            <button class="btn btn-secondary btn-sm" type="button" data-queue-action="sent">Mark sent</button>
            <button class="btn btn-ghost btn-sm" type="button" data-queue-action="ai">Write with AI</button>
            <button class="btn btn-ghost btn-sm" type="button" data-queue-action="skip">Skip</button>
          </div>
        </div>`;
    }).join('');
  }

  function renderLeadLists(force) {
    if (!Array.isArray(data.leadLists)) return;
    renderListSelect();
    renderListEditor();
    renderDmQueue(force);
  }

  function addLeadList() {
    const now = new Date().toISOString();
    const list = normalizeLeadList({ id: uid(), name: 'New list', createdAt: now, updatedAt: now });
    data.leadLists.push(list);
    selectedListId = list.id;
    listEditorDirtyId = '';
    saveData();
    renderLeadLists();
    showToast('List created. Name the timing signal and who it is for.', 'success');
    const el = document.getElementById('listNameInput');
    if (el) { el.focus(); el.select(); }
  }

  function saveLeadList() {
    const list = selectedList();
    if (!list) return;
    const val = (id) => (document.getElementById(id)?.value || '');
    Object.assign(list, normalizeLeadList({
      ...list,
      name: val('listNameInput').trim(),
      signal: val('listSignalInput').trim(),
      avatar: val('listAvatarInput').trim(),
      offer: val('listOfferInput').trim(),
      dailyTarget: Number(val('listTargetInput')),
      opener: val('listOpenerInput').trim() || DEFAULT_LIST_OPENER,
      updatedAt: new Date().toISOString()
    }));
    listEditorDirtyId = '';
    saveData();
    renderLeadLists();
    showToast('List saved.', 'success');
  }

  function deleteLeadList() {
    const list = selectedList();
    if (!list) return;
    if (!window.confirm(`Delete the list "${list.name}"? Its people stay in your pipeline.`)) return;
    data.leads.forEach((l) => { if (l.listId === list.id) { l.listId = ''; l.updatedAt = new Date().toISOString(); } });
    data.leadLists = data.leadLists.filter((l) => l.id !== list.id);
    recordDeletion(list.id);
    selectedListId = '';
    listEditorDirtyId = '';
    saveData();
    renderOutreach();
  }

  function importLeadsToList() {
    const list = selectedList();
    const input = document.getElementById('listImportInput');
    if (!list || !input) return;
    const rows = readLeadSheet(input.value).people;
    if (!rows.length) { showToast('Paste rows with at least a name, handle or email.', 'error'); return; }
    const seen = new Set(data.leads.map((l) => (l.email || l.handle || '').toLowerCase()).filter(Boolean));
    let added = 0;
    let dupes = 0;
    const now = new Date().toISOString();
    rows.forEach((row, i) => {
      const key = (row.email || row.handle || '').toLowerCase();
      if (key && seen.has(key)) { dupes += 1; return; }
      if (key) seen.add(key);
      const stamp = new Date(Date.parse(now) + i).toISOString();
      data.leads.push(normalizeLead({ id: uid(), name: row.name || row.handle || row.email, stage: 'new', listId: list.id, ...row, createdAt: stamp, updatedAt: stamp }));
      added += 1;
    });
    input.value = '';
    saveData();
    renderOutreach();
    renderToday();
    showToast(`Added ${added} ${added === 1 ? 'person' : 'people'}${dupes ? `, skipped ${dupes} already in your pipeline` : ''}.`, 'success');
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(() => true, () => false);
    return Promise.resolve(false);
  }

  function markQueueSent(lead, message) {
    const now = new Date().toISOString();
    data.outbox.unshift({
      id: uid(),
      accountId: '',
      channel: channelForLead(lead),
      recipient: lead.email && channelForLead(lead) === 'Email' ? lead.email : (lead.handle || lead.name),
      message,
      status: 'sent',
      createdAt: now,
      updatedAt: now,
      approvedAt: now,
      sentAt: now,
      sendRequestedAt: '',
      sendError: '',
      subject: '',
      leadId: lead.id,
      followUpDays: 3,
      followUpOf: '',
      followUpStep: 0,
      followUpClosedAt: '',
      repliedAt: '',
      bouncedAt: '',
      sentVia: 'manual',
      sentFrom: '',
      gmailMessageId: '',
      gmailThreadId: '',
      rfcMessageId: ''
    });
    lead.stage = 'warm';
    lead.updatedAt = now;
    saveData();
    renderOutreach();
    renderDmQueue(true);
    renderOutbox();
    renderToday();
    showToast('Logged as sent. A follow-up comes due in 3 days if they do not reply.', 'success');
  }

  function handleQueueAction(event) {
    const btn = event.target.closest('[data-queue-action]');
    if (!btn) return;
    const row = btn.closest('[data-queue-lead]');
    const lead = row && data.leads.find((l) => l.id === row.getAttribute('data-queue-lead'));
    const list = selectedList();
    if (!lead || !list) return;
    const message = (row.querySelector('.dm-message')?.value || '').trim();
    const action = btn.getAttribute('data-queue-action');
    if (action === 'copy-open') {
      copyToClipboard(message).then((ok) => showToast(ok ? 'Message copied. Paste it, send it, then click Mark sent.' : 'Copy the message from the box, send it, then click Mark sent.', 'success'));
      const url = leadProfileUrl(lead);
      if (url) window.open(url, '_blank', 'noopener');
    } else if (action === 'prompt') {
      copyToClipboard(aiPromptFor(list, lead)).then((ok) => showToast(ok ? 'AI prompt copied. Paste it into your AI tool, then paste its draft here.' : 'Could not reach the clipboard in this browser.', ok ? 'success' : 'error'));
    } else if (action === 'ai') {
      aiOpenerForQueueRow(lead, list, row, btn);
    } else if (action === 'sent') {
      if (!message) { showToast('Write the message first.', 'error'); return; }
      markQueueSent(lead, message);
    } else if (action === 'skip') {
      lead.skippedAt = new Date().toISOString();
      lead.updatedAt = lead.skippedAt;
      saveData();
      renderDmQueue(true);
    }
  }

  function initLeadLists() {
    document.getElementById('addLeadListBtn')?.addEventListener('click', addLeadList);
    document.getElementById('emptyAddLeadListBtn')?.addEventListener('click', addLeadList);
    document.getElementById('saveLeadListBtn')?.addEventListener('click', saveLeadList);
    document.getElementById('deleteLeadListBtn')?.addEventListener('click', deleteLeadList);
    document.getElementById('listImportBtn')?.addEventListener('click', importLeadsToList);
    document.getElementById('dmQueue')?.addEventListener('click', handleQueueAction);
    const select = document.getElementById('leadListSelect');
    if (select) select.addEventListener('change', () => { selectedListId = select.value; listEditorDirtyId = ''; renderLeadLists(); });
    ['listNameInput', 'listSignalInput', 'listAvatarInput', 'listOfferInput', 'listTargetInput', 'listOpenerInput'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', () => { if (selectedListId) listEditorDirtyId = selectedListId; });
    });
  }

  // --------------------------------------------------
  // Built-in AI (runs on the server; see lib/ai.js and AI-SETUP.md)
  // --------------------------------------------------
  let aiState = { checked: false, configured: false, usedToday: 0, dailyCap: 0 };
  const aiBusy = {};

  async function refreshAiStatus() {
    if (!syncEnabled() || backendAvailable !== true) {
      aiState = { checked: true, configured: false, usedToday: 0, dailyCap: 0 };
    } else {
      try {
        const res = await fetch(gmailUrl('/api/ai/status'), { headers: { Accept: 'application/json' }, cache: 'no-store' });
        const payload = await res.json().catch(() => null);
        aiState = res.ok && payload && payload.ok
          ? { checked: true, configured: !!payload.configured, usedToday: Number(payload.usedToday) || 0, dailyCap: Number(payload.dailyCap) || 0 }
          : { checked: true, configured: false, usedToday: 0, dailyCap: 0 };
      } catch (e) {
        aiState = { checked: true, configured: false, usedToday: 0, dailyCap: 0 };
      }
    }
    document.body.classList.toggle('ai-on', aiState.configured);
  }

  function aiOffMessage() {
    return syncEnabled()
      ? 'AI is not switched on for this server yet. Add a free GEMINI_API_KEY in your hosting settings (see AI-SETUP.md).'
      : 'Turn on sync with a workspace key to use the built-in AI.';
  }

  // Runs one AI task. Returns the text, or '' after showing why it failed.
  async function runAi(task, input, busyKey, button) {
    if (!aiState.configured) { showToast(aiOffMessage(), 'error'); return ''; }
    if (aiBusy[busyKey]) return '';
    aiBusy[busyKey] = true;
    const label = button ? button.textContent : '';
    if (button) { button.disabled = true; button.textContent = 'Writing...'; }
    try {
      const r = await gmailPost('/api/ai/run', { task, input });
      if (!r.ok) {
        showToast((r.payload && r.payload.error) || 'The AI could not help right now.', 'error');
        if (r.payload && r.payload.code === 'NOT_CONFIGURED') refreshAiStatus();
        return '';
      }
      aiState.usedToday = Number(r.payload.usedToday) || aiState.usedToday + 1;
      return String(r.payload.text || '').trim();
    } catch (e) {
      showToast('Could not reach the server for AI. Check your connection.', 'error');
      return '';
    } finally {
      aiBusy[busyKey] = false;
      if (button && button.isConnected) { button.disabled = false; button.textContent = label; }
    }
  }

  function lastMessageToLead(leadId) {
    return (data.outbox || []).filter((m) => m.leadId === leadId && m.status === 'sent')
      .sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)))[0] || null;
  }

  async function coachLeadReply() {
    const lead = data.leads.find((l) => l.id === selectedLeadId);
    const replyEl = document.getElementById('leadReplyInput');
    const outEl = document.getElementById('leadReplyOutput');
    const useBtn = document.getElementById('leadReplyUseBtn');
    if (!lead || !replyEl || !outEl) return;
    const reply = replyEl.value.trim();
    if (!reply) { showToast('Paste what they replied first.', 'error'); replyEl.focus(); return; }
    const list = (data.leadLists || []).find((l) => l.id === lead.listId) || {};
    const sent = lastMessageToLead(lead.id);
    const text = await runAi('reply', {
      avatar: list.avatar || '', offer: list.offer || '', name: lead.name || '',
      sent: sent ? sent.message : '', reply
    }, 'reply-' + lead.id, document.getElementById('leadReplyBtn'));
    if (!text) return;
    outEl.value = text;
    outEl.parentElement.style.display = '';
    if (useBtn) useBtn.style.display = '';
    const label = (text.split('\n')[0] || '').trim();
    if (/^not interested$/i.test(label)) showToast('They are not interested. Consider moving them to Lost.', 'success');
    else if (/^interested$/i.test(label)) showToast('Good sign. Reply soon while it is warm.', 'success');
  }

  function useCoachedReply() {
    const outEl = document.getElementById('leadReplyOutput');
    const text = outEl ? outEl.value.split('\n').slice(1).join('\n').trim() || outEl.value.trim() : '';
    if (!text) return;
    messageSelectedLead();
    const messageEl = document.getElementById('outboxMessageInput');
    if (messageEl) messageEl.value = text;
  }

  async function aiBriefForCampaign(button) {
    const c = selectedCampaign();
    if (!c) return;
    const val = (id) => (document.getElementById(id)?.value || '').trim();
    const text = await runAi('brief', {
      campaign: val('campaignNameInput') || c.name,
      type: campaignTypeMeta(val('campaignTypeInput') || c.type).label,
      brand: val('campaignBrandInput'),
      platforms: val('campaignPlatformsInput'),
      source: val('campaignSourceInput'),
      brief: val('campaignBriefInput')
    }, 'brief-' + c.id, button);
    if (!text) return;
    const briefEl = document.getElementById('campaignBriefInput');
    if (briefEl) briefEl.value = text;
    campaignEditorDirtyId = c.id;
    showToast('Brief drafted. Edit it, then Save campaign.', 'success');
  }

  async function aiCaptionForItem(itemId, button) {
    const c = selectedCampaign();
    const it = data.campaignItems.find((x) => x.id === itemId);
    if (!c || !it) return;
    const text = await runAi('caption', {
      campaign: c.name, brand: c.brand, platforms: c.platforms, rules: c.rules, brief: c.brief,
      title: it.title, person: it.person
    }, 'caption-' + it.id, button);
    if (!text) return;
    it.caption = text;
    it.updatedAt = new Date().toISOString();
    saveData();
    const box = document.getElementById('campaignItems');
    if (box) { box.dataset.campaignId = ''; renderCampaignItems(c); }
  }

  async function aiOpenerForQueueRow(lead, list, row, button) {
    if (!aiState.configured) {
      copyToClipboard(aiPromptFor(list, lead)).then((ok) => showToast(ok
        ? 'Built-in AI is not on yet, so a prompt was copied instead. Paste it into any AI tool.'
        : aiOffMessage(), ok ? 'success' : 'error'));
      return;
    }
    const text = await runAi('opener', {
      avatar: list.avatar, offer: list.offer, listSignal: list.signal,
      name: lead.name, role: lead.role, company: lead.company, platform: lead.platform,
      signal: lead.signal, detail: lead.detail,
      draft: row.querySelector('.dm-message')?.value || ''
    }, 'opener-' + lead.id, button);
    if (!text) return;
    const box = row.querySelector('.dm-message');
    if (box) box.value = text;
  }

  function initAi() {
    document.getElementById('leadReplyBtn')?.addEventListener('click', coachLeadReply);
    document.getElementById('leadReplyUseBtn')?.addEventListener('click', useCoachedReply);
    const briefBtn = document.getElementById('campaignBriefAiBtn');
    if (briefBtn) briefBtn.addEventListener('click', () => aiBriefForCampaign(briefBtn));
  }

  // --------------------------------------------------
  // Drafts
  // --------------------------------------------------
  function renderDraftsHeader() {
    const pill = document.getElementById('draftsClientPill');
    const hint = document.getElementById('promptVoiceHint');
    const active = getActiveClient();

    if (pill) {
      pill.textContent = active ? active.name : 'No client selected';
      pill.classList.toggle('muted', !active);
    }

    if (hint) {
      if (!active) {
        hint.textContent = 'Select a client to include their voice profile.';
      } else if (active.voiceProfile && active.voiceProfile.trim()) {
        hint.textContent = `Using "${active.name}" voice profile (${countWords(active.voiceProfile)} words).`;
      } else {
        hint.textContent = `"${active.name}" has no voice profile yet. Add one in the Clients tab for better results.`;
      }
    }
  }

  function buildPrompt() {
    const notesEl = document.getElementById('promptNotes');
    const outputEl = document.getElementById('promptOutput');
    const notes = (notesEl ? notesEl.value : '').trim();

    if (!notes) {
      showToast('Add some rough notes first.', 'error');
      if (notesEl) notesEl.focus();
      return;
    }

    const active = getActiveClient();
    if (!active) {
      const go = window.confirm('No active client is selected. Build the prompt without a voice profile?');
      if (!go) return;
    }

    const voice = active && active.voiceProfile ? active.voiceProfile.trim() : '';
    const clientName = active ? active.name : 'the client';

    let prompt = '';
    prompt += `You are writing social media posts for ${clientName}.\n\n`;

    if (active && (active.clientType || active.platform || active.goal || active.tone)) {
      prompt += `## Client context\n`;
      if (active.clientType) prompt += `- Client type: ${active.clientType}\n`;
      if (active.platform) prompt += `- Platform: ${active.platform}\n`;
      if (active.goal) prompt += `- Goal: ${active.goal}\n`;
      if (active.tone) prompt += `- Tone: ${active.tone}\n`;
      prompt += `\n`;
    }

    if (voice) {
      prompt += `## Voice profile and past posts (match this voice closely)\n`;
      prompt += `Study the tone, rhythm, vocabulary, sentence length, formatting, and point of view in the examples below. Write like the same person.\n\n`;
      prompt += `${voice}\n\n`;
    } else {
      prompt += `## Voice profile\n`;
      prompt += `(No saved voice profile was provided. Use a clear, human, direct tone.)\n\n`;
    }

    prompt += `## My rough notes for this batch\n`;
    prompt += `${notes}\n\n`;

    prompt += `## Your task\n`;
    prompt += `Write 7 social media posts based on my notes above, in the same voice as the profile.\n\n`;
    prompt += `Rules:\n`;
    prompt += `- Match the voice, tone, and style from the voice profile.\n`;
    prompt += `- Each post should stand on its own.\n`;
    prompt += `- Keep the writing clear and specific. Avoid generic filler.\n`;
    prompt += `- Vary the hooks and angles across the 7 posts.\n`;
    prompt += `- Do not use hashtags unless the voice profile clearly uses them.\n`;
    prompt += `- Return exactly 7 posts.\n`;
    prompt += `- Separate each post with a line containing only: ---\n`;
    prompt += `- Do not add labels like "Post 1" unless necessary; just the posts.\n`;

    if (outputEl) {
      outputEl.value = prompt;
      outputEl.focus();
      outputEl.select();
    }

    // Save notes for convenience.
    if (data.promptNotes !== notes) {
      data.promptNotes = notes;
      data.promptNotesUpdatedAt = new Date().toISOString();
    }
    saveData();
    showToast('Prompt built. Copy it into your AI tool.', 'success');
  }

  function copyPrompt() {
    const outputEl = document.getElementById('promptOutput');
    const text = outputEl ? outputEl.value : '';
    if (!text.trim()) {
      showToast('Build a prompt first.', 'error');
      return;
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        showToast('Prompt copied to clipboard.', 'success');
      }).catch(() => {
        fallbackCopy(text, 'Prompt copied to clipboard.');
      });
    } else {
      fallbackCopy(text, 'Prompt copied to clipboard.');
    }
  }

  function fallbackCopy(text, successMessage) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand('copy');
      showToast(successMessage || 'Copied to clipboard.', 'success');
    } catch (_) {
      showToast('Could not copy automatically. Select the text and copy it manually.', 'error');
    }
    document.body.removeChild(ta);
  }

  function splitDraftsFromText(text) {
    const raw = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!raw) return [];

    // Split on lines that are just --- (with optional spaces)
    let parts = raw.split(/\n\s*---+\s*\n/g).map(s => s.trim()).filter(Boolean);

    // If that didn't produce multiple parts, try numbered posts (e.g. "Post 1:" or "1.")
    if (parts.length <= 1) {
      const numbered = raw.split(/\n(?=(?:Post\s*\d+|#\s*\d+|\d+[.)])\s*[:\-]?\s*)/i).map(s => s.trim()).filter(Boolean);
      if (numbered.length > 1) parts = numbered;
    }

    // If still one block, split on double blank lines.
    if (parts.length <= 1) {
      const byBlank = raw.split(/\n{2,}/g).map(s => s.trim()).filter(Boolean);
      if (byBlank.length > 1) parts = byBlank;
    }

    // Clean common leading labels like "Post 1:" or "1."
    parts = parts.map(p => p.replace(/^(?:Post\s*\d+\s*[:.\-]\s*|#\d+\s*[:.\-]\s*|\d+[.)]\s*)/i, '').trim()).filter(Boolean);

    return parts;
  }

  function saveDraftsFromResults() {
    const input = document.getElementById('draftResultsInput');
    const text = input ? input.value : '';
    const parts = splitDraftsFromText(text);

    if (parts.length === 0) {
      showToast('Paste some generated posts first.', 'error');
      if (input) input.focus();
      return;
    }

    const active = getActiveClient();
    const now = new Date().toISOString();
    const newDrafts = parts.map((content) => ({
      id: uid(),
      clientId: active ? active.id : '',
      content,
      status: 'review',
      scheduledDate: '',
      createdAt: now,
      updatedAt: now
    }));

    // Add newest batch at the top.
    data.drafts = [...newDrafts, ...data.drafts];
    saveData();
    renderDraftsList();

    if (input) input.value = '';
    showToast(`${newDrafts.length} draft${newDrafts.length === 1 ? '' : 's'} saved.`, 'success');
  }

  function updateDraftStatus(id, status) {
    const draft = data.drafts.find((d) => d.id === id);
    if (!draft) return;
    draft.status = status;
    draft.updatedAt = new Date().toISOString();
    saveData();
    renderDraftsList();
  }

  function updateDraftSchedule(id, dateValue) {
    const draft = data.drafts.find((d) => d.id === id);
    if (!draft) return;
    draft.scheduledDate = dateValue || '';
    draft.updatedAt = new Date().toISOString();
    saveData();
    showSaveStatus('Schedule saved');
  }

  function deleteDraft(id) {
    const draft = data.drafts.find((d) => d.id === id);
    if (!draft) return;
    const ok = window.confirm('Delete this draft?');
    if (!ok) return;
    data.drafts = data.drafts.filter((d) => d.id !== id);
    recordDeletion(id);
    saveData();
    renderDraftsList();
    showToast('Draft deleted.', 'success');
  }

  function editDraftContent(id) {
    const draft = data.drafts.find((d) => d.id === id);
    if (!draft) return;
    const next = window.prompt('Edit draft text:', draft.content);
    if (next === null) return;
    const trimmed = next.trim();
    if (!trimmed) {
      showToast('Draft cannot be empty.', 'error');
      return;
    }
    draft.content = trimmed;
    draft.updatedAt = new Date().toISOString();
    if (draft.status === 'review') draft.status = 'edit';
    saveData();
    renderDraftsList();
    showToast('Draft updated.', 'success');
  }

  function copyDraftContent(id) {
    const draft = data.drafts.find((d) => d.id === id);
    if (!draft) return;
    const text = draft.content || '';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast('Draft copied.', 'success')).catch(() => fallbackCopy(text, 'Draft copied.'));
    } else {
      fallbackCopy(text, 'Draft copied.');
    }
  }

  function getDraftClientName(clientId) {
    if (!clientId) return 'No client';
    const client = data.clients.find((c) => c.id === clientId);
    return client ? client.name : 'Unknown client';
  }

  function renderDraftsList() {
    const container = document.getElementById('draftsList');
    const filterEl = document.getElementById('draftStatusFilter');
    if (!container) return;

    const filter = filterEl ? filterEl.value : 'all';
    let drafts = data.drafts.slice();
    if (filter !== 'all') {
      drafts = drafts.filter((d) => d.status === filter);
    }

    if (drafts.length === 0) {
      const msg = filter === 'all'
        ? 'No drafts yet. Build a prompt, generate posts, then paste them here.'
        : 'No drafts match this filter.';
      container.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">Nothing here</p>
          <p>${escapeHtml(msg)}</p>
        </div>`;
      return;
    }

    container.innerHTML = drafts.map((draft, index) => {
      const statusLabel = { review: 'Needs review', keep: 'Keep', edit: 'Edit', skip: 'Skip' }[draft.status] || 'Needs review';
      const statusClass = { review: 'status-review', keep: 'status-keep', edit: 'status-edit', skip: 'status-skip' }[draft.status] || 'status-review';
      const clientName = getDraftClientName(draft.clientId);
      const created = formatDisplayDate((draft.createdAt || '').slice(0, 10));
      const number = drafts.length - index; // visual numbering within current view
      return `
        <article class="draft-card" data-draft-id="${escapeHtml(draft.id)}">
          <div class="draft-card-top">
            <div class="draft-card-meta">
              <span class="draft-index">Draft ${number}</span>
              <span class="status-badge ${statusClass}">${escapeHtml(statusLabel)}</span>
              <span class="draft-date">${escapeHtml(clientName)}${created ? ' · ' + escapeHtml(created) : ''}</span>
            </div>
            <div>
              <select class="select draft-status-select" data-action="status" data-id="${escapeHtml(draft.id)}">
                <option value="review" ${draft.status === 'review' ? 'selected' : ''}>Needs review</option>
                <option value="keep" ${draft.status === 'keep' ? 'selected' : ''}>Keep</option>
                <option value="edit" ${draft.status === 'edit' ? 'selected' : ''}>Edit</option>
                <option value="skip" ${draft.status === 'skip' ? 'selected' : ''}>Skip</option>
              </select>
            </div>
          </div>
          <p class="draft-text">${escapeHtml(draft.content)}</p>
          ${renderDraftPostingHtml(draft)}
          <div class="draft-footer">
            <div class="draft-schedule">
              <label for="sched-${escapeHtml(draft.id)}">Schedule date</label>
              <input class="input input-date" type="date" id="sched-${escapeHtml(draft.id)}" data-action="schedule" data-id="${escapeHtml(draft.id)}" value="${escapeHtml(draft.scheduledDate || '')}">
            </div>
            <div class="draft-actions">
              <button class="btn btn-ghost btn-sm" type="button" data-action="copy" data-id="${escapeHtml(draft.id)}">Copy</button>
              <button class="btn btn-ghost btn-sm" type="button" data-action="edit" data-id="${escapeHtml(draft.id)}">Edit text</button>
              <button class="btn btn-ghost btn-sm" type="button" data-action="delete" data-id="${escapeHtml(draft.id)}">Delete</button>
            </div>
          </div>
        </article>`;
    }).join('');

    container.querySelectorAll('[data-action="status"]').forEach((el) => {
      el.addEventListener('change', (e) => {
        updateDraftStatus(e.target.getAttribute('data-id'), e.target.value);
      });
    });
    container.querySelectorAll('[data-action="schedule"]').forEach((el) => {
      el.addEventListener('change', (e) => {
        updateDraftSchedule(e.target.getAttribute('data-id'), e.target.value);
      });
    });
    container.querySelectorAll('[data-action="copy"]').forEach((el) => {
      el.addEventListener('click', () => copyDraftContent(el.getAttribute('data-id')));
    });
    container.querySelectorAll('[data-action="edit"]').forEach((el) => {
      el.addEventListener('click', () => editDraftContent(el.getAttribute('data-id')));
    });
    container.querySelectorAll('[data-action="delete"]').forEach((el) => {
      el.addEventListener('click', () => deleteDraft(el.getAttribute('data-id')));
    });
    wireDraftPosting(container);

    staggerChildren(container, 55);
  }

  function initDrafts() {
    const buildBtn = document.getElementById('buildPromptBtn');
    const copyBtn = document.getElementById('copyPromptBtn');
    const saveBtn = document.getElementById('saveDraftsBtn');
    const clearBtn = document.getElementById('clearResultsBtn');
    const filterEl = document.getElementById('draftStatusFilter');
    const notesEl = document.getElementById('promptNotes');

    if (buildBtn) buildBtn.addEventListener('click', buildPrompt);
    if (copyBtn) copyBtn.addEventListener('click', copyPrompt);
    if (saveBtn) saveBtn.addEventListener('click', saveDraftsFromResults);
    if (clearBtn) clearBtn.addEventListener('click', () => {
      const input = document.getElementById('draftResultsInput');
      if (input) input.value = '';
    });
    if (filterEl) filterEl.addEventListener('change', renderDraftsList);

    // Restore last notes.
    if (notesEl && data.promptNotes) {
      notesEl.value = data.promptNotes;
    }
  }

  // --------------------------------------------------
  // Export / Import
  // --------------------------------------------------
  function exportData() {
    const payload = JSON.stringify(data, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `posterix-backup-${todayISO()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Exported your Posterix data as a JSON file.', 'success');
  }

  function importData(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(String(e.target.result || ''));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Invalid file format.');
        }
        const knownKeys = ['leads', 'voicePosts', 'drafts', 'promptNotes', 'version', 'clients', 'activeClientId', 'accounts', 'outbox', 'activeAccountId', 'templates', 'campaigns', 'campaignItems', 'leadLists'];
        const hasKnownKey = knownKeys.some((k) => Object.prototype.hasOwnProperty.call(parsed, k));
        if (!hasKnownKey) throw new Error('Not a Posterix backup.');

        const confirmed = window.confirm(syncEnabled()
          ? 'Import this backup? Its items will be added to this workspace. Newer versions of the same items are kept.'
          : 'Import this backup? This will replace the data currently saved in this browser.');
        if (!confirmed) return;

        data = normalizeData(parsed);
        selectedClientId = data.activeClientId || (data.clients[0] ? data.clients[0].id : '');
        saveData();
        renderAll();
        // also restore notes field
        const notesEl = document.getElementById('promptNotes');
        if (notesEl) notesEl.value = data.promptNotes || '';
        showToast('Import complete. Your data has been restored.', 'success');
      } catch (err) {
        console.error('Posterix: import failed', err);
        showToast('Could not import that file. Please choose a valid Posterix JSON backup.', 'error');
      } finally {
        const input = document.getElementById('importInput');
        if (input) input.value = '';
      }
    };
    reader.onerror = () => {
      showToast('Could not read the selected file.', 'error');
      const input = document.getElementById('importInput');
      if (input) input.value = '';
    };
    reader.readAsText(file);
  }

  function wireGoTabButtons(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-go-tab]').forEach((btn) => {
      if (btn._goTabBound) return;
      btn._goTabBound = true;
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-go-tab');
        if (tab && initTabs.activate) initTabs.activate(tab);
      });
    });
  }

  function initDataActions() {
    const exportBtn = document.getElementById('exportBtn');
    const importBtn = document.getElementById('importBtn');
    const importInput = document.getElementById('importInput');
    const openAccountsBtn = document.getElementById('openAccountsBtn');
    if (exportBtn) exportBtn.addEventListener('click', exportData);
    if (importBtn && importInput) {
      importBtn.addEventListener('click', () => importInput.click());
      importInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        importData(file);
      });
    }
    if (openAccountsBtn) openAccountsBtn.addEventListener('click', () => { if (initTabs.activate) initTabs.activate('accounts'); });
    wireGoTabButtons(document);
  }

  // --------------------------------------------------
  // Accounts: sign-in, and which workspaces this person belongs to
  // --------------------------------------------------
  let account = { checked: false, required: false, google: false, email: false, user: null, workspaces: [] };

  function accountMode() {
    return !!account.user;
  }

  async function apiJson(route, options) {
    const opts = options || {};
    const init = { method: opts.method || 'GET', headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (opts.body !== undefined) {
      init.method = opts.method || 'POST';
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    try {
      const res = await fetch(getSyncBase() + route, init);
      const payload = await res.json().catch(() => ({}));
      return { ok: res.ok && payload.ok !== false, status: res.status, payload };
    } catch (e) {
      return { ok: false, status: 0, payload: { error: 'Could not reach Posterix. Check your connection.' } };
    }
  }

  async function loadAccount() {
    const r = await apiJson('/api/auth/me');
    if (!r.ok) { account.checked = true; return account; }
    const auth = r.payload.auth || {};
    account = {
      checked: true,
      required: !!auth.required,
      google: !!auth.google,
      email: !!auth.email,
      user: r.payload.user || null,
      workspaces: Array.isArray(r.payload.workspaces) ? r.payload.workspaces : []
    };
    return account;
  }

  function currentReturnUrl() {
    const join = new URLSearchParams(location.search).get('join');
    return location.pathname + (join ? '?join=' + encodeURIComponent(join) : '');
  }

  function setAuthStatus(text, tone) {
    const el = document.getElementById('authStatus');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'auth-status' + (tone ? ' is-' + tone : '');
  }

  function showAuthGate(message, tone) {
    const gate = document.getElementById('authGate');
    if (!gate) return;
    const google = document.getElementById('authGoogleBtn');
    const form = document.getElementById('authEmailForm');
    const or = document.getElementById('authOr');
    const none = document.getElementById('authNone');
    const sub = document.getElementById('authSub');
    if (google) {
      google.hidden = !account.google;
      google.href = getSyncBase() + '/api/auth/google?return=' + encodeURIComponent(currentReturnUrl());
    }
    if (form) form.hidden = !account.email;
    if (or) or.hidden = !(account.google && account.email);
    if (none) none.hidden = account.google || account.email;
    if (sub && new URLSearchParams(location.search).get('join')) sub.textContent = 'Sign in to join your team\u2019s workspace.';
    setAuthStatus(message || '', tone);
    gate.classList.add('is-open');
    document.documentElement.style.overflow = 'hidden';
    const first = account.google ? google : document.getElementById('authEmailInput');
    if (first) window.setTimeout(() => { try { first.focus(); } catch (e) { /* ignore */ } }, 60);
  }

  function initAuthGate() {
    const form = document.getElementById('authEmailForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('authEmailInput');
      const btn = document.getElementById('authEmailBtn');
      const email = (input ? input.value : '').trim();
      if (!email) return;
      if (btn) btn.disabled = true;
      setAuthStatus('Sending your link...', '');
      const r = await apiJson('/api/auth/email', { body: { email, return: currentReturnUrl() } });
      if (btn) btn.disabled = false;
      if (!r.ok) { setAuthStatus(r.payload.error || 'Could not send the link. Try again.', 'error'); return; }
      if (r.payload.devLink) {
        const el = document.getElementById('authStatus');
        el.className = 'auth-status is-ok';
        el.innerHTML = 'Test mode: <a id="authDevLink" href="' + escapeHtml(r.payload.devLink) + '">open your sign-in link</a>.';
        return;
      }
      setAuthStatus('Check ' + email + ' for your sign-in link. It works once, for 15 minutes.', 'ok');
    });
  }

  function handleSignInReturn() {
    const params = new URLSearchParams(location.search);
    const result = params.get('signin');
    if (!result) return '';
    params.delete('signin');
    const qs = params.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) { /* ignore */ }
    return result;
  }

  const SIGNIN_MESSAGES = {
    expired: 'That sign-in took too long. Please try again.',
    cancelled: 'Sign-in was cancelled.',
    unverified: 'Google has not verified that email address yet.',
    error: 'Sign-in did not work. Please try again.'
  };

  function localWorkspaceHasData(key) {
    try {
      const raw = localStorage.getItem(WORKSPACE_DATA_PREFIX + key);
      if (!raw) return false;
      const d = normalizeData(JSON.parse(raw));
      return !!(d.clients.length || d.drafts.length || d.leads.length || d.accounts.length || d.outbox.length || d.promptNotes);
    } catch (e) { return false; }
  }

  // Make this device's workspace list match the account's. Workspaces made on
  // this device before logins existed are registered to the account, so
  // nothing is lost when logins are switched on.
  async function adoptAccountWorkspaces() {
    const server = account.workspaces.slice();
    const known = new Set(server.map((w) => w.key));
    let refused = 0;
    for (const w of (settings.workspaces || []).slice()) {
      if (known.has(w.key)) continue;
      const isCurrent = w.key === settings.workspaceKey;
      const hasData = isCurrent ? hasLocalContent() : localWorkspaceHasData(w.key);
      // A new device makes an empty workspace on first open. If the account
      // already has workspaces, use those instead.
      if (!hasData && server.length) continue;
      const r = await apiJson('/api/workspaces/claim', { body: { key: w.key, name: w.name, kind: w.kind } });
      if (r.ok && r.payload.workspace) { server.push(r.payload.workspace); known.add(w.key); }
      else if (r.payload.code === 'OWNED') refused += 1;
    }
    if (!server.length) {
      const r = await apiJson('/api/workspaces/create', { body: { name: 'My workspace', kind: 'solo' } });
      if (r.ok && r.payload.workspace) server.push(r.payload.workspace);
    }
    const old = settings.workspaces || [];
    settings.workspaces = server.map((w) => {
      const prev = old.find((x) => x.key === w.key);
      return { key: w.key, name: w.name, kind: w.kind, role: w.role, memberCount: w.memberCount, pending: !!(prev && prev.pending) };
    });
    account.workspaces = server;
    saveSettings();
    if (refused) showToast(refused === 1 ? 'One workspace on this device belongs to someone else, so it was hidden. Ask its owner for an invite link.' : refused + ' workspaces on this device belong to someone else, so they were hidden.', 'error');
    if (!findWorkspace(settings.workspaceKey) && settings.workspaces.length) {
      // switchWorkspace keeps this device's copy saved under its old key.
      await switchWorkspace(settings.workspaces[0].key);
    }
  }

  function inviteCodeFrom(text) {
    const raw = String(text || '').trim();
    try {
      const u = new URL(raw);
      const join = u.searchParams.get('join');
      if (join) return join.trim();
    } catch (e) { /* not a link */ }
    const m = raw.match(/[a-f0-9]{24}/);
    return m ? m[0] : '';
  }

  async function joinWithCode(code) {
    const r = await apiJson('/api/workspaces/join', { body: { code } });
    if (!r.ok || !r.payload.workspace) { showToast(r.payload.error || 'Could not join that workspace.', 'error'); return false; }
    const w = r.payload.workspace;
    if (!findWorkspace(w.key)) addWorkspaceEntry(w.key, w.name, w.kind);
    const entry = findWorkspace(w.key);
    entry.role = w.role; entry.memberCount = w.memberCount; entry.name = w.name;
    saveSettings();
    await switchWorkspace(w.key);
    renderWorkspaces();
    showToast('You joined "' + w.name + '".', 'success');
    return true;
  }

  async function handleJoinLink() {
    const params = new URLSearchParams(location.search);
    const code = params.get('join');
    if (!code) return;
    params.delete('join');
    const qs = params.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) { /* ignore */ }
    await joinWithCode(code);
  }

  async function signOut() {
    if (localDirty && syncEnabled()) await syncNow(true);
    if (localDirty && !window.confirm('Some changes on this device have not reached the server yet. Sign out anyway and lose them?')) return;
    await apiJson('/api/auth/logout', { body: {} });
    // Your work lives in your account. Clear this device's copy so the next person can't see it.
    try {
      Object.keys(localStorage).forEach((k) => {
        if (k === STORAGE_KEY || k === PENDING_PUSH_KEY || k.indexOf(WORKSPACE_DATA_PREFIX) === 0) localStorage.removeItem(k);
      });
    } catch (e) { /* ignore */ }
    settings.workspaces = [];
    settings.workspaceKey = '';
    saveSettings();
    location.replace(location.pathname);
  }

  async function renderMembers() {
    const block = document.getElementById('membersBlock');
    const list = document.getElementById('memberList');
    const reset = document.getElementById('resetInviteBtn');
    if (!block || !list) return;
    const w = findWorkspace(settings.workspaceKey);
    if (!accountMode() || !w || w.kind !== 'team') { block.hidden = true; return; }
    const key = settings.workspaceKey;
    const r = await apiJson('/api/workspaces/members?key=' + encodeURIComponent(key));
    if (key !== settings.workspaceKey) return;
    if (!r.ok) { block.hidden = true; return; }
    block.hidden = false;
    const canManage = !!r.payload.canManage;
    if (reset) reset.hidden = !canManage;
    list.innerHTML = (r.payload.members || []).map((m) =>
      `<li><span class="account-avatar" aria-hidden="true">${escapeHtml((m.name || m.email || '?').charAt(0).toUpperCase())}</span>` +
      `<span class="member-name">${escapeHtml(m.name ? m.name + ' \u00b7 ' + m.email : m.email)}${m.you ? ' (you)' : ''}</span>` +
      `<span class="member-role">${m.role === 'owner' ? 'Owner' : 'Member'}</span>` +
      (canManage && !m.you ? `<button class="btn btn-ghost" type="button" data-remove-member="${escapeHtml(m.id)}" data-member-label="${escapeHtml(m.email)}">Remove</button>` : '') +
      '</li>').join('');
  }

  function renderAccount() {
    const on = accountMode();
    const bar = document.getElementById('accountBar');
    const legacy = document.getElementById('legacySyncFields');
    const hint = document.getElementById('legacySyncHint');
    const saveBtn = document.getElementById('saveSyncSettingsBtn');
    const copyBtn = document.getElementById('copySyncKeyBtn');
    if (bar) bar.hidden = !on;
    if (legacy) legacy.hidden = on;
    if (saveBtn) saveBtn.hidden = on;
    if (hint) hint.textContent = on
      ? 'Everything in your workspaces syncs to your account, so it is the same on your phone and laptop. Team workspaces are shared only with the people you invite.'
      : 'Sync works when Posterix is hosted with the included server, or when you run node server.js in this folder. Enter the same invite code on your phone and laptop.';
    if (copyBtn) copyBtn.textContent = on ? 'Copy invite link' : 'Copy invite code';
    if (!on) return;
    const u = account.user;
    const emailEl = document.getElementById('accountEmail');
    const roleEl = document.getElementById('accountRole');
    const avatar = document.getElementById('accountAvatar');
    if (emailEl) emailEl.textContent = u.name ? u.name + ' \u00b7 ' + u.email : u.email;
    const w = findWorkspace(settings.workspaceKey);
    if (roleEl) roleEl.textContent = w ? (w.kind === 'team' ? (w.role === 'owner' ? 'You own this team workspace' : 'Member of this team workspace') : 'Your private workspace') : '';
    if (avatar) {
      if (u.picture) avatar.innerHTML = '<img src="' + escapeHtml(u.picture) + '" alt="" referrerpolicy="no-referrer">';
      else avatar.textContent = (u.name || u.email || '?').charAt(0).toUpperCase();
    }
    renderMembers();
  }

  async function copyInviteLink() {
    const w = findWorkspace(settings.workspaceKey);
    if (!w || w.kind !== 'team') { showToast('This is your private workspace. Create a team workspace to invite people.', 'error'); return; }
    const r = await apiJson('/api/workspaces/invite?key=' + encodeURIComponent(settings.workspaceKey), { body: {} });
    if (!r.ok) { showToast(r.payload.error || 'Could not make an invite link.', 'error'); return; }
    copyText(r.payload.link, 'Invite link copied. Whoever opens it and signs in joins this workspace.');
  }

  function initAccountUI() {
    const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    bind('signOutBtn', signOut);
    bind('resetInviteBtn', async () => {
      if (!window.confirm('Reset the invite link? The old link stops working. People already in the workspace stay.')) return;
      const r = await apiJson('/api/workspaces/invite?key=' + encodeURIComponent(settings.workspaceKey), { body: { reset: true } });
      if (!r.ok) { showToast(r.payload.error || 'Could not reset the link.', 'error'); return; }
      copyText(r.payload.link, 'New invite link copied. The old one no longer works.');
    });
    const list = document.getElementById('memberList');
    if (list) list.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-remove-member]');
      if (!btn) return;
      if (!window.confirm('Remove ' + btn.dataset.memberLabel + ' from this workspace? They lose access straight away.')) return;
      const r = await apiJson('/api/workspaces/remove?key=' + encodeURIComponent(settings.workspaceKey), { body: { userId: btn.dataset.removeMember } });
      if (!r.ok) { showToast(r.payload.error || 'Could not remove them.', 'error'); return; }
      showToast('Removed ' + btn.dataset.memberLabel + '.', 'success');
      renderMembers();
    });
  }

  // Start-up: check sign-in before syncing anything.
  async function startApp() {
    initAuthGate();
    initAccountUI();
    const signin = handleSignInReturn();
    if (getSyncBase()) {
      await detectBackend();
      if (backendAvailable) await loadAccount();
    }
    if (account.required && !account.user) {
      showAuthGate(SIGNIN_MESSAGES[signin] || '', SIGNIN_MESSAGES[signin] ? 'error' : '');
      return;
    }
    if (account.user) {
      await adoptAccountWorkspaces();
      renderWorkspaces();
      if (signin === 'ok') showToast('Signed in as ' + account.user.email + '.', 'success');
    }
    renderAccount();
    await startSyncLoop();
    afterSyncStart();
    if (account.user) await handleJoinLink();
  }

  // --------------------------------------------------
  // Workspaces: a private one for each person, plus any team ones they join
  // --------------------------------------------------
  const WORKSPACE_DATA_PREFIX = 'posterix_data@';

  function ensureWorkspaces() {
    if (!Array.isArray(settings.workspaces)) settings.workspaces = [];
    settings.workspaces = settings.workspaces.filter((w) => w && typeof w.key === 'string' && w.key);
    if (!settings.workspaceKey) settings.workspaceKey = randomWorkspaceKey();
    if (!findWorkspace(settings.workspaceKey)) {
      const first = settings.workspaces.length === 0;
      addWorkspaceEntry(settings.workspaceKey, first ? 'My workspace' : 'Team workspace', first ? 'solo' : 'team');
    }
    saveSettings();
  }

  function findWorkspace(key) {
    return (settings.workspaces || []).find((w) => w.key === key) || null;
  }

  function addWorkspaceEntry(key, name, kind) {
    if (!Array.isArray(settings.workspaces)) settings.workspaces = [];
    const entry = { key, name: name || 'Workspace', kind: kind === 'solo' ? 'solo' : 'team' };
    settings.workspaces.push(entry);
    saveSettings();
    return entry;
  }

  function workspaceName(key) {
    const w = findWorkspace(key);
    return w ? w.name : 'Workspace';
  }

  function workspaceLabel(w) {
    return w.name + (w.kind === 'solo' ? ' (just you)' : ' (team)');
  }

  async function switchWorkspace(key, options) {
    const opts = options || {};
    const oldKey = settings.workspaceKey;
    if (!key || key === oldKey) return;
    // Send anything not yet synced before leaving this workspace.
    if (syncEnabled()) await syncNow(true);
    const oldEntry = findWorkspace(oldKey);
    if (oldEntry) oldEntry.pending = localDirty;
    try { localStorage.setItem(WORKSPACE_DATA_PREFIX + oldKey, JSON.stringify(data)); } catch (e) { /* ignore */ }

    const carried = opts.copyItems ? data : null;
    let next = null;
    try {
      const raw = localStorage.getItem(WORKSPACE_DATA_PREFIX + key);
      next = raw ? normalizeData(JSON.parse(raw)) : null;
    } catch (e) { next = null; }
    data = next || defaultData();
    if (carried) {
      // Fresh copies with new ids, so the original workspace is untouched.
      const now = new Date().toISOString();
      const idMap = {};
      const copy = (item) => { const id = uid(); idMap[item.id] = id; return { ...item, id, updatedAt: now }; };
      data.clients = data.clients.concat(carried.clients.map(copy));
      data.accounts = data.accounts.concat(carried.accounts.map(copy));
      data.leads = data.leads.concat(carried.leads.map(copy));
      data.drafts = carried.drafts.map((d) => ({ ...copy(d), clientId: idMap[d.clientId] || d.clientId })).concat(data.drafts);
      data.outbox = carried.outbox.map((m) => ({ ...copy(m), accountId: idMap[m.accountId] || m.accountId })).concat(data.outbox);
      data.activeClientId = idMap[carried.activeClientId] || data.activeClientId;
      data.activeAccountId = idMap[carried.activeAccountId] || data.activeAccountId;
      data = normalizeData(data);
    }
    const newEntry = findWorkspace(key);
    settings.workspaceKey = key;
    saveSettings();
    setPendingPush(!!carried || !!(newEntry && newEntry.pending));
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }

    selectedClientId = data.activeClientId || '';
    selectedLeadId = '';
    clientEditorDirtyId = '';
    leadEditorDirtyId = '';
    lastKnownApprovedIds = new Set(data.outbox.filter((m) => m.status === 'approved').map((m) => m.id));
    closeOutboxComposer();
    const keyEl = document.getElementById('syncWorkspaceInput');
    if (keyEl) keyEl.value = key;
    const notesEl = document.getElementById('promptNotes');
    if (notesEl) notesEl.value = data.promptNotes || '';
    const outputEl = document.getElementById('promptOutput');
    if (outputEl) outputEl.value = '';
    renderAll();
    renderWorkspaces();
    await startSyncLoop();
    afterSyncStart();
  }

  async function createTeamWorkspace() {
    const name = window.prompt('Name your team workspace:', 'Team');
    if (name === null) return;
    const key = 'team-' + randomWorkspaceKey().replace(/^posterix-/, '');
    const current = findWorkspace(settings.workspaceKey);
    let copyItems = false;
    if (hasLocalContent()) {
      copyItems = window.confirm('Copy the ' + localItemCount() + ' item(s) from "' + (current ? current.name : 'this workspace') +
        '" into the new team workspace?\n\nOK = copy them. Cancel = start empty.\nEither way, "' + (current ? current.name : 'this workspace') + '" stays as it is.');
    }
    let teamKey = key;
    let teamName = name.trim() || 'Team';
    if (accountMode()) {
      const r = await apiJson('/api/workspaces/create', { body: { name: teamName, kind: 'team' } });
      if (!r.ok || !r.payload.workspace) { showToast(r.payload.error || 'Could not create the workspace.', 'error'); return; }
      teamKey = r.payload.workspace.key;
      teamName = r.payload.workspace.name;
    }
    const entry = addWorkspaceEntry(teamKey, teamName, 'team');
    if (accountMode()) { entry.role = 'owner'; entry.memberCount = 1; saveSettings(); }
    await switchWorkspace(teamKey, { copyItems });
    showToast(accountMode() ? 'Team workspace created. Press Copy invite link and send it to your team.' : 'Team workspace created. Copy the invite code and send it to your team.', 'success');
  }

  async function joinTeamWorkspace() {
    if (accountMode()) {
      const link = window.prompt('Paste the invite link your teammate shared:');
      if (link === null) return;
      const invite = inviteCodeFrom(link);
      if (!invite) { showToast('That invite link does not look right.', 'error'); return; }
      await joinWithCode(invite);
      return;
    }
    const code = window.prompt('Paste the invite code your teammate shared:');
    if (code === null) return;
    const key = sanitizeWorkspaceKey(code);
    if (key.length < 3) { showToast('That invite code does not look right.', 'error'); return; }
    if (!findWorkspace(key)) {
      const name = window.prompt('What should this workspace be called on your device?', 'Team');
      if (name === null) return;
      addWorkspaceEntry(key, name.trim() || 'Team', 'team');
    }
    await switchWorkspace(key);
    showToast('Joined "' + workspaceName(key) + '".', 'success');
  }

  async function renameWorkspace() {
    const w = findWorkspace(settings.workspaceKey);
    if (!w) return;
    if (accountMode() && w.role !== 'owner') { showToast('Only the owner can rename this workspace.', 'error'); return; }
    const name = window.prompt(accountMode() ? 'Rename this workspace:' : 'Rename this workspace (only on this device):', w.name);
    if (name === null || !name.trim()) return;
    if (accountMode()) {
      const r = await apiJson('/api/workspaces/rename?key=' + encodeURIComponent(w.key), { body: { name: name.trim() } });
      if (!r.ok) { showToast(r.payload.error || 'Could not rename it.', 'error'); return; }
    }
    w.name = name.trim();
    saveSettings();
    renderWorkspaces();
    showToast('Workspace renamed.', 'success');
  }

  async function leaveWorkspace() {
    const w = findWorkspace(settings.workspaceKey);
    const others = (settings.workspaces || []).filter((x) => x.key !== settings.workspaceKey);
    if (!w || !others.length) { showToast('This is your only workspace, so it cannot be removed.', 'error'); return; }
    if (accountMode()) {
      const sure = window.confirm(w.kind === 'team' && w.role !== 'owner'
        ? 'Leave "' + w.name + '"? You lose access until someone invites you again. The team keeps its items.'
        : 'Remove "' + w.name + '" from your account? Its items stay saved, but it will no longer show up for you.');
      if (!sure) return;
      const r = await apiJson('/api/workspaces/leave?key=' + encodeURIComponent(w.key), { body: {} });
      if (!r.ok) { showToast(r.payload.error || 'Could not leave this workspace.', 'error'); return; }
      const goneKey = w.key;
      await switchWorkspace(others[0].key);
      settings.workspaces = settings.workspaces.filter((x) => x.key !== goneKey);
      saveSettings();
      try { localStorage.removeItem(WORKSPACE_DATA_PREFIX + goneKey); } catch (e) { /* ignore */ }
      renderWorkspaces();
      showToast('Left "' + w.name + '".', 'success');
      return;
    }
    const ok = window.confirm('Remove "' + w.name + '" from this device?\n\n' +
      (w.kind === 'team' ? 'Your team keeps all its items. You can join again with the invite code.' :
        'Its items stay on the sync server. Keep the key (' + w.key + ') if you want to come back.'));
    if (!ok) return;
    const leavingKey = w.key;
    await switchWorkspace(others[0].key);
    settings.workspaces = settings.workspaces.filter((x) => x.key !== leavingKey);
    saveSettings();
    try { localStorage.removeItem(WORKSPACE_DATA_PREFIX + leavingKey); } catch (e) { /* ignore */ }
    renderWorkspaces();
    showToast('Removed "' + w.name + '" from this device.', 'success');
  }

  function renderWorkspaces() {
    const current = findWorkspace(settings.workspaceKey);
    const select = document.getElementById('globalWorkspaceSelect');
    if (select) {
      select.innerHTML = (settings.workspaces || []).map((w) =>
        `<option value="${escapeHtml(w.key)}">${escapeHtml(workspaceLabel(w))}</option>`).join('') +
        '<option value="__new">+ New team workspace</option>' +
        '<option value="__join">+ Join a team</option>';
      select.value = settings.workspaceKey;
    }
    const nameEl = document.getElementById('currentWorkspaceName');
    if (nameEl && current) nameEl.textContent = workspaceLabel(current);
    const leaveBtn = document.getElementById('leaveWorkspaceBtn');
    if (leaveBtn) leaveBtn.textContent = accountMode() ? (current && current.kind === 'team' && current.role !== 'owner' ? 'Leave workspace' : 'Remove from my account') : 'Remove from this device';
    if (account.checked) renderAccount();
  }

  function initWorkspaces() {
    ensureWorkspaces();
    const select = document.getElementById('globalWorkspaceSelect');
    if (select) {
      select.addEventListener('change', async () => {
        const value = select.value;
        select.value = settings.workspaceKey;
        if (value === '__new') await createTeamWorkspace();
        else if (value === '__join') await joinTeamWorkspace();
        else if (value && value !== settings.workspaceKey) {
          await switchWorkspace(value);
          showToast('Switched to "' + workspaceName(value) + '".', 'success');
        }
        renderWorkspaces();
      });
    }
    const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    bind('newTeamWorkspaceBtn', createTeamWorkspace);
    bind('joinTeamWorkspaceBtn', joinTeamWorkspace);
    bind('renameWorkspaceBtn', renameWorkspace);
    bind('leaveWorkspaceBtn', leaveWorkspace);
    renderWorkspaces();
  }

  function initSyncUI() {
    const keyEl = document.getElementById('syncWorkspaceInput');
    const urlEl = document.getElementById('syncUrlInput');
    const saveBtn = document.getElementById('saveSyncSettingsBtn');
    const syncNowBtn = document.getElementById('syncNowBtn');
    const copyKeyBtn = document.getElementById('copySyncKeyBtn');
    const notifBtn = document.getElementById('enableNotificationsBtn');

    if (!settings.workspaceKey) {
      settings.workspaceKey = randomWorkspaceKey();
      saveSettings();
    }
    if (keyEl) keyEl.value = settings.workspaceKey;
    if (urlEl) urlEl.value = settings.syncUrl || '';

    if (copyKeyBtn) copyKeyBtn.addEventListener('click', () => {
      if (accountMode()) { copyInviteLink(); return; }
      copyText(settings.workspaceKey, 'Invite code copied. Send it only to people you trust.');
    });
    if (saveBtn) saveBtn.addEventListener('click', () => { saveSyncFromForm(true); });
    if (syncNowBtn) syncNowBtn.addEventListener('click', async () => {
      await saveSyncFromForm(false);
      if (!backendAvailable) {
        showToast('No sync backend found. Host Posterix with the included Cloudflare worker, or run node server.js.', 'error');
        return;
      }
      await syncNow(false);
    });
    if (notifBtn) notifBtn.addEventListener('click', enableNotifications);
    updateNotificationButton();
  }

  async function saveSyncFromForm(showMessage) {
    const keyEl = document.getElementById('syncWorkspaceInput');
    const urlEl = document.getElementById('syncUrlInput');
    let key = sanitizeWorkspaceKey(keyEl ? keyEl.value : '');
    if (key.length < 3) key = settings.workspaceKey || randomWorkspaceKey();
    const oldKey = settings.workspaceKey;

    settings.syncUrl = (urlEl ? urlEl.value : '').trim();
    settings.syncEnabled = true;
    saveSettings();

    if (oldKey && key !== oldKey) {
      // A different key means joining (or returning to) another workspace.
      // Each workspace keeps its own items; nothing is copied across.
      if (!findWorkspace(key)) addWorkspaceEntry(key, 'Team workspace', 'team');
      await switchWorkspace(key);
      if (showMessage) showToast('Switched to "' + workspaceName(key) + '".', 'success');
      return;
    }

    settings.workspaceKey = key;
    saveSettings();
    if (keyEl) keyEl.value = key;

    backendAvailable = null;
    await startSyncLoop();
    afterSyncStart();

    if (showMessage) {
      if (backendAvailable) showToast('Sync settings saved.', 'success');
      else showToast('Saved. This site has no sync backend, so data stays on this device.', 'error');
    }
  }

  function updateNotificationButton() {
    const btn = document.getElementById('enableNotificationsBtn');
    if (!btn) return;
    if (!('Notification' in window)) { btn.textContent = 'Notifications not supported'; btn.disabled = true; return; }
    if (Notification.permission === 'granted') { btn.textContent = 'Notifications on'; }
    else if (Notification.permission === 'denied') { btn.textContent = 'Notifications blocked'; }
    else { btn.textContent = 'Enable notifications'; }
  }

  async function enableNotifications() {
    if (!('Notification' in window)) { showToast('Notifications are not supported in this browser.', 'error'); return; }
    const perm = await Notification.requestPermission();
    updateNotificationButton();
    if (perm === 'granted') {
      settings.notificationsEnabled = true;
      saveSettings();
      showToast('Notifications enabled. You will be notified when messages are approved.', 'success');
    } else {
      showToast('Notifications were not enabled.', 'error');
    }
  }

  function checkApprovedNotifications() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const approved = (data.outbox || []).filter((m) => m.status === 'approved');
    const current = new Set(approved.map((m) => m.id));
    if (lastKnownApprovedIds.size === 0) {
      lastKnownApprovedIds = current;
      return;
    }
    approved.forEach((m) => {
      if (!lastKnownApprovedIds.has(m.id)) {
        try {
          const n = new Notification('Posterix: message approved', {
            body: (m.recipient ? 'To ' + m.recipient + ': ' : '') + String(m.message || '').slice(0, 120),
            icon: 'icon-192.png'
          });
          n.onclick = function () { window.focus(); if (initTabs.activate) initTabs.activate('outbox'); };
        } catch (e) { /* ignore */ }
      }
    });
    lastKnownApprovedIds = current;
  }

  // --------------------------------------------------
  // Accounts
  // --------------------------------------------------
  function getActiveAccount() {
    return data.accounts.find((a) => a.id === data.activeAccountId) || data.accounts[0] || null;
  }

  function renderAccounts() {
    const list = document.getElementById('accountsList');
    const outboxAccountSelect = document.getElementById('outboxAccountSelect');
    const accounts = data.accounts || [];

    if (outboxAccountSelect) {
      const current = outboxAccountSelect.value;
      outboxAccountSelect.innerHTML = '<option value="">No account selected</option>' + accounts.map((a) => {
        const label = `${a.platform || "Account"}${a.handle ? " · " + a.handle : ""}`;
        return `<option value="${escapeHtml(a.id)}">${escapeHtml(label)}</option>`;
      }).join('');
      if (current && accounts.some((a) => a.id === current)) outboxAccountSelect.value = current;
      else if (data.activeAccountId && accounts.some((a) => a.id === data.activeAccountId)) outboxAccountSelect.value = data.activeAccountId;
    }

    if (!list) return;

    if (accounts.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">No accounts yet</p>
          <p>Add an account so you can assign messages to it and mark it as connected.</p>
        </div>`;
      return;
    }

    list.innerHTML = accounts.map((a) => {
      const connected = a.status === 'connected';
      const isActive = a.id === data.activeAccountId;
      return `
        <div class="account-card">
          <div class="account-card-top">
            <div>
              <span class="account-platform">${escapeHtml(a.platform || 'Account')}</span>
              <p class="account-handle">${escapeHtml(a.handle || 'No handle added')}</p>
              <p class="small-muted mt-8" style="margin-top:8px;">${isActive ? 'This is the active account.' : 'Available for outbox messages.'}</p>
            </div>
            <span class="conn-badge ${connected ? 'conn-connected' : 'conn-not_connected'}">${connected ? 'Connected' : 'Not connected'}</span>
          </div>
          <div class="account-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-account-action="active" data-id="${escapeHtml(a.id)}">${isActive ? 'Active' : 'Set active'}</button>
            <button class="btn btn-ghost btn-sm" type="button" data-account-action="toggle-connected" data-id="${escapeHtml(a.id)}">${connected ? 'Mark not connected' : 'Mark connected'}</button>
            <button class="btn btn-ghost btn-sm" type="button" data-account-action="delete" data-id="${escapeHtml(a.id)}">Remove</button>
          </div>
        </div>`;
    }).join('');

    list.querySelectorAll('[data-account-action="active"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        data.activeAccountId = btn.getAttribute('data-id') || '';
        saveData(); renderAccounts(); renderOutbox(); renderToday();
        showToast('Active account updated.', 'success');
      });
    });
    list.querySelectorAll('[data-account-action="toggle-connected"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const a = data.accounts.find((x) => x.id === btn.getAttribute('data-id'));
        if (!a) return;
        a.status = a.status === 'connected' ? 'not_connected' : 'connected';
        a.updatedAt = new Date().toISOString();
        saveData(); renderAccounts(); renderToday();
        showToast(a.status === 'connected' ? 'Marked as connected.' : 'Marked as not connected.', 'success');
      });
    });
    list.querySelectorAll('[data-account-action="delete"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const a = data.accounts.find((x) => x.id === id);
        if (!a) return;
        if (!window.confirm(`Remove ${a.platform || 'this account'}${a.handle ? ' (' + a.handle + ')' : ''}?`)) return;
        data.accounts = data.accounts.filter((x) => x.id !== id);
        recordDeletion(id);
        if (data.activeAccountId === id) data.activeAccountId = data.accounts[0] ? data.accounts[0].id : '';
        saveData(); renderAccounts(); renderOutbox(); renderToday();
      });
    });

    staggerChildren(list, 50);
  }

  function addAccount() {
    const platformEl = document.getElementById('accountPlatformSelect');
    const handleEl = document.getElementById('accountHandleInput');
    const platform = platformEl ? platformEl.value : 'X (Twitter)';
    const handle = (handleEl ? handleEl.value : '').trim();

    if (!handle) {
      showToast('Add an account handle or name first.', 'error');
      if (handleEl) handleEl.focus();
      return;
    }

    const now = new Date().toISOString();
    const account = { id: uid(), platform, handle, status: 'not_connected', createdAt: now, updatedAt: now };
    data.accounts.push(account);
    if (!data.activeAccountId) data.activeAccountId = account.id;
    if (handleEl) handleEl.value = '';
    saveData();
    renderAccounts();
    renderOutbox();
    renderToday();
    showToast('Account added.', 'success');
  }

  function initAccounts() {
    const addBtn = document.getElementById('addAccountBtn');
    if (addBtn) addBtn.addEventListener('click', addAccount);
  }

  // --------------------------------------------------
  // Outbox (approve-then-send queue)
  // --------------------------------------------------
  let editingOutboxId = '';

  function getAccountLabel(accountId) {
    const a = data.accounts.find((x) => x.id === accountId);
    if (!a) return 'No account';
    return `${a.platform || 'Account'}${a.handle ? ' · ' + a.handle : ''}`;
  }

  let composerLeadId = '';
  let composerFollowUpOf = '';
  let composerFollowUpStep = 0;

  // Starter templates ship with the app and are never stored, so they do not
  // multiply when several devices sync. Saved templates live in data.templates.
  const STARTER_TEMPLATES = [
    { id: 'starter-intro-email', name: 'Cold email: short intro', channel: 'Email', subject: 'Quick idea for {first_name}',
      body: 'Hi {first_name},\n\nI came across your work and had one idea that could help your content reach more people this month.\n\n[One specific, concrete observation about them]\n\nWould it be worth a 10-minute chat this week?\n\nThanks,\n[Your name]' },
    { id: 'starter-follow-up', name: 'Follow-up: gentle bump', channel: 'Email', subject: '',
      body: 'Hi {first_name},\n\nJust bumping this up in case it got buried. Happy to send a quick example first if that is easier.\n\n[Your name]' },
    { id: 'starter-last-touch', name: 'Follow-up: last touch', channel: 'Email', subject: '',
      body: 'Hi {first_name},\n\nI will not keep filling your inbox. If now is not the right time, no worries at all. If it ever is, just reply to this and I will pick it up.\n\n[Your name]' },
    { id: 'starter-dm-opener', name: 'DM: friendly opener', channel: 'X DM', subject: '',
      body: 'Hey {first_name}, loved [specific post]. Quick question: are you open to help with [specific outcome]?' }
  ];

  function allTemplates() {
    return (data.templates || []).concat(STARTER_TEMPLATES);
  }

  function extractEmail(value) {
    const m = String(value || '').match(/[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+/);
    return m ? m[0] : '';
  }

  function isEmailChannel(channel) {
    return /email/i.test(String(channel || ''));
  }

  function findLeadForRecipient(recipient) {
    const r = String(recipient || '').trim().toLowerCase();
    if (!r) return null;
    return (data.leads || []).find((l) => {
      const handle = String(l.handle || '').trim().toLowerCase();
      const name = String(l.name || '').trim().toLowerCase();
      return (handle && (handle === r || handle.replace(/^@/, '') === r.replace(/^@/, ''))) || (name && name === r);
    }) || null;
  }

  // Fills {first_name}, {name}, {handle} and {platform} from the lead.
  function fillPlaceholders(text, lead, recipient) {
    const fromRecipient = String(recipient || '').replace(/<[^>]*>/g, '').replace(extractEmail(recipient), '').replace(/["']/g, '').replace(/^@/, '').trim();
    const name = String((lead && lead.name) || '').trim() || fromRecipient;
    const values = {
      first_name: name ? name.split(/\s+/)[0] : '',
      name,
      handle: String((lead && lead.handle) || recipient || '').trim(),
      platform: String((lead && lead.platform) || '').trim()
    };
    return String(text || '').replace(/\{(first_name|name|handle|platform)\}/g, (whole, key) => values[key] || whole);
  }

  function unfilledPlaceholders(text) {
    const found = String(text || '').match(/\{(first_name|name|handle|platform)\}|\[(Your name|One specific[^\]]*|specific[^\]]*)\]/g);
    return found ? Array.from(new Set(found)) : [];
  }

  function renderTemplateSelect() {
    const select = document.getElementById('outboxTemplateSelect');
    if (!select) return;
    const current = select.value;
    const saved = (data.templates || []).slice().sort((a, b) => a.name.localeCompare(b.name));
    let html = '<option value="">Choose a template...</option>';
    if (saved.length) {
      html += '<optgroup label="Your templates">' + saved.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('') + '</optgroup>';
    }
    html += '<optgroup label="Starter templates">' + STARTER_TEMPLATES.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('') + '</optgroup>';
    select.innerHTML = html;
    if (current && allTemplates().some((t) => t.id === current)) select.value = current;
    const delBtn = document.getElementById('deleteOutboxTemplateBtn');
    if (delBtn) delBtn.style.display = select.value && (data.templates || []).some((t) => t.id === select.value) ? '' : 'none';
  }

  function updateComposerChannelFields() {
    const channelEl = document.getElementById('outboxChannelSelect');
    const subjectField = document.getElementById('outboxSubjectField');
    const recipientLabel = document.getElementById('outboxRecipientLabel');
    const recipientEl = document.getElementById('outboxRecipientInput');
    const email = isEmailChannel(channelEl ? channelEl.value : '');
    if (subjectField) subjectField.style.display = email ? '' : 'none';
    if (recipientLabel) recipientLabel.textContent = email ? 'Recipient email' : 'Recipient (name or @handle)';
    if (recipientEl) recipientEl.placeholder = email ? 'e.g. jane@company.com or Jane Doe <jane@company.com>' : 'e.g. @janedoe or Jane Doe';
  }

  function applySelectedTemplate() {
    const select = document.getElementById('outboxTemplateSelect');
    const delBtn = document.getElementById('deleteOutboxTemplateBtn');
    const id = select ? select.value : '';
    if (delBtn) delBtn.style.display = id && (data.templates || []).some((t) => t.id === id) ? '' : 'none';
    if (!id) return;
    const template = allTemplates().find((t) => t.id === id);
    if (!template) return;
    const messageEl = document.getElementById('outboxMessageInput');
    const subjectEl = document.getElementById('outboxSubjectInput');
    const channelEl = document.getElementById('outboxChannelSelect');
    const recipientEl = document.getElementById('outboxRecipientInput');
    if (messageEl && messageEl.value.trim() && !window.confirm('Replace the current message with this template?')) {
      select.value = '';
      return;
    }
    const recipient = recipientEl ? recipientEl.value : '';
    const lead = (composerLeadId && data.leads.find((l) => l.id === composerLeadId)) || findLeadForRecipient(recipient);
    if (channelEl && template.channel && !composerFollowUpOf) {
      if (Array.from(channelEl.options).some((o) => o.value === template.channel)) channelEl.value = template.channel;
    }
    if (messageEl) messageEl.value = fillPlaceholders(template.body, lead, recipient);
    if (subjectEl && template.subject && !(composerFollowUpOf && subjectEl.value.trim())) {
      subjectEl.value = fillPlaceholders(template.subject, lead, recipient);
    }
    updateComposerChannelFields();
    const left = unfilledPlaceholders((subjectEl ? subjectEl.value : '') + ' ' + (messageEl ? messageEl.value : ''));
    showToast(left.length ? 'Template added. Fill in: ' + left.join(', ') : 'Template added. Review it before approving.', 'success');
    if (messageEl) messageEl.focus({ preventScroll: true });
  }

  function saveComposerAsTemplate() {
    const messageEl = document.getElementById('outboxMessageInput');
    const subjectEl = document.getElementById('outboxSubjectInput');
    const channelEl = document.getElementById('outboxChannelSelect');
    const body = messageEl ? messageEl.value.trim() : '';
    if (!body) { showToast('Write the message first, then save it as a template.', 'error'); return; }
    const name = window.prompt('Name this template (tip: use {first_name}, {name} or {handle} in the text so it fills itself in):', '');
    if (name === null) return;
    const now = new Date().toISOString();
    const channel = channelEl ? channelEl.value : '';
    const template = {
      id: uid(),
      name: name.trim() || 'Untitled template',
      channel,
      subject: isEmailChannel(channel) && subjectEl ? subjectEl.value.trim() : '',
      body,
      createdAt: now,
      updatedAt: now
    };
    data.templates.push(template);
    saveData();
    renderTemplateSelect();
    const select = document.getElementById('outboxTemplateSelect');
    if (select) select.value = template.id;
    renderTemplateSelect();
    showToast('Template saved for the whole workspace.', 'success');
  }

  function deleteSelectedTemplate() {
    const select = document.getElementById('outboxTemplateSelect');
    const id = select ? select.value : '';
    const template = (data.templates || []).find((t) => t.id === id);
    if (!template) return;
    if (!window.confirm('Delete the template "' + template.name + '"?')) return;
    data.templates = data.templates.filter((t) => t.id !== id);
    recordDeletion(id);
    saveData();
    if (select) select.value = '';
    renderTemplateSelect();
    showToast('Template deleted.', 'success');
  }

  function openOutboxComposer(item, preset) {
    const card = document.getElementById('outboxComposerCard');
    const title = document.getElementById('outboxComposerTitle');
    const meta = document.getElementById('outboxComposerMeta');
    const accountEl = document.getElementById('outboxAccountSelect');
    const channelEl = document.getElementById('outboxChannelSelect');
    const recipientEl = document.getElementById('outboxRecipientInput');
    const messageEl = document.getElementById('outboxMessageInput');
    if (!card) return;
    editingOutboxId = item ? item.id : '';
    if (title) title.textContent = item ? 'Edit message' : 'New message';
    if (meta) meta.textContent = item ? `Status: ${item.status}` : '';
    if (accountEl) accountEl.value = item ? (item.accountId || '') : (data.activeAccountId || '');
    if (channelEl) channelEl.value = item ? (item.channel || 'X DM') : 'X DM';
    if (recipientEl) recipientEl.value = item ? (item.recipient || '') : '';
    if (messageEl) messageEl.value = item ? (item.message || '') : '';
    const subjectEl = document.getElementById('outboxSubjectInput');
    const followEl = document.getElementById('outboxFollowUpSelect');
    const templateEl = document.getElementById('outboxTemplateSelect');
    const p = preset || {};
    composerLeadId = item ? (item.leadId || '') : (p.leadId || '');
    composerFollowUpOf = item ? (item.followUpOf || '') : (p.followUpOf || '');
    composerFollowUpStep = item ? (item.followUpStep || 0) : (p.followUpStep || 0);
    if (!item) {
      if (p.accountId !== undefined && accountEl) accountEl.value = p.accountId;
      if (p.channel && channelEl) channelEl.value = p.channel;
      if (p.recipient !== undefined && recipientEl) recipientEl.value = p.recipient;
      if (p.message !== undefined && messageEl) messageEl.value = p.message;
    }
    if (subjectEl) subjectEl.value = item ? (item.subject || '') : (p.subject || '');
    if (followEl) followEl.value = String(item ? (item.followUpDays || 0) : (p.followUpDays !== undefined ? p.followUpDays : 3));
    renderTemplateSelect();
    if (templateEl) templateEl.value = '';
    renderTemplateSelect();
    if (title && !item && composerFollowUpOf) title.textContent = 'Follow-up ' + composerFollowUpStep;
    updateComposerChannelFields();
    card.style.display = 'block';
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function closeOutboxComposer() {
    const card = document.getElementById('outboxComposerCard');
    if (card) card.style.display = 'none';
    editingOutboxId = '';
    composerLeadId = '';
    composerFollowUpOf = '';
    composerFollowUpStep = 0;
    const meta = document.getElementById('outboxComposerMeta');
    if (meta) meta.textContent = '';
  }

  function getOutboxStatusMeta(status) {
    const map = {
      draft: { label: 'Draft', className: 'status-draftmsg', hint: 'Draft - review before approving.' },
      approved: { label: 'Approved', className: 'status-approved', hint: 'Approved by you. Nothing sends until you start it.' },
      sending: { label: 'Sending', className: 'status-sending', hint: 'Sending in progress. Mark sent when it is done.' },
      sent: { label: 'Sent', className: 'status-sent', hint: 'Marked as sent.' },
      failed: { label: 'Failed', className: 'status-failed', hint: 'Send failed - retry when ready.' }
    };
    return map[status] || map.draft;
  }

  function getXProfileUrl(recipient) {
    const raw = String(recipient || '').trim().replace(/^@/, '');
    if (/^[A-Za-z0-9_]{1,30}$/.test(raw)) return 'https://x.com/' + raw;
    return 'https://x.com/messages';
  }

  function getOutboxDestination(item) {
    const channel = String(item.channel || '');
    const recipient = String(item.recipient || '');
    if (/x|twitter/i.test(channel)) return getXProfileUrl(recipient);
    if (/linkedin/i.test(channel)) return 'https://www.linkedin.com/messaging/';
    if (isEmailChannel(channel)) return getEmailLinks(item)[emailOpensGmail() ? 'gmail' : 'mailto'];
    return '';
  }

  // On a computer, email opens as a Gmail draft in the browser: a mailto link goes
  // to whatever the system picked (Outlook on Windows). Phones and tablets keep
  // the mail app, because Gmail's website there can drop the filled-in draft.
  function emailOpensGmail() {
    const ua = navigator.userAgent || '';
    return !(/Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1));
  }

  // Links that open a ready-to-send email (to, subject and body filled in).
  function getEmailLinks(item) {
    const to = extractEmail(item.recipient);
    if (!to) return { to: '', mailto: '', gmail: '', outlook: '' };
    const subject = String(item.subject || '');
    const body = String(item.message || '');
    const q = [];
    if (subject) q.push('subject=' + encodeURIComponent(subject));
    if (body) q.push('body=' + encodeURIComponent(body));
    return {
      to,
      mailto: 'mailto:' + encodeURIComponent(to).replace(/%40/g, '@') + (q.length ? '?' + q.join('&') : ''),
      gmail: 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(to) + '&su=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body),
      outlook: 'https://outlook.office.com/mail/deeplink/compose?to=' + encodeURIComponent(to) + '&subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body)
    };
  }

  function openMailApp(url) {
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // Follow-ups: a sent message with followUpDays set becomes due that many
  // days after it was sent, unless a reply was logged or follow-ups stopped.
  const DAY_MS = 24 * 60 * 60 * 1000;

  function followUpDueAt(item) {
    if (!item || item.status !== 'sent' || !item.followUpDays || item.repliedAt || item.bouncedAt || item.followUpClosedAt) return 0;
    const sent = Date.parse(item.sentAt || item.updatedAt || '');
    if (Number.isNaN(sent)) return 0;
    return sent + item.followUpDays * DAY_MS;
  }

  function isFollowUpDue(item, now) {
    const due = followUpDueAt(item);
    return due > 0 && due <= (now || Date.now());
  }

  function followUpsDue() {
    const now = Date.now();
    return (data.outbox || []).filter((m) => isFollowUpDue(m, now));
  }

  function setLeadStage(leadId, stage) {
    const lead = leadId ? data.leads.find((l) => l.id === leadId) : null;
    if (!lead || !stage || lead.stage === 'won' || lead.stage === 'lost') return;
    lead.stage = stage;
    lead.updatedAt = new Date().toISOString();
  }

  function writeFollowUp(item) {
    const subject = String(item.subject || '').trim();
    if (initTabs.activate) initTabs.activate('outbox', { scroll: false });
    openOutboxComposer(null, {
      accountId: item.accountId || '',
      channel: item.channel,
      recipient: item.recipient,
      subject: subject ? (/^re:/i.test(subject) ? subject : 'Re: ' + subject) : '',
      message: '',
      leadId: item.leadId || '',
      followUpOf: item.id,
      followUpStep: (item.followUpStep || 0) + 1,
      followUpDays: (item.followUpStep || 0) + 1 >= 3 ? 0 : Math.max(item.followUpDays || 3, 3)
    });
    const select = document.getElementById('outboxTemplateSelect');
    if (select) {
      select.value = (item.followUpStep || 0) + 1 >= 2 ? 'starter-last-touch' : 'starter-follow-up';
      applySelectedTemplate();
    }
  }

  function copyText(text, successMessage) {
    const value = String(text || '');
    if (!value.trim()) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value)
        .then(() => showToast(successMessage || 'Copied.', 'success'))
        .catch(() => fallbackCopy(value, successMessage || 'Copied.'));
    } else {
      fallbackCopy(value, successMessage || 'Copied.');
    }
  }

  function getSenderQueueUrl() {
    const base = getSyncBase();
    if (!base || !settings.workspaceKey) return '';
    return base.replace(/\/+$/, '') + '/sender.html?key=' + encodeURIComponent(settings.workspaceKey);
  }

  function openSenderQueue() {
    if (initTabs.activate) initTabs.activate('sender');
    renderSender();
  }

  function openStandaloneSender() {
    const url = getSenderQueueUrl();
    if (!url) {
      showToast('The standalone sender page needs the hosted sync backend or the local node server.', 'error');
      return;
    }
    window.open(url, '_blank', 'noopener');
  }

  function startOutboxSend(item) {
    const now = new Date().toISOString();
    item.status = 'sending';
    item.sendRequestedAt = now;
    item.sendError = '';
    item.updatedAt = now;
    saveData();
    renderOutbox();
    renderToday();
    pulseOutboxCard(item.id);
    const destination = getOutboxDestination(item);
    if (isEmailChannel(item.channel)) {
      if (destination) {
        const gmail = emailOpensGmail();
        if (gmail) window.open(destination, '_blank', 'noopener');
        else openMailApp(destination);
        showToast(`Opening ${gmail ? 'Gmail' : 'your mail app'} with the email filled in. Send it there, then come back and mark it sent.`, 'success');
      } else {
        showToast('This email has no valid address. Edit it and add one.', 'error');
      }
      return;
    }
    if (destination) {
      window.open(destination, '_blank', 'noopener');
    }
    showToast('Marked as sending. Copy the message, send it, then mark it sent.', 'success');
  }

  function saveOutbox(status) {
    const accountEl = document.getElementById('outboxAccountSelect');
    const channelEl = document.getElementById('outboxChannelSelect');
    const recipientEl = document.getElementById('outboxRecipientInput');
    const messageEl = document.getElementById('outboxMessageInput');
    const recipient = (recipientEl ? recipientEl.value : '').trim();
    const message = (messageEl ? messageEl.value : '').trim();
    const accountId = accountEl ? accountEl.value : '';
    const channel = channelEl ? channelEl.value : 'X DM';
    const subjectEl = document.getElementById('outboxSubjectInput');
    const followEl = document.getElementById('outboxFollowUpSelect');
    const email = isEmailChannel(channel);
    const subject = email && subjectEl ? subjectEl.value.trim() : '';
    const followUpDays = followEl ? (Number(followEl.value) || 0) : 0;

    if (!recipient) { showToast(email ? 'Add the recipient email address.' : 'Add a recipient name or handle.', 'error'); if (recipientEl) recipientEl.focus(); return; }
    if (email && !extractEmail(recipient)) { showToast('That does not look like an email address. Use something like jane@company.com.', 'error'); if (recipientEl) recipientEl.focus(); return; }
    if (!message) { showToast('Write the message first.', 'error'); if (messageEl) messageEl.focus(); return; }
    if (status === 'approved') {
      if (email && !subject) { showToast('Add a subject line before approving this email.', 'error'); if (subjectEl) subjectEl.focus(); return; }
      const left = unfilledPlaceholders(subject + ' ' + message);
      if (left.length) { showToast('Fill these in before approving: ' + left.join(', '), 'error'); if (messageEl) messageEl.focus(); return; }
    }
    const leadId = composerLeadId || ((findLeadForRecipient(recipient) || {}).id || '');

    const now = new Date().toISOString();
    let savedId = editingOutboxId;
    if (editingOutboxId) {
      const item = data.outbox.find((x) => x.id === editingOutboxId);
      if (item) {
        item.accountId = accountId;
        item.channel = channel;
        item.recipient = recipient;
        item.message = message;
        item.subject = subject;
        item.followUpDays = followUpDays;
        item.leadId = leadId;
        item.status = status;
        item.updatedAt = now;
        if (status === 'approved') {
          item.approvedAt = now;
          item.sendRequestedAt = '';
          item.sendError = '';
        }
        if (status === 'draft') {
          item.approvedAt = '';
          item.sendRequestedAt = '';
          item.sendError = '';
        }
      }
    } else {
      const newItem = {
        id: uid(),
        accountId,
        channel,
        recipient,
        message,
        status,
        createdAt: now,
        updatedAt: now,
        approvedAt: status === 'approved' ? now : '',
        sentAt: '',
        sendRequestedAt: '',
        sendError: '',
        subject,
        leadId,
        followUpDays,
        followUpOf: composerFollowUpOf,
        followUpStep: composerFollowUpStep,
        followUpClosedAt: '',
        repliedAt: ''
      };
      data.outbox.unshift(newItem);
      savedId = newItem.id;
      // The new follow-up takes over the reminder from the message it follows.
      const parent = composerFollowUpOf ? data.outbox.find((x) => x.id === composerFollowUpOf) : null;
      if (parent && !parent.followUpClosedAt) {
        parent.followUpClosedAt = now;
        parent.updatedAt = now;
      }
    }

    saveData();
    renderOutbox();
    renderToday();
    closeOutboxComposer();
    if (savedId) pulseOutboxCard(savedId);
    if (status === 'approved') checkApprovedNotifications();
    showToast(status === 'approved' ? 'Message saved as approved.' : 'Draft message saved.', 'success');
  }

  function renderOutbox() {
    const list = document.getElementById('outboxList');
    const filterEl = document.getElementById('outboxStatusFilter');
    const preview = document.getElementById('todayOutboxPreview');
    const filter = filterEl ? filterEl.value : 'all';

    const items = (data.outbox || []).slice();
    const filtered = filter === 'all' ? items
      : filter === 'followup' ? items.filter((i) => isFollowUpDue(i))
      : items.filter((i) => i.status === filter);
    const followUpCount = followUpsDue().length;
    if (filterEl) {
      const opt = filterEl.querySelector('option[value="followup"]');
      if (opt) opt.textContent = followUpCount ? `Follow-ups due (${followUpCount})` : 'Follow-ups due';
    }

    if (list) {
      if (filtered.length === 0) {
        list.innerHTML = `
          <div class="empty-state">
            <p class="empty-title">No messages here</p>
            <p>${filter === 'all' ? 'Create a message draft, review it, then approve it before sending.' : filter === 'followup' ? 'No follow-ups due. Sent messages with a follow-up reminder show up here when it is time.' : 'No messages match this filter.'}</p>
          </div>`;
      } else {
        list.innerHTML = filtered.map((item) => outboxCardHtml(item)).join('');
        wireOutboxActions(list);
        staggerChildren(list, 45);
      }
    }

    if (preview) {
      const pending = items.filter((i) => ['draft', 'approved', 'sending', 'failed'].includes(i.status) || isFollowUpDue(i)).slice(0, 4);
      if (pending.length === 0) {
        preview.innerHTML = `
          <div class="empty-state">
            <p class="empty-title">No messages in the queue</p>
            <p>When you draft or approve a message, it will show up here.</p>
          </div>`;
      } else {
        preview.innerHTML = pending.map((item) => outboxCardHtml(item, true)).join('');
        wireOutboxActions(preview);
      }
    }

    renderSender();
  }

  function renderSender() {
    const list = document.getElementById('senderQueueList');
    if (!list) return;
    const metaEl = document.getElementById('senderQueueMeta');
    const items = (data.outbox || []).filter((i) => ['approved', 'sending', 'failed'].includes(i.status));

    if (metaEl) {
      const mode = backendAvailable === true ? 'Synced queue' : 'Saved on this device';
      metaEl.textContent = items.length
        ? `${items.length} message(s) waiting. ${mode}.`
        : `No messages waiting. ${mode}.`;
    }

    if (!items.length) {
      list.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">Nothing to send</p>
          <p>Approve a message in Outbox and it will appear here for your final confirmation.</p>
        </div>`;
      return;
    }

    list.innerHTML = items.map((item) => outboxCardHtml(item)).join('');
    wireOutboxActions(list);
    staggerChildren(list, 55);
  }

  function outboxCardHtml(item, compact) {
    const meta = getOutboxStatusMeta(item.status);
    const accountLabel = item.accountId ? getAccountLabel(item.accountId) : 'No account assigned';
    const msg = String(item.message || '');
    const previewMsg = compact && msg.length > 180 ? msg.slice(0, 180) + '...' : msg;
    const errorBlock = item.sendError ? `<p class="outbox-error">${escapeHtml(item.sendError)}</p>` : '';
    const destination = getOutboxDestination(item);
    const email = isEmailChannel(item.channel);
    let openLink = '';
    if (email && item.status !== 'sent') {
      const links = getEmailLinks(item);
      openLink = links.mailto
        ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(links.gmail)}" target="_blank" rel="noopener">Open in Gmail</a>`
          + `<a class="btn btn-ghost btn-sm" href="${escapeHtml(links.outlook)}" target="_blank" rel="noopener">Outlook</a>`
          + `<a class="btn btn-ghost btn-sm" href="${escapeHtml(links.mailto)}" data-outbox-open="mail">Mail app</a>`
        : '';
    } else if (destination && item.status !== 'sent') {
      openLink = `<a class="btn btn-ghost btn-sm" href="${escapeHtml(destination)}" target="_blank" rel="noopener">Open destination</a>`;
    }
    const subjectLine = email && item.subject ? `<p class="outbox-subject"><strong>Subject:</strong> ${escapeHtml(item.subject)}</p>` : '';
    let followNote = '';
    if (item.status === 'sent') {
      const due = followUpDueAt(item);
      if (item.bouncedAt) followNote = `<span class="status-badge status-failed">Bounced</span>`;
      else if (item.repliedAt) followNote = `<span class="status-badge status-sent">Replied</span>`;
      else if (due && due <= Date.now()) followNote = `<span class="status-badge status-failed">Follow-up due</span>`;
      else if (due) followNote = `<span class="outbox-channel">Follow up ${escapeHtml(new Date(due).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))} if no reply</span>`;
    }
    const stepNote = (item.followUpStep ? `<span class="outbox-channel">Follow-up ${item.followUpStep}</span>` : '')
      + (item.sentVia === 'gmail' && item.sentFrom ? `<span class="outbox-channel">Sent from ${escapeHtml(item.sentFrom)}</span>` : '');

    let actions = `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="copy" data-id="${escapeHtml(item.id)}">${email ? 'Copy body' : 'Copy'}</button>`;
    if (email && item.subject) actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="copy-subject" data-id="${escapeHtml(item.id)}">Copy subject</button>`;
    const gmailButton = email && gmailState.connected && ['approved', 'sending', 'failed'].includes(item.status)
      ? `<button class="btn btn-primary btn-sm" type="button" data-outbox-action="gmail-send" data-id="${escapeHtml(item.id)}"${gmailSending[item.id] ? ' disabled' : ''}>${gmailSending[item.id] ? 'Sending...' : 'Send with Gmail'}</button>`
      : '';
    actions += openLink;
    if (item.status === 'draft') {
      actions += `<button class="btn btn-primary btn-sm" type="button" data-outbox-action="approve" data-id="${escapeHtml(item.id)}">Approve</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="edit" data-id="${escapeHtml(item.id)}">Edit</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="delete" data-id="${escapeHtml(item.id)}">Delete</button>`;
    } else if (item.status === 'approved') {
      actions += gmailButton;
      actions += `<button class="btn ${gmailButton ? 'btn-ghost' : 'btn-primary'} btn-sm" type="button" data-outbox-action="start-send" data-id="${escapeHtml(item.id)}">${gmailButton ? 'Send manually' : 'Start sending'}</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="unapprove" data-id="${escapeHtml(item.id)}">Move to draft</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="edit" data-id="${escapeHtml(item.id)}">Edit</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="delete" data-id="${escapeHtml(item.id)}">Delete</button>`;
    } else if (item.status === 'sending') {
      actions += gmailButton;
      actions += `<button class="btn btn-primary btn-sm" type="button" data-outbox-action="sent" data-id="${escapeHtml(item.id)}">Mark sent</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="failed" data-id="${escapeHtml(item.id)}">Mark failed</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="unapprove" data-id="${escapeHtml(item.id)}">Move to draft</button>`;
    } else if (item.status === 'failed') {
      actions += gmailButton;
      actions += `<button class="btn ${gmailButton ? 'btn-ghost' : 'btn-primary'} btn-sm" type="button" data-outbox-action="start-send" data-id="${escapeHtml(item.id)}">${gmailButton ? 'Send manually' : 'Retry sending'}</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="unapprove" data-id="${escapeHtml(item.id)}">Move to draft</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="edit" data-id="${escapeHtml(item.id)}">Edit</button>`;
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="delete" data-id="${escapeHtml(item.id)}">Delete</button>`;
    } else if (item.status === 'sent') {
      if (!item.repliedAt && !item.bouncedAt) {
        actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="replied" data-id="${escapeHtml(item.id)}">Got a reply</button>`;
        if (!item.followUpClosedAt) {
          actions += `<button class="btn ${isFollowUpDue(item) ? 'btn-primary' : 'btn-ghost'} btn-sm" type="button" data-outbox-action="follow-up" data-id="${escapeHtml(item.id)}">Write follow-up</button>`;
          if (item.followUpDays) actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="stop-follow-up" data-id="${escapeHtml(item.id)}">Stop follow-ups</button>`;
        }
      }
      actions += `<button class="btn btn-ghost btn-sm" type="button" data-outbox-action="delete" data-id="${escapeHtml(item.id)}">Delete</button>`;
    }

    return `
      <div class="outbox-card" data-outbox-id="${escapeHtml(item.id)}">
        <div class="outbox-card-top">
          <div>
            <div class="outbox-card-meta">
              <span class="outbox-recipient">${escapeHtml(item.recipient || 'No recipient')}</span>
              <span class="outbox-channel">${escapeHtml(item.channel || 'Message')}</span>
              <span class="status-badge ${meta.className}">${meta.label}</span>
              ${stepNote}
              ${followNote}
            </div>
          </div>
          <span class="outbox-account-label">${escapeHtml(accountLabel)}</span>
        </div>
        ${subjectLine}
        <p class="outbox-message">${escapeHtml(previewMsg)}</p>
        ${errorBlock}
        <div class="outbox-footer">
          <span class="meta">${escapeHtml(meta.hint)}</span>
          <div class="outbox-actions">
            ${actions}
          </div>
        </div>
      </div>`;
  }

  function wireOutboxActions(container) {
    container.querySelectorAll('[data-outbox-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const action = btn.getAttribute('data-outbox-action');
        const item = data.outbox.find((x) => x.id === id);
        if (!item) return;
        const now = new Date().toISOString();

        if (action === 'copy') {
          copyText(item.message, 'Message copied.');
        } else if (action === 'copy-subject') {
          copyText(item.subject, 'Subject copied.');
        } else if (action === 'replied') {
          item.repliedAt = now;
          item.updatedAt = now;
          setLeadStage(item.leadId, 'replied');
          saveData();
          renderOutbox();
          renderOutreach();
          renderToday();
          pulseOutboxCard(item.id);
          showToast(item.leadId ? 'Reply logged and the lead moved to Replied.' : 'Reply logged. No more follow-up reminders for this one.', 'success');
        } else if (action === 'gmail-send') {
          sendWithGmail(item);
        } else if (action === 'follow-up') {
          writeFollowUp(item);
        } else if (action === 'stop-follow-up') {
          item.followUpClosedAt = now;
          item.updatedAt = now;
          saveData();
          renderOutbox();
          renderToday();
          showToast('Follow-up reminders stopped for this message.', 'success');
        } else if (action === 'approve') {
          item.status = 'approved';
          item.approvedAt = now;
          item.updatedAt = now;
          saveData();
          renderOutbox();
          renderToday();
          pulseOutboxCard(item.id);
          checkApprovedNotifications();
          showToast('Message approved. It will only send when you confirm it.', 'success');
        } else if (action === 'unapprove') {
          item.status = 'draft';
          item.approvedAt = '';
          item.sendRequestedAt = '';
          item.sendError = '';
          item.updatedAt = now;
          saveData();
          renderOutbox();
          renderToday();
        } else if (action === 'start-send') {
          startOutboxSend(item);
        } else if (action === 'sent') {
          item.status = 'sent';
          item.sentAt = now;
          item.updatedAt = now;
          item.sendError = '';
          if (!item.followUpStep) setLeadStage(item.leadId, data.leads.some((l) => l.id === item.leadId && l.stage === 'new') ? 'warm' : '');
          saveData();
          renderOutbox();
          renderToday();
          pulseOutboxCard(item.id);
          showToast('Marked as sent.', 'success');
        } else if (action === 'failed') {
          const reason = window.prompt('What went wrong? (optional)', item.sendError || '');
          if (reason === null) return;
          item.status = 'failed';
          item.sendError = reason.trim();
          item.updatedAt = now;
          saveData();
          renderOutbox();
          renderToday();
          showToast('Marked as failed. You can retry when ready.', 'error');
        } else if (action === 'edit') {
          openOutboxComposer(item);
          window.scrollTo({ top: 0, behavior: 'smooth' });
          if (initTabs.activate) initTabs.activate('outbox');
        } else if (action === 'delete') {
          if (!window.confirm('Delete this message?')) return;
          data.outbox = data.outbox.filter((x) => x.id !== id);
          recordDeletion(id);
          saveData();
          renderOutbox();
          renderToday();
        }
      });
    });
  }

  function initOutbox() {
    const newBtn = document.getElementById('newOutboxBtn');
    const closeBtn = document.getElementById('closeOutboxComposerBtn');
    const saveDraftBtn = document.getElementById('saveOutboxDraftBtn');
    const saveApprovedBtn = document.getElementById('saveOutboxApprovedBtn');
    const filterEl = document.getElementById('outboxStatusFilter');
    const senderBtn = document.getElementById('openSenderQueueBtn');
    const senderBtn2 = document.getElementById('openSenderQueueBtn2');
    if (newBtn) newBtn.addEventListener('click', () => openOutboxComposer(null));
    if (closeBtn) closeBtn.addEventListener('click', closeOutboxComposer);
    if (saveDraftBtn) saveDraftBtn.addEventListener('click', () => saveOutbox('draft'));
    if (saveApprovedBtn) saveApprovedBtn.addEventListener('click', () => saveOutbox('approved'));
    if (filterEl) filterEl.addEventListener('change', renderOutbox);
    const channelSel = document.getElementById('outboxChannelSelect');
    if (channelSel) channelSel.addEventListener('change', updateComposerChannelFields);
    const templateSel = document.getElementById('outboxTemplateSelect');
    if (templateSel) templateSel.addEventListener('change', applySelectedTemplate);
    const saveTplBtn = document.getElementById('saveOutboxTemplateBtn');
    if (saveTplBtn) saveTplBtn.addEventListener('click', saveComposerAsTemplate);
    const delTplBtn = document.getElementById('deleteOutboxTemplateBtn');
    if (delTplBtn) delTplBtn.addEventListener('click', deleteSelectedTemplate);
    if (senderBtn) senderBtn.addEventListener('click', openSenderQueue);
    if (senderBtn2) senderBtn2.addEventListener('click', openSenderQueue);
  }

  function initSender() {
    const refreshBtn = document.getElementById('refreshSenderBtn');
    const syncBtn = document.getElementById('syncSenderBtn');
    const standaloneBtn = document.getElementById('openStandaloneSenderBtn');

    if (refreshBtn) refreshBtn.addEventListener('click', () => {
      renderSender();
      showToast('Sender queue refreshed.', 'success');
    });
    if (syncBtn) syncBtn.addEventListener('click', async () => {
      const list = document.getElementById('senderQueueList');
      const skeletonTimer = window.setTimeout(() => {
        if (list) {
          list.innerHTML = '<div class="skeleton-card" aria-hidden="true"></div><div class="skeleton-card" aria-hidden="true"></div>';
        }
      }, 140);
      let ok = false;
      try {
        ok = await syncNow(false);
      } finally {
        window.clearTimeout(skeletonTimer);
      }
      renderSender();
      if (ok) showToast('Queue synced.', 'success');
    });
    if (standaloneBtn) standaloneBtn.addEventListener('click', openStandaloneSender);
  }

  // --------------------------------------------------
  // Gmail: send approved emails from your own inbox, track replies
  // --------------------------------------------------
  const REPLY_CHECK_MS = 10 * 60 * 1000;
  let gmailState = { checked: false, configured: false, connected: false, email: '', canReadReplies: false, sentToday: 0, dailyCap: 0 };
  let gmailSending = {};
  let replyTimer = null;

  function gmailUrl(route) {
    return getSyncBase() + route + (route.indexOf('?') === -1 ? '?' : '&') + 'key=' + encodeURIComponent(settings.workspaceKey);
  }

  async function gmailPost(route, body) {
    const res = await fetch(gmailUrl(route), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body || {})
    });
    const payload = await res.json().catch(() => ({}));
    return { ok: res.ok && payload.ok !== false, status: res.status, payload };
  }

  async function refreshGmailStatus() {
    if (!syncEnabled() || backendAvailable !== true) {
      gmailState = { checked: true, configured: false, connected: false, email: '', canReadReplies: false, sentToday: 0, dailyCap: 0 };
    } else {
      try {
        const res = await fetch(gmailUrl('/api/google/status'), { headers: { Accept: 'application/json' }, cache: 'no-store' });
        const payload = await res.json().catch(() => null);
        if (res.ok && payload && payload.ok) {
          gmailState = {
            checked: true,
            configured: !!payload.configured,
            connected: !!payload.connected,
            email: payload.email || '',
            canReadReplies: !!payload.canReadReplies,
            sentToday: Number(payload.sentToday) || 0,
            dailyCap: Number(payload.dailyCap) || 0
          };
        } else {
          gmailState = { ...gmailState, checked: true, configured: false, connected: false };
        }
      } catch (e) {
        gmailState = { ...gmailState, checked: true };
      }
    }
    renderGmailCard();
    renderOutbox();
    return gmailState;
  }

  function renderGmailCard() {
    const status = document.getElementById('gmailStatusText');
    const meta = document.getElementById('gmailMeta');
    const connectBtn = document.getElementById('connectGmailBtn');
    const disconnectBtn = document.getElementById('disconnectGmailBtn');
    const checkBtn = document.getElementById('checkRepliesBtn');
    const pill = document.getElementById('gmailPill');
    if (!status) return;
    const show = (el, on) => { if (el) el.style.display = on ? '' : 'none'; };
    if (!syncEnabled() || backendAvailable !== true) {
      status.textContent = 'Turn on sync (above) first. Gmail connects to a shared workspace, so the whole team can send from the inbox you connect.';
      show(connectBtn, false); show(disconnectBtn, false); show(checkBtn, false);
      if (pill) { pill.textContent = 'Not connected'; pill.className = 'sync-pill'; }
      if (meta) meta.textContent = '';
      return;
    }
    if (gmailState.connected) {
      status.innerHTML = 'Approved emails send from <strong>' + escapeHtml(gmailState.email || 'your Gmail') + '</strong> when someone presses <strong>Send with Gmail</strong>. '
        + (gmailState.canReadReplies ? 'Replies are checked every 10 minutes: the lead moves to Replied and follow-up reminders stop.' : 'Reply tracking is off because read permission was not granted. Reconnect to turn it on.');
      show(connectBtn, true); if (connectBtn) connectBtn.textContent = 'Reconnect';
      show(disconnectBtn, true); show(checkBtn, gmailState.canReadReplies);
      if (pill) { pill.textContent = 'Connected'; pill.className = 'sync-pill on'; }
      if (meta) meta.textContent = gmailState.dailyCap ? `${gmailState.sentToday} of ${gmailState.dailyCap} sent today` : '';
    } else {
      status.textContent = gmailState.configured
        ? 'Connect a Gmail or Google Workspace inbox to send approved emails straight from Posterix and track replies automatically. Nothing sends until you press Send.'
        : 'Gmail sending is not set up on this server yet. The owner adds a Google sign-in key (see GMAIL-SETUP.md), then a Connect button appears here.';
      show(connectBtn, gmailState.configured); if (connectBtn) connectBtn.textContent = 'Connect Gmail';
      show(disconnectBtn, false); show(checkBtn, false);
      if (pill) { pill.textContent = 'Not connected'; pill.className = 'sync-pill'; }
      if (meta) meta.textContent = '';
    }
  }

  async function connectGmail() {
    if (!syncEnabled()) { showToast('Turn on sync first, then connect Gmail.', 'error'); return; }
    await syncNow(true);
    const back = location.origin + location.pathname;
    window.location.href = gmailUrl('/api/google/connect?return=' + encodeURIComponent(back));
  }

  async function disconnectGmail() {
    if (!window.confirm('Disconnect ' + (gmailState.email || 'Gmail') + '? Posterix will stop sending and checking replies for this workspace.')) return;
    const r = await gmailPost('/api/google/disconnect');
    showToast(r.ok ? 'Gmail disconnected.' : 'Could not disconnect right now.', r.ok ? 'success' : 'error');
    refreshGmailStatus();
  }

  async function sendWithGmail(item) {
    if (gmailSending[item.id]) return;
    const to = extractEmail(item.recipient);
    if (!gmailState.connected) { showToast('Connect Gmail in Accounts first.', 'error'); return; }
    if (!to || !String(item.subject || '').trim()) { showToast('This email needs an address and a subject. Edit it first.', 'error'); return; }
    if (!window.confirm(`Send this email now?\n\nFrom: ${gmailState.email}\nTo: ${to}\nSubject: ${item.subject}`)) return;
    gmailSending[item.id] = true;
    renderOutbox();
    try {
      await syncNow(true); // make sure the server has the approved version
      const r = await gmailPost('/api/email/send', { id: item.id });
      await syncNow(true);
      if (r.ok) {
        if (r.payload.dailyCap) { gmailState.sentToday = r.payload.sentToday; renderGmailCard(); }
        pulseOutboxCard(item.id);
        showToast('Sent from ' + gmailState.email + '.', 'success');
      } else {
        if (r.payload.code === 'NOT_CONNECTED') refreshGmailStatus();
        showToast(r.payload.error || 'Could not send with Gmail.', 'error');
      }
    } catch (e) {
      showToast('Could not reach the server. Nothing was sent.', 'error');
    } finally {
      delete gmailSending[item.id];
      renderOutbox();
    }
  }

  async function checkGmailReplies(silent) {
    if (!gmailState.connected || !gmailState.canReadReplies || !syncEnabled()) return;
    const hasWaiting = (data.outbox || []).some((m) => m.status === 'sent' && m.gmailThreadId && !m.repliedAt && !m.bouncedAt);
    if (silent && !hasWaiting) return;
    try {
      const r = await gmailPost('/api/email/check-replies');
      if (!r.ok) { if (!silent) showToast(r.payload.error || 'Could not check replies.', 'error'); return; }
      const { replies, bounces } = r.payload;
      if (replies || bounces) await syncNow(true);
      if (replies || bounces || !silent) {
        const parts = [];
        parts.push(replies ? `${replies} new repl${replies === 1 ? 'y' : 'ies'}` : 'No new replies');
        if (bounces) parts.push(`${bounces} bounced`);
        showToast(parts.join(', ') + '.', replies ? 'success' : (bounces ? 'error' : 'success'));
      }
    } catch (e) {
      if (!silent) showToast('Could not check replies right now.', 'error');
    }
  }

  async function afterSyncStart() {
    refreshAiStatus();
    refreshPostingStatus();
    await refreshGmailStatus();
    clearInterval(replyTimer);
    if (gmailState.connected) {
      checkGmailReplies(true);
      replyTimer = setInterval(function () { checkGmailReplies(true); }, REPLY_CHECK_MS);
    }
  }

  function handleGmailReturn() {
    const params = new URLSearchParams(location.search);
    const result = params.get('gmail');
    if (!result) return;
    params.delete('gmail');
    const qs = params.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) { /* ignore */ }
    const messages = {
      connected: ['Gmail connected. Approved emails can now be sent from Posterix.', 'success'],
      cancelled: ['Gmail was not connected.', 'error'],
      expired: ['That sign-in link expired. Press Connect Gmail again.', 'error'],
      'missing-permission': ['Gmail needs permission to send. Connect again and allow it.', 'error'],
      error: ['Could not connect Gmail. Try again.', 'error']
    };
    const m = messages[result] || messages.error;
    if (initTabs.activate) initTabs.activate('accounts', { scroll: false });
    showToast(m[0], m[1]);
  }

  function initGmail() {
    const connectBtn = document.getElementById('connectGmailBtn');
    const disconnectBtn = document.getElementById('disconnectGmailBtn');
    const checkBtn = document.getElementById('checkRepliesBtn');
    if (connectBtn) connectBtn.addEventListener('click', connectGmail);
    if (disconnectBtn) disconnectBtn.addEventListener('click', disconnectGmail);
    if (checkBtn) checkBtn.addEventListener('click', () => checkGmailReplies(false));
    renderGmailCard();
    handleGmailReturn();
  }


  // --------------------------------------------------
  // Real posting + stats (Bluesky free, Zernio for the rest, X off by default)
  // --------------------------------------------------
  const PLATFORM_LABELS = { bluesky: 'Bluesky', instagram: 'Instagram', threads: 'Threads', linkedin: 'LinkedIn', facebook: 'Facebook', tiktok: 'TikTok', youtube: 'YouTube', pinterest: 'Pinterest', twitter: 'X (Twitter)' };
  const NEEDS_MEDIA = ['instagram', 'tiktok', 'youtube', 'pinterest'];
  const X_POST_USD = 0.015;
  const X_LINK_POST_USD = 0.2;
  let postingState = { checked: false, available: false, providers: { bluesky: true, zernio: false }, x: { posting: false, stats: false }, accounts: [], postedToday: 0, dailyCap: 0, warning: '' };
  let postingBusy = {};
  let openPublishPanel = '';

  function platformLabel(p) { return PLATFORM_LABELS[p] || p || 'Account'; }
  function draftHasLink(text) { return /https?:\/\/\S+/i.test(String(text || '')); }

  async function refreshPostingStatus() {
    if (!syncEnabled() || backendAvailable !== true) {
      postingState = { ...postingState, checked: true, available: false, accounts: [] };
    } else {
      try {
        const res = await fetch(gmailUrl('/api/social/status'), { headers: { Accept: 'application/json' }, cache: 'no-store' });
        const payload = await res.json().catch(() => null);
        if (res.ok && payload && payload.ok) {
          postingState = {
            checked: true, available: true,
            providers: payload.providers || { bluesky: true, zernio: false },
            x: payload.x || { posting: false, stats: false },
            accounts: Array.isArray(payload.accounts) ? payload.accounts : [],
            postedToday: Number(payload.postedToday) || 0,
            dailyCap: Number(payload.dailyCap) || 0,
            warning: payload.warning || ''
          };
        } else {
          postingState = { ...postingState, checked: true, available: false, accounts: [] };
        }
      } catch (e) {
        postingState = { ...postingState, checked: true };
      }
    }
    renderPostingCard();
    renderDraftsList();
    return postingState;
  }

  function postingOptions() {
    const opts = [{ value: 'bluesky', label: 'Bluesky (free, direct)' }];
    const z = postingState.providers.zernio;
    ['threads', 'linkedin', 'facebook', 'instagram', 'tiktok', 'youtube', 'pinterest'].forEach((p) => {
      opts.push({ value: p, label: platformLabel(p) + (z ? ' (via Zernio)' : ' (needs Zernio key)'), disabled: !z });
    });
    opts.push({ value: 'twitter', label: postingState.x.posting ? 'X (Twitter) (paid per post)' : 'X (Twitter) (off: costs money)', disabled: !z || !postingState.x.posting });
    return opts;
  }

  function renderPostingCard() {
    const status = document.getElementById('postingStatusText');
    const list = document.getElementById('postingAccounts');
    const connectBox = document.getElementById('postingConnect');
    const pill = document.getElementById('postingPill');
    const select = document.getElementById('postingPlatformSelect');
    const meta = document.getElementById('postingMeta');
    if (!status) return;
    renderXImportMeta();
    if (!syncEnabled() || backendAvailable !== true) {
      status.textContent = 'Turn on sync (above) first. Connected accounts belong to the shared workspace, so your team can post from them too.';
      if (connectBox) connectBox.style.display = 'none';
      if (list) list.innerHTML = '';
      if (pill) { pill.textContent = 'Not connected'; pill.className = 'sync-pill'; }
      return;
    }
    const accounts = postingState.accounts;
    if (pill) {
      pill.textContent = accounts.length ? accounts.length + ' connected' : 'Not connected';
      pill.className = 'sync-pill' + (accounts.length ? ' on' : '');
    }
    const zernioLine = postingState.providers.zernio
      ? 'Threads, LinkedIn, Facebook, Instagram, TikTok, YouTube and Pinterest connect through Zernio (2 accounts free).'
      : 'Bluesky works now. To add Threads, LinkedIn, Instagram and more, the owner adds a free Zernio key (see POSTING-SETUP.md).';
    status.textContent = (accounts.length ? 'Drafts can now be posted from the Drafts tab. ' : 'Connect an account to post drafts straight from Posterix. ') + zernioLine
      + (postingState.warning ? ' (' + postingState.warning + ')' : '');
    if (connectBox) connectBox.style.display = '';
    if (select) {
      const current = select.value || 'bluesky';
      select.innerHTML = postingOptions().map((o) => `<option value="${escapeHtml(o.value)}" ${o.disabled ? 'disabled' : ''}>${escapeHtml(o.label)}</option>`).join('');
      const still = postingOptions().find((o) => o.value === current && !o.disabled);
      select.value = still ? current : 'bluesky';
    }
    updatePostingConnectForm();
    if (meta) meta.textContent = postingState.dailyCap ? `${postingState.postedToday} of ${postingState.dailyCap} posts today` : '';
    if (list) {
      list.innerHTML = accounts.map((a) => `
        <div class="account-card">
          <div class="account-card-top">
            <div>
              <span class="account-platform">${escapeHtml(a.label || platformLabel(a.platform))}</span>
              <p class="account-handle">${escapeHtml(a.username ? '@' + String(a.username).replace(/^@/, '') : (a.displayName || 'Connected account'))}</p>
              <p class="small-muted" style="margin-top:8px;">${a.provider === 'bluesky' ? 'Direct, free' : 'Via Zernio'}${a.platform === 'twitter' ? ' · X charges per post' : ''}${NEEDS_MEDIA.includes(a.platform) ? ' · needs a picture or video' : ''}</p>
            </div>
            <span class="conn-badge ${a.needsReconnect ? 'conn-not_connected' : 'conn-connected'}">${a.needsReconnect ? 'Reconnect' : 'Connected'}</span>
          </div>
          <div class="account-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-posting-disconnect="${escapeHtml(a.id)}">Disconnect</button>
          </div>
        </div>`).join('');
      list.querySelectorAll('[data-posting-disconnect]').forEach((btn) => {
        btn.addEventListener('click', () => disconnectPostingAccount(btn.getAttribute('data-posting-disconnect')));
      });
    }
  }

  function updatePostingConnectForm() {
    const select = document.getElementById('postingPlatformSelect');
    const fields = document.getElementById('blueskyFields');
    const hint = document.getElementById('postingPlatformHint');
    const btn = document.getElementById('postingConnectBtn');
    const p = select ? select.value : 'bluesky';
    if (fields) fields.style.display = p === 'bluesky' ? '' : 'none';
    if (btn) btn.textContent = p === 'bluesky' ? 'Connect Bluesky' : 'Connect ' + platformLabel(p);
    if (hint) {
      hint.textContent = p === 'bluesky' ? 'Free with no limits from Posterix. Posts go out the moment you confirm.'
        : p === 'twitter' ? 'Needs a card on Zernio. X bills about $0.015 a post, $0.20 with a link.'
        : NEEDS_MEDIA.includes(p) ? 'You sign in on ' + platformLabel(p) + '\'s own page. Posts there need a picture or video, which comes next.'
        : 'You sign in on ' + platformLabel(p) + '\'s own page. Uses one of Zernio\'s 2 free accounts.';
    }
  }

  async function connectPosting() {
    const select = document.getElementById('postingPlatformSelect');
    const platform = select ? select.value : 'bluesky';
    if (!syncEnabled()) { showToast('Turn on sync first.', 'error'); return; }
    if (platform === 'bluesky') {
      const handleEl = document.getElementById('blueskyHandleInput');
      const passEl = document.getElementById('blueskyPasswordInput');
      const identifier = (handleEl ? handleEl.value : '').trim();
      const appPassword = (passEl ? passEl.value : '').trim();
      if (!identifier || !appPassword) { showToast('Add your Bluesky handle and an app password.', 'error'); return; }
      const btn = document.getElementById('postingConnectBtn');
      if (btn) btn.disabled = true;
      try {
        const r = await gmailPost('/api/social/bluesky', { identifier, appPassword });
        if (r.ok) {
          if (passEl) passEl.value = '';
          showToast('Bluesky connected as @' + (r.payload.account && r.payload.account.username || identifier) + '.', 'success');
          await refreshPostingStatus();
        } else {
          showToast(r.payload.error || 'Could not connect Bluesky.', 'error');
        }
      } catch (e) {
        showToast('Could not reach the server.', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }
    await syncNow(true);
    const back = location.origin + location.pathname;
    window.location.href = gmailUrl('/api/social/connect?platform=' + encodeURIComponent(platform) + '&return=' + encodeURIComponent(back));
  }

  async function disconnectPostingAccount(id) {
    const a = postingState.accounts.find((x) => x.id === id);
    if (!a) return;
    if (!window.confirm(`Disconnect ${a.label || platformLabel(a.platform)}${a.username ? ' @' + a.username : ''}? Posterix will stop posting to it.`)) return;
    const r = await gmailPost('/api/social/disconnect', { accountId: id });
    showToast(r.ok ? 'Disconnected.' : (r.payload.error || 'Could not disconnect right now.'), r.ok ? 'success' : 'error');
    refreshPostingStatus();
  }

  function handleSocialReturn() {
    const params = new URLSearchParams(location.search);
    const result = params.get('social');
    if (!result) return;
    params.delete('social');
    const qs = params.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) { /* ignore */ }
    const messages = {
      connected: ['Account connected. You can post drafts to it now.', 'success'],
      cancelled: ['The account was not connected.', 'error'],
      expired: ['That sign-in link expired. Press Connect again.', 'error'],
      'not-configured': ['Zernio is not set up on this server yet.', 'error'],
      'x-off': ['Posting to X is switched off because it costs money.', 'error'],
      'x-needs-card': ['Connecting X needs a card on Zernio, because X charges per post. Nothing was charged.', 'error'],
      'needs-card': ['Zernio\'s 2 free accounts are used. Disconnect one, or add a card on Zernio. Nothing was charged.', 'error'],
      error: ['Could not connect that account. Try again.', 'error']
    };
    const m = messages[result] || messages.error;
    if (initTabs.activate) initTabs.activate('accounts', { scroll: false });
    showToast(m[0], m[1]);
  }

  // ----- Publishing from a draft -----
  function compactNumber(n) {
    const v = Number(n) || 0;
    if (v >= 1e6) return (v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'm';
    if (v >= 1e4) return Math.round(v / 1e3) + 'k';
    if (v >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(v);
  }
  function statsLine(s) {
    if (!s) return '';
    const parts = [];
    const add = (v, one, many) => { if (typeof v === 'number') parts.push(compactNumber(v) + ' ' + (v === 1 ? one : many)); };
    add(s.impressions, 'impression', 'impressions');
    add(s.views, 'view', 'views');
    add(s.engagements, 'engagement', 'engagements');
    add(s.likes, 'like', 'likes');
    if (typeof s.reposts === 'number') { add(s.reposts, 'repost', 'reposts'); add(s.shares, 'share', 'shares'); }
    else add(s.shares, 'repost', 'reposts');
    add(s.comments, 'reply', 'replies');
    add(s.replies, 'reply', 'replies');
    add(s.clicks, 'click', 'clicks');
    add(s.urlClicks, 'link click', 'link clicks');
    return parts.join(' · ');
  }

  function renderDraftPostingHtml(draft) {
    const posts = Array.isArray(draft.posts) ? draft.posts : [];
    const rows = posts.map((p) => {
      const label = platformLabel(p.platform) + (p.handle ? ' @' + String(p.handle).replace(/^@/, '') : '');
      const when = p.status === 'scheduled' && p.scheduledFor ? 'Scheduled for ' + new Date(p.scheduledFor).toLocaleString() : (p.status === 'failed' ? 'Failed' : 'Posted');
      const link = p.url ? ` · <a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">View post</a>` : '';
      const stats = p.stats ? ' · ' + escapeHtml(statsLine(p.stats)) : '';
      const err = p.status === 'failed' && p.error ? ': ' + escapeHtml(p.error) : '';
      return `<p class="draft-post-row ${p.status === 'failed' ? 'is-failed' : ''}"><strong>${escapeHtml(when)}</strong> to ${escapeHtml(label)}${err}${link}${stats}</p>`;
    });
    if (draft.xStats) {
      rows.push(`<p class="draft-post-row"><strong>X, from your export</strong>${draft.xStats.url ? ` · <a href="${escapeHtml(draft.xStats.url)}" target="_blank" rel="noopener">View post</a>` : ''} · ${escapeHtml(statsLine(draft.xStats))}</p>`);
    }
    const canPublish = postingState.available && postingState.accounts.length && draft.status !== 'skip';
    const hasPublished = posts.some((p) => p.status === 'published');
    const actions = [];
    if (canPublish && openPublishPanel !== draft.id) actions.push(`<button class="btn btn-primary btn-sm" type="button" data-action="publish-open" data-id="${escapeHtml(draft.id)}">${hasPublished ? 'Post again' : 'Post'}</button>`);
    if (postingState.available && hasPublished) actions.push(`<button class="btn btn-ghost btn-sm" type="button" data-action="stats" data-id="${escapeHtml(draft.id)}" ${postingBusy['stats-' + draft.id] ? 'disabled' : ''}>Refresh stats</button>`);
    let panel = '';
    if (canPublish && openPublishPanel === draft.id) {
      const zernioAny = postingState.accounts.some((a) => a.provider === 'zernio');
      panel = `
        <div class="publish-panel" data-publish-panel="${escapeHtml(draft.id)}">
          <p class="small-muted" style="margin:0 0 8px;">Post to:</p>
          <div class="publish-targets">
            ${postingState.accounts.map((a) => {
              const blocked = NEEDS_MEDIA.includes(a.platform) || a.needsReconnect;
              return `<label class="publish-target ${blocked ? 'is-off' : ''}"><input type="checkbox" value="${escapeHtml(a.id)}" ${blocked ? 'disabled' : (a.platform === 'twitter' ? '' : 'checked')}> ${escapeHtml(a.label || platformLabel(a.platform))}${a.username ? ' @' + escapeHtml(String(a.username).replace(/^@/, '')) : ''}${a.platform === 'twitter' ? ' <span class="small-muted">(paid)</span>' : ''}${NEEDS_MEDIA.includes(a.platform) ? ' <span class="small-muted">(needs media)</span>' : ''}</label>`;
            }).join('')}
          </div>
          ${zernioAny ? `<div class="field mt-16"><label>When</label><input class="input" type="datetime-local" data-publish-when value="${escapeHtml(draft.scheduledDate ? draft.scheduledDate + 'T09:00' : '')}"><p class="field-hint">Leave empty to post now. Scheduling works for Zernio accounts; Bluesky posts go out right away.</p></div>` : ''}
          <div class="draft-actions mt-16">
            <button class="btn btn-primary btn-sm" type="button" data-action="publish-go" data-id="${escapeHtml(draft.id)}" ${postingBusy['pub-' + draft.id] ? 'disabled' : ''}>${postingBusy['pub-' + draft.id] ? 'Posting...' : 'Confirm and post'}</button>
            <button class="btn btn-ghost btn-sm" type="button" data-action="publish-close" data-id="${escapeHtml(draft.id)}">Cancel</button>
          </div>
        </div>`;
    }
    if (!rows.length && !actions.length && !panel) return '';
    return `<div class="draft-posting">${rows.join('')}${actions.length ? `<div class="draft-actions">${actions.join('')}</div>` : ''}${panel}</div>`;
  }

  function wireDraftPosting(container) {
    container.querySelectorAll('[data-action="publish-open"]').forEach((el) => el.addEventListener('click', () => { openPublishPanel = el.getAttribute('data-id'); renderDraftsList(); }));
    container.querySelectorAll('[data-action="publish-close"]').forEach((el) => el.addEventListener('click', () => { openPublishPanel = ''; renderDraftsList(); }));
    container.querySelectorAll('[data-action="publish-go"]').forEach((el) => el.addEventListener('click', () => publishDraftFromPanel(el.getAttribute('data-id'))));
    container.querySelectorAll('[data-action="stats"]').forEach((el) => el.addEventListener('click', () => refreshDraftStats(el.getAttribute('data-id'), false)));
  }

  async function publishDraftFromPanel(draftId) {
    const draft = data.drafts.find((d) => d.id === draftId);
    const panel = document.querySelector(`[data-publish-panel="${CSS.escape(draftId)}"]`);
    if (!draft || !panel || postingBusy['pub-' + draftId]) return;
    const ids = Array.from(panel.querySelectorAll('input[type="checkbox"]:checked')).map((i) => i.value);
    const targets = postingState.accounts.filter((a) => ids.includes(a.id));
    if (!targets.length) { showToast('Pick at least one account.', 'error'); return; }
    const whenEl = panel.querySelector('[data-publish-when]');
    const when = whenEl && whenEl.value ? new Date(whenEl.value) : null;
    if (when && !(when.getTime() > Date.now() + 60000)) { showToast('Pick a time in the future, or leave it empty to post now.', 'error'); return; }
    const xCount = targets.filter((a) => a.platform === 'twitter').length;
    const xCost = xCount * (draftHasLink(draft.content) ? X_LINK_POST_USD : X_POST_USD);
    const lines = [
      (when ? 'Schedule this post for ' + when.toLocaleString() + '?' : 'Post this now?'),
      '',
      'To: ' + targets.map((a) => (a.label || platformLabel(a.platform)) + (a.username ? ' @' + a.username : '')).join(', '),
      '',
      String(draft.content || '').slice(0, 240) + (String(draft.content || '').length > 240 ? '...' : '')
    ];
    if (xCount) lines.push('', `X fees: about $${xCost.toFixed(3)}${draftHasLink(draft.content) ? ' (posts with a link cost $0.20 each on X)' : ''}.`);
    if (!window.confirm(lines.join('\n'))) return;
    postingBusy['pub-' + draftId] = true;
    renderDraftsList();
    try {
      await syncNow(true); // the server posts the latest text
      const r = await gmailPost('/api/social/publish', { draftId, accountIds: ids, scheduledFor: when ? when.toISOString() : '', confirmCost: xCount > 0 });
      await syncNow(true);
      const results = (r.payload && r.payload.results) || [];
      const failed = results.filter((x) => x.status === 'failed');
      if (r.ok) {
        openPublishPanel = '';
        const done = results.length - failed.length;
        showToast(failed.length
          ? `${done} posted, ${failed.length} failed: ${failed[0].error || 'see the draft'}`
          : (when ? 'Scheduled on ' : 'Posted to ') + done + ' account' + (done === 1 ? '' : 's') + '.', failed.length ? 'error' : 'success');
        postingState.postedToday += done;
      } else {
        showToast((r.payload && r.payload.error) || 'Nothing was posted.', 'error');
      }
    } catch (e) {
      showToast('Could not reach the server. Nothing was posted.', 'error');
    } finally {
      delete postingBusy['pub-' + draftId];
      renderDraftsList();
      renderPostingCard();
    }
  }

  async function refreshDraftStats(draftId, silent) {
    if (postingBusy['stats-' + draftId]) return;
    postingBusy['stats-' + draftId] = true;
    if (!silent) renderDraftsList();
    try {
      const r = await gmailPost('/api/social/stats', { draftId });
      if (r.ok && r.payload.updated) await syncNow(true);
      if (!silent) {
        const xSkipped = r.ok && (r.payload.skipped || []).includes('x');
        showToast(!r.ok ? (r.payload.error || 'Could not refresh stats.')
          : r.payload.updated ? 'Stats updated.'
          : xSkipped ? 'X stats come from your X analytics upload (Accounts), which is free.'
          : 'No new numbers yet. Stats refresh at most every 30 minutes.', r.ok ? 'success' : 'error');
      }
    } catch (e) {
      if (!silent) showToast('Could not refresh stats right now.', 'error');
    } finally {
      delete postingBusy['stats-' + draftId];
      renderDraftsList();
    }
  }

  // ----- Free X stats: X's own analytics export -----
  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    const s = String(text || '').replace(/^\uFEFF/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
        else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && s[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some((v) => v !== '')) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.some((v) => v !== '')) rows.push(row);
    return rows;
  }

  const X_EXPORT_COLUMNS = {
    postId: ['post id', 'tweet id', 'id'],
    url: ['post link', 'tweet permalink', 'permalink', 'link'],
    text: ['post text', 'tweet text', 'text'],
    date: ['date', 'time', 'created at'],
    impressions: ['impressions'],
    engagements: ['engagements'],
    likes: ['likes'],
    replies: ['replies'],
    reposts: ['reposts', 'retweets'],
    bookmarks: ['bookmarks'],
    shares: ['shares'],
    profileVisits: ['profile visits', 'user profile clicks'],
    urlClicks: ['url clicks'],
    newFollows: ['new follows', 'follows']
  };
  const X_NUMBER_FIELDS = ['impressions', 'engagements', 'likes', 'replies', 'reposts', 'bookmarks', 'shares', 'profileVisits', 'urlClicks', 'newFollows'];

  function parseXExport(text) {
    const rows = parseCsv(text);
    if (rows.length < 2) return [];
    const header = rows[0].map((h) => h.trim().toLowerCase());
    const col = {};
    Object.keys(X_EXPORT_COLUMNS).forEach((k) => {
      const i = header.findIndex((h) => X_EXPORT_COLUMNS[k].includes(h));
      if (i >= 0) col[k] = i;
    });
    if (col.impressions === undefined || (col.postId === undefined && col.url === undefined && col.text === undefined)) return null;
    return rows.slice(1).map((r) => {
      const out = {};
      Object.keys(col).forEach((k) => { out[k] = String(r[col[k]] == null ? '' : r[col[k]]).trim(); });
      X_NUMBER_FIELDS.forEach((k) => { if (k in out) out[k] = Number(String(out[k]).replace(/[^0-9.\-]/g, '')) || 0; });
      if (!out.postId && out.url) { const m = out.url.match(/status\/(\d+)/); if (m) out.postId = m[1]; }
      if (out.postId) out.postId = out.postId.replace(/[^0-9]/g, '');
      return out;
    }).filter((r) => r.postId || r.text);
  }

  function matchKey(text) {
    return String(text || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60);
  }

  function importXAnalyticsText(text) {
    const parsed = parseXExport(text);
    if (parsed === null) return { error: 'That file does not look like X\'s analytics export (no Impressions column).' };
    const now = new Date().toISOString();
    let matched = 0;
    const byId = {};
    data.postStats.forEach((s) => { byId[s.id] = s; });
    parsed.forEach((row) => {
      const id = 'x_' + (row.postId || matchKey(row.text).replace(/[^a-z0-9]/g, '').slice(0, 40));
      const rec = { ...(byId[id] || {}), ...row, id, platform: 'twitter', source: 'x-export', importedAt: now, updatedAt: now };
      if (!byId[id]) data.postStats.push(rec); else Object.assign(byId[id], rec);
      byId[id] = rec;
      // Match to a draft: by the post id Posterix got when posting, else by the opening words.
      const key = matchKey(row.text);
      const draft = data.drafts.find((d) => (d.posts || []).some((p) => p.platform === 'twitter' && row.postId && (p.postId === row.postId || String(p.url || '').indexOf('/status/' + row.postId) !== -1)))
        || data.drafts.find((d) => d.xStats && row.postId && d.xStats.postId === row.postId)
        || (key.length >= 20 ? data.drafts.find((d) => { const k = matchKey(d.content); return k.length >= 20 && (k.startsWith(key.slice(0, 40)) || key.startsWith(k.slice(0, 40))); }) : null);
      if (draft) {
        const s = { source: 'x-export', at: now, postId: row.postId || '', url: row.url || (row.postId ? 'https://x.com/i/status/' + row.postId : '') };
        X_NUMBER_FIELDS.forEach((k) => { if (typeof row[k] === 'number') s[k] = row[k]; });
        draft.xStats = s;
        draft.updatedAt = now;
        matched += 1;
      }
    });
    saveData();
    return { rows: parsed.length, matched };
  }

  function renderXImportMeta() {
    const meta = document.getElementById('xImportMeta');
    if (!meta) return;
    const rows = (data.postStats || []).filter((s) => s.platform === 'twitter');
    if (!rows.length) { meta.textContent = 'No X export uploaded yet.'; return; }
    const sum = (k) => rows.reduce((t, r) => t + (Number(r[k]) || 0), 0);
    const last = rows.reduce((m, r) => (r.importedAt > m ? r.importedAt : m), '');
    meta.textContent = `${rows.length} X posts · ${compactNumber(sum('impressions'))} impressions · ${compactNumber(sum('engagements'))} engagements${last ? ' · updated ' + new Date(last).toLocaleDateString() : ''}`;
  }

  function initPosting() {
    const select = document.getElementById('postingPlatformSelect');
    const btn = document.getElementById('postingConnectBtn');
    const file = document.getElementById('xAnalyticsFile');
    if (select) select.addEventListener('change', updatePostingConnectForm);
    if (btn) btn.addEventListener('click', connectPosting);
    if (file) file.addEventListener('change', () => {
      const f = file.files && file.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const r = importXAnalyticsText(String(reader.result || ''));
        file.value = '';
        if (r.error) { showToast(r.error, 'error'); return; }
        showToast(`Imported ${r.rows} X post${r.rows === 1 ? '' : 's'}; ${r.matched} matched to drafts.`, 'success');
        renderXImportMeta();
        renderDraftsList();
      };
      reader.readAsText(f);
    });
    renderPostingCard();
    handleSocialReturn();
  }

  // --------------------------------------------------
  // Today console: headline numbers, tabbed line chart, weekly bars
  // --------------------------------------------------
  const consoleState = { metric: 'drafts', range: 14, points: null, pickedWeek: -1 };
  const CONSOLE_METRICS = {
    drafts:  { title: 'Drafts written', sub: 'Every draft you save, day by day', unit: ['draft', 'drafts'], dates: () => (data.drafts || []).map((d) => d.createdAt) },
    sent:    { title: 'Messages sent', sub: 'Messages marked sent from your outbox', unit: ['message', 'messages'], dates: () => (data.outbox || []).filter((m) => m.status === 'sent').map((m) => m.sentAt || m.updatedAt) },
    replies: { title: 'Replies', sub: 'People who wrote back to a sent message', unit: ['reply', 'replies'], dates: () => (data.outbox || []).map((m) => m.repliedAt) },
    leads:   { title: 'New leads', sub: 'Leads added to your pipeline', unit: ['lead', 'leads'], dates: () => (data.leads || []).map((l) => l.createdAt) }
  };
  function consoleDayIndex(dateLike, today0) {
    const t = Date.parse(dateLike || '');
    if (!Number.isFinite(t)) return null;
    const d = new Date(t); d.setHours(0, 0, 0, 0);
    return Math.round((today0 - d.getTime()) / 86400000); // 0 = today
  }
  function consoleCounts(metric, days) {
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    const counts = new Array(days).fill(0);
    CONSOLE_METRICS[metric].dates().forEach((v) => {
      const i = consoleDayIndex(v, today0.getTime());
      if (i !== null && i >= 0 && i < days) counts[days - 1 - i] += 1;
    });
    return counts; // oldest first
  }
  function consoleShortDate(daysAgo) {
    const d = new Date(); d.setDate(d.getDate() - daysAgo);
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }
  function renderConsoleLine(animate) {
    const wrap = document.getElementById('consoleLineChart');
    if (!wrap) return;
    const svg = wrap.querySelector('svg');
    const { metric, range } = consoleState;
    const counts = consoleCounts(metric, range);
    const W = Math.max(240, wrap.clientWidth || 600), H = wrap.clientHeight || 210;
    const padL = 30, padR = 8, padT = 10, padB = 24;
    const max = Math.max(4, ...counts);
    const nice = Math.ceil(max / 4) * 4;
    const x = (i) => padL + (i * (W - padL - padR)) / Math.max(1, range - 1);
    const y = (v) => padT + (1 - v / nice) * (H - padT - padB);
    const target = counts.map((v, i) => [x(i), y(v)]);
    const total = counts.reduce((a, b) => a + b, 0);
    wrap.classList.toggle('has-data', total > 0);

    // Static parts: grid + labels
    let g = '';
    for (let k = 0; k <= 4; k++) {
      const v = (nice / 4) * k, yy = y(v);
      g += `<line class="grid-line" x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}"/>`;
      g += `<text class="axis-label" x="0" y="${yy + 4}">${v}</text>`;
    }
    const ticks = range <= 14 ? [range - 1, Math.round((range - 1) / 2), 0] : [range - 1, 28, 14, 0];
    ticks.forEach((daysAgo) => {
      const i = range - 1 - daysAgo;
      const anchor = i === 0 ? 'start' : (i === range - 1 ? 'end' : 'middle');
      g += `<text class="axis-label" x="${x(i)}" y="${H - 4}" text-anchor="${anchor}">${daysAgo === 0 ? 'Today' : consoleShortDate(daysAgo)}</text>`;
    });
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = g + '<path class="area"/><path class="line"/><circle class="dot" r="4"/>';
    const area = svg.querySelector('.area'), line = svg.querySelector('.line'), dot = svg.querySelector('.dot');
    const base = y(0);
    function draw(pts) {
      // smooth curve (monotone-ish) through points
      let d = `M${pts[0][0]},${pts[0][1]}`;
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        const cx = (x0 + x1) / 2;
        d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
      }
      line.setAttribute('d', d);
      area.setAttribute('d', `${d} L${pts[pts.length - 1][0]},${base} L${pts[0][0]},${base} Z`);
      dot.setAttribute('cx', pts[pts.length - 1][0]);
      dot.setAttribute('cy', pts[pts.length - 1][1]);
    }
    const from = (consoleState.points && consoleState.points.length === target.length) ? consoleState.points : target.map(([px]) => [px, base]);
    consoleState.points = target;
    if (!animate || prefersReducedMotion()) { draw(target); return; }
    cancelAnimationFrame(renderConsoleLine._raf);
    const t0 = performance.now(), dur = 520;
    (function step(now) {
      const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      draw(target.map(([tx, ty], i) => [tx, from[i][1] + (ty - from[i][1]) * e]));
      if (p < 1) renderConsoleLine._raf = requestAnimationFrame(step);
    })(t0);
  }
  function renderConsoleBars() {
    const box = document.getElementById('consoleBarChart');
    const read = document.getElementById('consoleBarsRead');
    if (!box) return;
    const m = CONSOLE_METRICS[consoleState.metric];
    const daily = consoleCounts(consoleState.metric, 56); // 8 weeks, oldest first
    const weeks = [];
    for (let w = 0; w < 8; w++) weeks.push(daily.slice(w * 7, w * 7 + 7).reduce((a, b) => a + b, 0));
    const max = Math.max(1, ...weeks);
    if (box.children.length !== 8) {
      box.innerHTML = weeks.map((_, i) => `<button type="button" class="bar${i === 7 ? ' is-current' : ''}" role="listitem"><span class="bar-fill" style="height:0%"></span><span class="bar-label"></span></button>`).join('');
      Array.from(box.children).forEach((el, i) => el.addEventListener('click', () => {
        consoleState.pickedWeek = consoleState.pickedWeek === i ? -1 : i;
        renderConsoleBars();
      }));
    }
    Array.from(box.children).forEach((el, i) => {
      const weeksAgo = 7 - i;
      const label = weeksAgo === 0 ? 'This week' : `Week of ${consoleShortDate(weeksAgo * 7 + 6)}`;
      el.querySelector('.bar-label').textContent = weeksAgo === 0 ? 'Now' : (() => { const d = new Date(); d.setDate(d.getDate() - (weeksAgo * 7 + 6)); return String(d.getDate()); })();
      el.setAttribute('aria-label', `${label}: ${weeks[i]} ${weeks[i] === 1 ? m.unit[0] : m.unit[1]}`);
      el.classList.toggle('is-picked', consoleState.pickedWeek === i);
      requestAnimationFrame(() => { el.querySelector('.bar-fill').style.height = Math.max(3, (weeks[i] / max) * 86) + '%'; });
    });
    if (read) {
      const i = consoleState.pickedWeek;
      read.textContent = i < 0 ? 'Tap a bar to read it'
        : `${7 - i === 0 ? 'This week' : 'Week of ' + consoleShortDate((7 - i) * 7 + 6)}: ${weeks[i]} ${weeks[i] === 1 ? m.unit[0] : m.unit[1]}`;
    }
  }

  // --------------------------------------------------
  // Today: greeting banner (with progress ring) and This week strip
  // --------------------------------------------------
  function weekStart(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); const wd = (x.getDay() + 6) % 7; x.setDate(x.getDate() - wd); return x; }
  function renderGreeting() {
    const now = new Date();
    const h = now.getHours();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('greetHello', h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
    const ws = weekStart(now).getTime();
    const inWeek = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) && t >= ws; };
    const outbox = data.outbox || [];
    const sentWeek = outbox.filter((m) => m.status === 'sent' && inWeek(m.sentAt || m.updatedAt)).length;
    const repliesWeek = outbox.filter((m) => inWeek(m.repliedAt)).length;
    const due = outbox.filter((m) => isFollowUpDue(m, Date.now())).length;
    const review = (data.drafts || []).filter((d) => d.status === 'review').length + outbox.filter((m) => m.status === 'draft').length;
    animateCount(document.getElementById('greetSent'), sentWeek);
    animateCount(document.getElementById('greetReplies'), repliesWeek);
    animateCount(document.getElementById('greetDue'), due);
    const bits = [];
    if (review) bits.push(`${review} ${review === 1 ? 'item needs' : 'items need'} your review`);
    if (due) bits.push(`${due} follow-up${due === 1 ? '' : 's'} due`);
    set('greetTitle', review || due ? 'Your pipeline is moving' : (sentWeek ? 'Nice work this week' : "Here's your day"));
    set('greetSub', bits.length ? bits.join(' · ') : 'Nothing is waiting on you right now.');
    // Ring: setup progress until setup is done, then reply rate (last 30 days)
    const steps = [data.clients.length > 0, data.accounts.length > 0, outbox.length > 0].filter(Boolean).length;
    let pct, label;
    if (steps < 3) { pct = Math.round((steps / 3) * 100); label = 'set up'; }
    else {
      const since = Date.now() - 30 * 86400000;
      const sent30 = outbox.filter((m) => m.status === 'sent' && Date.parse(m.sentAt || '') >= since).length;
      const rep30 = outbox.filter((m) => Date.parse(m.repliedAt || '') >= since).length;
      pct = sent30 ? Math.min(100, Math.round((rep30 / sent30) * 100)) : 0; label = 'reply rate';
    }
    const ring = document.getElementById('greetRing');
    if (ring) {
      ring.setAttribute('aria-label', `${pct}% ${label}`);
      const fill = ring.querySelector('.ring-fill');
      requestAnimationFrame(() => fill.setAttribute('stroke-dashoffset', String(100 - pct)));
    }
    const rv = document.getElementById('greetRingValue');
    if (rv) { rv.dataset.suffix = '%'; animateCount(rv, pct); }
    set('greetRingLabel', label);
  }
  function renderWeek() {
    const strip = document.getElementById('weekStrip');
    const list = document.getElementById('weekList');
    if (!strip || !list) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const ws = weekStart(today);
    const outbox = data.outbox || [];
    const dayOf = (v) => { const t = Date.parse(v || ''); if (!Number.isFinite(t)) return -1; const d = new Date(t); d.setHours(0, 0, 0, 0); return Math.round((d - ws) / 86400000); };
    const activity = new Array(7).fill(0), dueBy = new Array(7).fill(0);
    (data.drafts || []).forEach((d) => { const i = dayOf(d.createdAt); if (i >= 0 && i < 7) activity[i]++; });
    outbox.forEach((m) => { if (m.status === 'sent') { const i = dayOf(m.sentAt); if (i >= 0 && i < 7) activity[i]++; } });
    const dueItems = [];
    outbox.forEach((m) => {
      const at = followUpDueAt(m); if (!at) return;
      const i = Math.max(0, dayOf(new Date(at).toISOString()));
      if (i < 7) { dueBy[i]++; dueItems.push({ m, at }); }
    });
    const ti = Math.round((today - ws) / 86400000);
    strip.innerHTML = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(ws); d.setDate(d.getDate() + i);
      const wd = d.toLocaleDateString(undefined, { weekday: 'short' });
      const cls = ['day', i === ti ? 'is-today' : '', i < ti ? 'is-past' : ''].join(' ');
      const dots = (activity[i] ? '<i class="dot-act"></i>' : '') + (dueBy[i] ? '<i class="dot-due"></i>' : '');
      return `<div class="${cls}" role="listitem" aria-label="${wd} ${d.getDate()}: ${activity[i]} done, ${dueBy[i]} follow-ups due"><span class="day-wd">${wd}</span><span class="day-n">${d.getDate()}</span><span class="day-dots">${dots}</span></div>`;
    }).join('');
    dueItems.sort((a, b) => a.at - b.at);
    if (!dueItems.length) {
      list.innerHTML = '<li class="week-empty">No follow-ups due this week.</li>';
    } else {
      list.innerHTML = dueItems.slice(0, 4).map(({ m, at }) => {
        const late = at <= Date.now();
        const when = late ? 'Due now' : new Date(at).toLocaleDateString(undefined, { weekday: 'short' });
        return `<li><span class="week-item-dot${late ? ' is-late' : ''}"></span><span class="week-item-text">Follow up with <strong>${escapeHtml(m.recipient || 'contact')}</strong></span><span class="week-item-when">${when}</span></li>`;
      }).join('') + (dueItems.length > 4 ? `<li class="week-more">+${dueItems.length - 4} more in Outbox</li>` : '');
    }
  }

  function renderConsole(animate) {
    const m = CONSOLE_METRICS[consoleState.metric];
    const r = consoleState.range;
    const now = consoleCounts(consoleState.metric, r * 2);
    const cur = now.slice(r).reduce((a, b) => a + b, 0);
    const prev = now.slice(0, r).reduce((a, b) => a + b, 0);
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('consoleChartTitle', m.title);
    set('consoleChartSub', m.sub);
    animateCount(document.getElementById('consoleChartTotal'), cur);
    let note = `in the last ${r / 7} weeks`;
    if (prev > 0) { const pct = Math.round(((cur - prev) / prev) * 100); note += ` · ${pct >= 0 ? '+' : ''}${pct}% vs the ${r / 7} before`; }
    set('consoleChartNote', note);
    // KPI footnotes
    set('kpiDraftDelta', '+' + consoleCounts('drafts', 7).reduce((a, b) => a + b, 0));
    const newLeads = consoleCounts('leads', 7).reduce((a, b) => a + b, 0);
    set('kpiLeadFoot', newLeads ? `${newLeads} added this week` : 'In your pipeline');
    renderConsoleLine(animate);
    renderConsoleBars();
    renderGreeting();
    renderWeek();
  }
  (function wireConsole() {
    const metricTabs = document.getElementById('consoleMetricTabs');
    const rangeTabs = document.getElementById('consoleRangeTabs');
    function press(group, btn) { group.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-pressed', String(b === btn))); }
    if (metricTabs) metricTabs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-metric]'); if (!b) return;
      press(metricTabs, b); consoleState.metric = b.dataset.metric; consoleState.pickedWeek = -1; renderConsole(true);
    });
    if (rangeTabs) rangeTabs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-range]'); if (!b) return;
      press(rangeTabs, b); consoleState.range = Number(b.dataset.range); consoleState.points = null; renderConsole(true);
    });
    let t = 0;
    window.addEventListener('resize', () => { cancelAnimationFrame(t); t = requestAnimationFrame(() => { consoleState.points = null; renderConsoleLine(false); }); }, { passive: true });
  })();

  // --------------------------------------------------
  // Render
  // --------------------------------------------------
  function renderToday() {
    const datePill = document.getElementById('todayDatePill');
    const activeEl = document.getElementById('todayActiveClient');
    const draftCountEl = document.getElementById('todayDraftCount');
    const reviewCountEl = document.getElementById('todayReviewCount');
    const approvedCountEl = document.getElementById('todayApprovedCount');
    const leadCountEl = document.getElementById('todayLeadCount');
    const accountBox = document.getElementById('todayAccountStatus');
    const setupClient = document.getElementById('setupClientItem');
    const setupAccount = document.getElementById('setupAccountItem');
    const setupOutbox = document.getElementById('setupOutboxItem');
    const setupFill = document.getElementById('setupProgressFill');
    const setupLabel = document.getElementById('setupProgressLabel');
    const setupBar = document.getElementById('setupProgressBar');
    const now = new Date();

    const reviewCount = data.drafts.filter((draft) => draft.status === 'review').length
      + (data.outbox || []).filter((item) => item.status === 'draft').length;
    const approvedCount = (data.outbox || []).filter((item) => item.status === 'approved' || item.status === 'sending').length;

    if (datePill) {
      datePill.textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    }
    const active = getActiveClient();
    if (activeEl) activeEl.textContent = active ? active.name : 'None selected';
    animateCount(draftCountEl, data.drafts.length);
    animateCount(reviewCountEl, reviewCount);
    animateCount(approvedCountEl, approvedCount);
    animateCount(leadCountEl, data.leads.length);

    const activeAccount = getActiveAccount();
    if (accountBox) {
      if (!activeAccount) {
        accountBox.innerHTML = `
          <div class="account-status-card">
            <p class="account-status-name">No account added</p>
            <p class="account-status-meta">Add your X/Twitter account in Accounts so approved messages have a destination.</p>
            <div style="margin-top:12px;"><button class="btn btn-primary btn-sm" type="button" data-go-tab="accounts">Add account</button></div>
          </div>`;
      } else {
        const connected = activeAccount.status === 'connected';
        accountBox.innerHTML = `
          <div class="account-status-card">
            <div class="account-status-top">
              <span class="account-status-name">${escapeHtml(activeAccount.platform || 'Account')}</span>
              <span class="conn-badge ${connected ? 'conn-connected' : 'conn-not_connected'}">${connected ? 'Connected' : 'Not connected'}</span>
            </div>
            <p class="account-status-meta">${escapeHtml(activeAccount.handle || 'No handle added')}</p>
            <p class="account-status-meta" style="margin-top:8px;">${connected ? 'Ready to use for approved actions when you are logged in on this browser.' : 'Log in to this account in Chrome, then mark it connected in Accounts.'}</p>
          </div>`;
      }
      wireGoTabButtons(accountBox);
    }

    if (setupClient) setupClient.classList.toggle('done', data.clients.length > 0);
    if (setupAccount) setupAccount.classList.toggle('done', data.accounts.length > 0);
    if (setupOutbox) setupOutbox.classList.toggle('done', data.outbox.length > 0);

    const stepsDone = [data.clients.length > 0, data.accounts.length > 0, data.outbox.length > 0].filter(Boolean).length;
    if (setupFill) setupFill.style.width = Math.round((stepsDone / 3) * 100) + '%';
    if (setupLabel) setupLabel.textContent = stepsDone + ' of 3';
    if (setupBar) {
      setupBar.setAttribute('aria-valuenow', String(stepsDone));
      setupBar.classList.toggle('is-complete', stepsDone === 3);
    }
    renderConsole(true);
  }

  function renderAll() {
    renderClients();
    renderOutreach();
    renderCampaigns();
    renderDraftsHeader();
    renderDraftsList();
    renderAccounts();
    renderOutbox();
    renderToday();
  }

  // --------------------------------------------------
  // Interface chrome (sticky header + dock alignment)
  // --------------------------------------------------
  function initInterfaceChrome() {
    const header = document.getElementById('appHeader');
    const dock = document.getElementById('mainDock');

    document.querySelectorAll('.panel .panel-header h2').forEach((heading) => {
      if (!heading.querySelector('.title-dot')) {
        const dot = document.createElement('span');
        dot.className = 'title-dot';
        dot.textContent = '.';
        heading.appendChild(dot);
      }
    });

    if (header) {
      let headerTick = false;
      const syncHeader = () => {
        header.classList.toggle('is-scrolled', window.scrollY > 8);
        headerTick = false;
      };
      syncHeader();
      window.addEventListener('scroll', () => {
        if (headerTick) return;
        headerTick = true;
        window.requestAnimationFrame(syncHeader);
      }, { passive: true });
    }

    if (dock) {
      positionDockIndicator(false);
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => positionDockIndicator(false)).catch(() => {});
      }
      let resizeTick = 0;
      window.addEventListener('resize', () => {
        if (resizeTick) window.cancelAnimationFrame(resizeTick);
        resizeTick = window.requestAnimationFrame(() => {
          resizeTick = 0;
          positionDockIndicator(false);
        });
      }, { passive: true });
    }
  }

  // --------------------------------------------------
  // PWA install
  // --------------------------------------------------
  let deferredInstallPrompt = null;

  function initPWA() {
    const installBtn = document.getElementById('installAppBtn');
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

    function hideInstall() {
      if (installBtn) installBtn.style.display = 'none';
    }
    function showInstall(label) {
      if (!installBtn) return;
      installBtn.style.display = 'inline-flex';
      const text = label || 'Install';
      const labelEl = installBtn.querySelector('[data-install-label]');
      if (labelEl) labelEl.textContent = text;
      else installBtn.textContent = text;
      installBtn.setAttribute('aria-label', text);
    }

    if (isStandalone) {
      hideInstall();
    } else {
      // Show by default; click gives instructions if prompt isn't available.
      showInstall('Install');
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      showInstall('Install');
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      hideInstall();
      showToast('Posterix installed.', 'success');
    });

    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        if (deferredInstallPrompt) {
          deferredInstallPrompt.prompt();
          try {
            await deferredInstallPrompt.userChoice;
          } catch (_) { /* ignore */ }
          deferredInstallPrompt = null;
          return;
        }
        // Fallback instructions (iOS / file:// / unsupported context)
        const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
        if (isIOS) {
          window.alert('To install Posterix on iPhone/iPad:\n\n1. Open this page in Safari.\n2. Tap the Share button.\n3. Tap "Add to Home Screen".\n\nNote: for full app install (offline + icon) Posterix needs to be opened from a web link (https), not just a local file.');
        } else {
          window.alert('To install Posterix:\n\n- On desktop Chrome/Edge: open this page over http/https and use the install icon in the address bar (or this button).\n- On Android Chrome: open the menu and tap "Add to Home screen" / "Install app".\n\nImportant: service worker/offline install works when Posterix is served from a local server or a website (https). If you opened posterix.html as a local file, it will still work in the browser, but install/offline features may be limited.');
        }
      });
    }
  }

  // --------------------------------------------------
  // Init
  // --------------------------------------------------
  function init() {
    try {
      loadData();
      initTabs();
      initDataActions();
      initClients();
      initOutreach();
      initLeadLists();
      initAi();
      initCampaigns();
      initDrafts();
      initAccounts();
      initOutbox();
      initSender();
      initWorkspaces();
      initSyncUI();
      initPWA();
      renderAll();
      initInterfaceChrome();
      lastKnownApprovedIds = new Set((data.outbox || []).filter((m) => m.status === 'approved').map((m) => m.id));
      initGmail();
      initPosting();
      startApp();
    } catch (err) {
      console.error('Posterix init failed', err);
      showToast('Posterix hit a script error. Refresh after the fix.', 'error');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.Posterix = {
    getData: () => JSON.parse(JSON.stringify(data)),
    version: DATA_VERSION
  };
})();
