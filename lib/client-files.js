/**
 * Files a client sends from their private page.
 *
 * With Vercel Blob connected (BLOB_READ_WRITE_TOKEN or BLOB_STORE_ID), photos,
 * videos and documents go straight from the client's device to a private Blob
 * store through a link that allows one file, of the size they said, for an
 * hour. Without it, only photos work: they are made smaller on the client's
 * device and kept next to the workspace.
 *
 * Every file is listed in one ledger, so the free allowance can't be used up
 * by accident (going over it closes a free Blob store for 30 days) and a file
 * can only be opened by the team it was sent to. Files are removed after 60 days.
 *
 * The free plan also counts uploads (2,000 operations a month; a file that
 * removes itself takes two) and downloads (10 GB a month), so both stop short of that.
 *
 * Store keys: clientfiles:blob             every file in the Blob store
 *             clientfiles:out              how much was opened from it, by day
 *             clientfiles:<workspace key>  photos kept next to the workspace
 *             clientfile:<file id>         one such photo
 */
const MB = 1024 * 1024;
const KEEP_DAYS = 60;
const DAY_MS = 864e5;
const PHOTO_MAX = 1.5 * MB;      // one photo kept next to the workspace
const PHOTO_ROOM = 20 * MB;      // all of them, per workspace
const FILE_MAX = 200 * MB;       // one file in Blob
const CLIENT_ROOM = 400 * MB;    // one client's files in Blob
const BLOB_ROOM = 900;           // MB for everyone; the free plan includes 1 GB
const MONTH_FILES = 900;         // files in 30 days, for everyone
const MONTH_OPENED = 8192 * MB;  // opened by teams in 30 days, for everyone
const MONTH_MS = 30 * DAY_MS;

const TYPES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/x-m4v',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};
const PHOTO_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/;

export const blobOn = (env) => !!(env && (env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID));
export const uploadRules = (env) => (blobOn(env)
  ? { kinds: 'all', maxBytes: FILE_MAX, accept: Object.keys(TYPES).map((x) => '.' + x).join(',') }
  : { kinds: 'photos', maxBytes: PHOTO_MAX, accept: 'image/*' });

const extOf = (name) => (/\.([a-z0-9]{2,5})$/i.exec(name) || [])[1]?.toLowerCase() || '';
const cleanFileName = (raw) => String(raw || '').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim().slice(-90) || 'file';
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(18))).map((x) => x.toString(16).padStart(2, '0')).join('');
const total = (files) => files.reduce((n, f) => n + f.size, 0);
const publicFile = (f) => ({ id: f.id, name: f.name, type: f.type, size: f.size });

async function readLedger(store, name) {
  let files = [];
  try { files = JSON.parse((await store.get(name)) || '[]'); } catch (e) { files = []; }
  return (Array.isArray(files) ? files : []).filter((f) => Date.parse(f.until) > Date.now());
}
const ledgers = (key) => ['clientfiles:blob', 'clientfiles:' + key];
// Setting the total by hand means a paid plan, where the monthly limits don't apply.
const onFreePlan = (env) => !Number(env.POSTERIX_FILES_LIMIT_MB);
const locked = (store, name, fn) => (typeof store.lock === 'function' ? store.lock(name, fn) : fn());
const fail = (error) => ({ ok: false, error });

async function blob(env, pathname, operation, more) {
  const { issueSignedToken, presignUrl } = await import('@vercel/blob');
  const auth = env.BLOB_READ_WRITE_TOKEN ? { token: env.BLOB_READ_WRITE_TOKEN } : { storeId: env.BLOB_STORE_ID };
  const validUntil = Date.now() + (operation === 'put' ? 60 : 10) * 60000;
  const limits = operation === 'put' ? { maximumSizeInBytes: more.size } : {};
  const signed = await issueSignedToken({ ...auth, pathname, operations: [operation], validUntil, ...limits });
  const put = operation === 'put' ? { ...limits, addRandomSuffix: false, allowOverwrite: false, ttlDays: KEEP_DAYS } : {};
  return (await presignUrl(signed, { operation, pathname, access: 'private', validUntil, ...put })).presignedUrl;
}

/** Opens a place for one file: returns { file, uploadUrl } or, for a small photo, { file }. */
export async function startUpload(store, env, key, clientId, body) {
  const name = cleanFileName(body.name);
  const until = new Date(Date.now() + KEEP_DAYS * DAY_MS).toISOString();

  if (!blobOn(env)) {
    const photo = PHOTO_RE.exec(typeof body.data === 'string' ? body.data : '');
    if (!photo) return fail('Only photos can be sent here. For a video or a document, paste a link to it instead.');
    const size = Math.floor(photo[2].length * 0.75);
    if (size > PHOTO_MAX) return fail('That photo is too large to send. Try a smaller one.');
    const ledger = 'clientfiles:' + key;
    return locked(store, ledger, async () => {
      const files = await readLedger(store, ledger);
      if (total(files) + size > PHOTO_ROOM) return fail('There is no room for more photos right now. Paste a link to them instead.');
      const file = { id: newId(), clientId, name, type: photo[1], size, until };
      await store.put('clientfile:' + file.id, body.data, KEEP_DAYS * 86400);
      await store.put(ledger, JSON.stringify([...files, file]));
      return { ok: true, file: publicFile(file) };
    });
  }

  const ext = extOf(name);
  const size = Math.floor(Number(body.size));
  if (!TYPES[ext]) return fail('This kind of file can\'t be sent. Use a photo, video, PDF or Office file, or paste a link.');
  if (!(size > 0)) return fail('That file is empty.');
  if (size > FILE_MAX) return fail('That file is over 200 MB. Paste a link to it instead.');
  const room = (Number(env.POSTERIX_FILES_LIMIT_MB) || BLOB_ROOM) * MB;
  return locked(store, 'clientfiles:blob', async () => {
    const files = await readLedger(store, 'clientfiles:blob');
    const mine = files.filter((f) => f.key === key && f.clientId === clientId);
    if (total(files) + size > room || total(mine) + size > CLIENT_ROOM) return fail('There is no room for this file right now. Paste a link to it instead.');
    const thisMonth = files.filter((f) => Date.parse(f.until) - KEEP_DAYS * DAY_MS > Date.now() - MONTH_MS);
    if (onFreePlan(env) && thisMonth.length >= MONTH_FILES) return fail('No more files can be sent this month. Paste a link to it instead.');
    const id = newId();
    const file = { id, key, clientId, name, type: TYPES[ext], size, until, path: 'client/' + id + '.' + ext };
    const uploadUrl = await blob(env, file.path, 'put', { size });
    await store.put('clientfiles:blob', JSON.stringify([...files, file]));
    return { ok: true, file: publicFile(file), uploadUrl };
  });
}

/** The files behind these ids, only if this client sent them. */
export async function ownFiles(store, key, clientId, ids) {
  const wanted = (Array.isArray(ids) ? ids : []).slice(0, 10).map(String);
  if (!wanted.length) return [];
  const all = (await Promise.all(ledgers(key).map((l) => readLedger(store, l)))).flat();
  return wanted.map((id) => all.find((f) => f.id === id && f.clientId === clientId && (!f.key || f.key === key))).filter(Boolean).map(publicFile);
}

/** Counts a file as opened, unless that would go over the month's free downloads. */
function countOpened(store, size) {
  return locked(store, 'clientfiles:out', async () => {
    let days = {};
    try { days = JSON.parse((await store.get('clientfiles:out')) || '{}') || {}; } catch (e) { days = {}; }
    const recent = Object.entries(days).filter(([day]) => Date.parse(day) > Date.now() - MONTH_MS);
    if (recent.reduce((n, [, bytes]) => n + bytes, 0) + size > MONTH_OPENED) return false;
    const today = new Date().toISOString().slice(0, 10);
    await store.put('clientfiles:out', JSON.stringify({ ...Object.fromEntries(recent), [today]: (days[today] || 0) + size }), 40 * 86400);
    return true;
  });
}

/** For the team: the photo itself, or a short-lived address for a Blob file. */
export async function openFile(store, env, key, id) {
  const [inBlob, nearby] = await Promise.all(ledgers(key).map((l) => readLedger(store, l)));
  const big = inBlob.find((f) => f.id === id && f.key === key);
  if (big && blobOn(env)) {
    if (onFreePlan(env) && !(await countOpened(store, big.size))) {
      return new Response('The free file store has reached its downloads for the month. This file is safe, and you can open it in Vercel under Storage.', { status: 429, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    return Response.redirect(await blob(env, big.path, 'get'), 302);
  }
  const small = nearby.find((f) => f.id === id);
  const photo = small && PHOTO_RE.exec((await store.get('clientfile:' + id)) || '');
  if (!photo) return null;
  return new Response(Uint8Array.from(atob(photo[2]), (c) => c.charCodeAt(0)), {
    headers: { 'Content-Type': photo[1], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600', 'Content-Security-Policy': "default-src 'none'" }
  });
}
