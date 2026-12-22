// Stand-ins for YouTube, GDELT news and Gemini, for the Results tests only.
// Run: node tests/mock-results.cjs 9192   (or require it and call start(port))
const http = require('http');

function start(port) {
  const state = { calls: [], prompts: [], reply: null, newsDown: false };
  const send = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const ago = (d) => new Date(Date.now() - d * 864e5);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    let raw = '';
    for await (const c of req) raw += c;
    state.calls.push(p + url.search);
    if (p === '/youtube/v3/channels') {
      return send(res, 200, { items: [{ snippet: { title: 'Acme TV' }, statistics: { subscriberCount: '1500', videoCount: '2' }, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] });
    }
    if (p === '/youtube/v3/playlistItems') return send(res, 200, { items: [{ contentDetails: { videoId: 'v1' } }, { contentDetails: { videoId: 'v2' } }] });
    if (p === '/youtube/v3/videos') {
      return send(res, 200, { items: ['v1', 'v2'].map((id, i) => ({ id, snippet: { title: 'Video ' + id, publishedAt: ago(3 + i).toISOString() }, statistics: { viewCount: '500', likeCount: '20', commentCount: '2' } })) });
    }
    if (p === '/api/v2/doc/doc') {
      if (state.newsDown) return send(res, 429, {});
      const stamp = ago(6).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
      return send(res, 200, { articles: [{ title: 'Stablecoin rules pass in the EU', url: 'https://news.example/a', domain: 'news.example', seendate: stamp }, { title: 'Stablecoin rules pass in the EU', url: 'https://copy.example/a', domain: 'copy.example', seendate: stamp }] });
    }
    if (p.startsWith('/v1beta/models/')) {
      const prompt = JSON.parse(raw).contents[0].parts[0].text;
      state.prompts.push(prompt);
      const id = (re) => (prompt.split('\n').find((l) => re.test(l)) || 'F1:').split(':')[0];
      const reply = state.reply || (/Question from the agency/.test(prompt)
        ? { answer: 'They post more often and almost every post carries a picture. Your posts are mostly text.', facts: [id(/Competitor.*posts in/), id(/Competitor.*picture or video/)] }
        : /only at the competitors/.test(raw) ? {
          headline: 'Rival Labs gets far more from every Bluesky post than you do',
          findings: [
            { what: 'Rival Labs gets several times your interactions per post on Bluesky.', why: 'Nearly every post is a daily chart, a format people learn to expect.', confidence: 'likely', facts: [id(/Side by side on Bluesky, interactions per post:/), id(/Competitor.*picture or video/)] },
            { what: 'Rival Labs posts far more often than you on Bluesky.', why: 'One repeating format is quicker to make every day.', confidence: 'possible', facts: [id(/Side by side on Bluesky, posts a week/)] }
          ],
          next: [{ do: 'Start one repeating picture format on Bluesky and post it every weekday.', because: 'Their daily chart does this.', platform: 'Bluesky', facts: [id(/Competitor.*picture or video/)] }]
        } : {
          headline: 'LinkedIn is pulling ahead while Bluesky is losing steam',
          findings: [
            { what: 'LinkedIn is growing and each post is doing better than before.', why: 'The post about rebuilding onboarding in public did far better than usual.', confidence: 'likely', facts: [id(/^F\d+: LinkedIn.*followers/), id(/^F\d+: LinkedIn.*best post/)] },
            { what: 'Bluesky posts are getting fewer interactions.', why: 'The facts do not show a clear cause.', confidence: 'possible', facts: [id(/^F\d+: Bluesky.*per post/)] },
            { what: 'Your competitor posts far more often, nearly always with a picture.', why: 'More pictures and a steady daily format may be keeping people coming back.', confidence: 'likely', facts: [id(/Competitor.*posts in/), id(/Competitor.*picture or video/)] }
          ],
          next: [
            { do: 'Write a second behind-the-scenes post for LinkedIn.', because: 'Your best post was one.', platform: 'LinkedIn', facts: [id(/^F\d+: LinkedIn.*best post/)] },
            { do: 'Try a picture on every Bluesky post for two weeks.', because: 'Your competitor does this.', platform: 'Bluesky', facts: [id(/Competitor.*picture or video/)] }
          ]
        });
      return send(res, 200, { candidates: [{ content: { parts: [{ text: typeof reply === 'string' ? reply : '```json\n' + JSON.stringify(reply) + '\n```' }] } }] });
    }
    send(res, 404, { error: 'not found' });
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, state })));
}

module.exports = { start };
if (require.main === module) start(Number(process.argv[2] || 9192)).then(() => console.log('mock results on', process.argv[2] || 9192));
