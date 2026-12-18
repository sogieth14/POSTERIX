// A tiny stand-in for the Claude Messages API, for tests only.
// Run: node tests/mock-anthropic.cjs 9191
const http = require('http');
const PORT = Number(process.argv[2] || 9191);
const canned = {
  'first-touch': 'Hey Dana! Congrats on the second studio. Want 5 free clips from your last live to test?',
  'coach someone': 'Interested\n\nGreat to hear! I can send the 5 clips by Friday. What is the best email for the files?',
  'hooks and captions': 'Hook: Nobody tells you this about pricing\nCaption: The one change that doubled her bookings.\nHashtags: #smallbusiness #pricing #beautybiz',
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
