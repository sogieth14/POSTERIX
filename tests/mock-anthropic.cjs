// A tiny stand-in for the Claude Messages API, for tests only.
// Run: node tests/mock-anthropic.cjs 9191
const http = require('http');
const PORT = Number(process.argv[2] || 9191);
const canned = {
  // Asked about "nonsense" or "madeup", it misbehaves the way a real model can.
  'people talk to inside Posterix': (b) => (/question: .*nonsense/i.test(b) ? 'Sure! I have sent it for you.'
    : /question: .*madeup/i.test(b) ? '{"reply":"Email her at fake@nowhere.com","go":"new-message","goal":""}'
      : /question: .*busy/i.test(b) ? '{"reply":"That is a soft no for now. Mark that she replied, then offer two times next week.","go":"they-replied","goal":""}'
        : /question: .*client/i.test(b) ? '{"reply":"Press New client, add their name, then save.","go":"new-client","goal":""}'
          : '{"reply":"Start with one person.","go":"admin-panel","goal":"Book a call with Dana Okafor"}'),
  'guide inside Posterix': '{"kind":"meeting","title":"Book a call with Dana Okafor","person":"Dana Okafor","role":"","company":"Glow Studio","place":"","platform":"Instagram","handle":"","email":"made@up.com","about":"running their Instagram","steps":[]}',
  'review and send themselves': 'Hey Dana, running Instagram for Glow Studio could take a lot off your plate. Up for a 15-minute call this week?',
  'posts for a person to review': 'We opened a second studio today.\n---\nTwo studios. One tiny team.\n---\nWhat opening studio two taught us.',
  'first-touch': (b) => (/Tomi/.test(b) ? 'Hey Tomi! Congrats on the second studio. Want 3 free clips from your last live to test?' : 'Hey Dana! Congrats on the second studio. Want 5 free clips from your last live to test?'),
  'coach someone': 'Interested\n\nGreat to hear! I can send the 5 clips by Friday. What is the best email for the files?',
  'hooks and captions': 'Hook: Nobody tells you this about pricing\nCaption: The one change that doubled her bookings.\nHashtags: #smallbusiness #pricing #beautybiz',
  'follow-up to a message': 'Thought of you when your new studio schedule went up. I can cut one clip from your last live so you can judge it before anything else. Want me to?',
  'posts for a client': (b) => (/Bloom Coffee/.test(b) ? 'The first tray comes out at seven.\n\nBy half past, the window seat is taken and someone is on their second croissant. Come early. Or come late and take your chances.' : 'Nobody books the cheapest facial. They book the one they trust.\n\nShow your hands working. Show the room. Show the bit where someone breathes out.\n---\nYour skin does not need twelve steps. It needs you to stop at three and do them every night.'),
  'how someone writes': 'They sound warm, short and a little funny.',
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
      content: [{ type: 'text', text: key ? (typeof canned[key] === 'function' ? canned[key](JSON.stringify(parsed.messages)) : canned[key]) : 'ok' }],
      stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }
    }));
  });
}).listen(PORT, () => console.log('mock anthropic on ' + PORT));
