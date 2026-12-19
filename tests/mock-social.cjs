// A tiny stand-in for Zernio's API and Bluesky's API, for tests only.
// Run: node tests/mock-social.cjs 9191   (or require it and call start(port))
const http = require('http');

function start(port) {
  const state = { profiles: [], accounts: [], posts: [], bskyPosts: [], calls: [], idem: {} };
  let n = 0;
  const id = () => (++n).toString(16).padStart(24, '0');
  const body = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => resolve(b)); });
  const send = (res, status, obj, headers) => { res.writeHead(status, { 'Content-Type': 'application/json', ...(headers || {}) }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const raw = await body(req);
    const json = raw ? JSON.parse(raw) : {};
    state.calls.push({ method: req.method, path: p, query: Object.fromEntries(url.searchParams), body: json, auth: req.headers.authorization || '' });

    // ---- Zernio ----
    if (p.startsWith('/api/v1/')) {
      if (req.headers.authorization !== 'Bearer zk_test') return send(res, 401, { error: 'Invalid API key' });
      if (p === '/api/v1/profiles' && req.method === 'GET') {
        const ext = url.searchParams.get('externalId');
        return send(res, 200, { profiles: state.profiles.filter((x) => !ext || x.externalId === ext) });
      }
      if (p === '/api/v1/profiles' && req.method === 'POST') {
        const prof = { _id: id(), name: json.name, externalId: json.externalId };
        state.profiles.push(prof);
        return send(res, 201, { profile: prof });
      }
      if (p === '/api/v1/accounts' && req.method === 'GET') {
        return send(res, 200, { accounts: state.accounts.filter((a) => a.profileId === url.searchParams.get('profileId')), hasAnalyticsAccess: true });
      }
      if (p.startsWith('/api/v1/accounts/') && req.method === 'DELETE') {
        const aid = p.split('/').pop();
        state.accounts = state.accounts.filter((a) => a._id !== aid);
        return send(res, 200, { message: 'deleted' });
      }
      if (p.startsWith('/api/v1/connect/')) {
        const platform = p.split('/').pop();
        if (platform === 'twitter') return send(res, 402, { error: 'card needed', code: 'PAYMENT_REQUIRED', reason: 'twitter_passthrough' });
        if (state.accounts.length >= 2) return send(res, 402, { error: 'free tier', code: 'PAYMENT_REQUIRED', reason: 'free_tier_exceeded' });
        // "authUrl" points at our fake consent page, which approves at once.
        const auth = new URL('http://localhost:' + port + '/consent');
        auth.searchParams.set('platform', platform);
        auth.searchParams.set('profileId', url.searchParams.get('profileId'));
        auth.searchParams.set('redirect_url', url.searchParams.get('redirect_url'));
        return send(res, 200, { authUrl: auth.toString(), state: 's' });
      }
      if (p === '/api/v1/posts' && req.method === 'POST') {
        const key = req.headers['idempotency-key'];
        if (key && state.idem[key]) return send(res, 201, state.idem[key]);
        const postId = id();
        const out = {
          message: 'ok',
          post: {
            _id: postId,
            status: json.publishNow ? 'published' : 'scheduled',
            platforms: json.platforms.map((t) => ({
              platform: t.platform, accountId: t.accountId,
              status: json.publishNow ? 'published' : 'scheduled',
              platformPostId: json.publishNow ? 'native-' + postId : undefined,
              platformPostUrl: json.publishNow ? 'https://' + t.platform + '.example/p/' + postId : undefined
            }))
          }
        };
        state.posts.push({ body: json, out });
        if (key) state.idem[key] = out;
        return send(res, 201, out);
      }
      if (p === '/api/v1/analytics') {
        return send(res, 200, { postId: url.searchParams.get('postId'), analytics: { impressions: 1200, likes: 40, comments: 5, shares: 3, clicks: 9 } });
      }
      return send(res, 404, { error: 'not found' });
    }
    if (p === '/consent') {
      const platform = url.searchParams.get('platform');
      const profileId = url.searchParams.get('profileId');
      const acc = { _id: id(), platform, profileId, username: platform + '_user', displayName: 'Agency ' + platform, isActive: true };
      state.accounts.push(acc);
      const to = new URL(url.searchParams.get('redirect_url'));
      to.searchParams.set('connected', platform);
      to.searchParams.set('profileId', profileId);
      to.searchParams.set('accountId', acc._id);
      res.writeHead(302, { Location: to.toString() });
      return res.end();
    }

    // ---- Bluesky ----
    if (p === '/xrpc/com.atproto.server.createSession') {
      if (json.password !== 'abcd-efgh-ijkl-mnop') return send(res, 401, { error: 'AuthenticationRequired', message: 'Invalid identifier or password' });
      return send(res, 200, { did: 'did:plc:test123', handle: String(json.identifier).replace(/^@/, ''), accessJwt: 'jwt-1' });
    }
    if (p === '/xrpc/com.atproto.repo.createRecord') {
      if (req.headers.authorization !== 'Bearer jwt-1') return send(res, 401, { error: 'bad token' });
      const rkey = 'rk' + (++n);
      state.bskyPosts.push(json);
      return send(res, 200, { uri: 'at://' + json.repo + '/app.bsky.feed.post/' + rkey, cid: 'cid' });
    }
    if (p === '/xrpc/app.bsky.feed.getPosts') {
      return send(res, 200, { posts: [{ uri: url.searchParams.get('uris'), likeCount: 12, repostCount: 2, quoteCount: 1, replyCount: 4 }] });
    }
    send(res, 404, { error: 'not found' });
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, state })));
}

module.exports = { start };
if (require.main === module) start(Number(process.argv[2] || 9191)).then(() => console.log('mock social on', process.argv[2] || 9191));
