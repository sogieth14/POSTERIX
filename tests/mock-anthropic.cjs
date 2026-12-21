// A tiny stand-in for the Claude Messages API, for tests only.
// Run: node tests/mock-anthropic.cjs 9191
const http = require('http');
const PORT = Number(process.argv[2] || 9191);
const canned = {
  'first-touch': 'Hey Dana! Congrats on the second studio. Want 5 free clips from your last live to test?',
  'coach someone': 'Interested\n\nGreat to hear! I can send the 5 clips by Friday. What is the best email for the files?',
  'hooks and captions': 'Hook: Nobody tells you this about pricing\nCaption: The one change that doubled her bookings.\nHashtags: #smallbusiness #pricing #beautybiz',
  'follow-up to a message': 'Thought of you when your new studio schedule went up. I can cut one clip from your last live so you can judge it before anything else. Want me to?',
  'posts for a client': 'Nobody books the cheapest facial. They book the one they trust.\n\nShow your hands working. Show the room. Show the bit where someone breathes out.\n---\nYour skin does not need twelve steps. It needs you to stop at three and do them every night.',
  'weekly update': 'Two posts went live last week, and they have 1840 views and 96 likes so far.\n\nOne more post is approved and ready for next week.',
  'edit one piece': 'Nobody books the cheapest facial. They book the one they trust.',
  'creator briefs': 'Goal: Drive trial signups.\nKey message: Glow in 7 days.\nHooks to try: 1) ... 2) ... 3) ...\nDo: Show the product.\nDon\'t: Make medical claims.\nDeliverables: 3 videos.'
};
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const parsed = JSON.parse(body || '{}');
    const key = Object.keys(canned).find((k) => String(parsed.system || '').includes(k));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'msg_mock', type: 'message', role: 'assistant', model: parsed.model,
      content: [{ type: 'text', text: key ? canned[key] : 'ok' }],
      stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }
    }));
  });
}).listen(PORT, () => console.log('mock anthropic on ' + PORT));
