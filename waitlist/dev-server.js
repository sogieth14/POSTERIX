// Local preview: `npm run dev` then open http://localhost:4321
// Without RESEND_API_KEY it runs in mock mode (no real emails).
const http = require("http");
const fs = require("fs");
const path = require("path");
const { handleSubscribe } = require("./lib/subscribe");

const PORT = process.env.PORT || 4321;
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".mp4": "video/mp4", ".jpg": "image/jpeg" };
const env = { ...process.env, MOCK_EMAIL: process.env.RESEND_API_KEY ? "" : "1" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/subscribe" && req.method === "POST") {
    let raw = "";
    for await (const c of req) raw += c;
    let body = {};
    try { body = JSON.parse(raw); } catch (_) {}
    const out = await handleSubscribe({ body, ip: "local", env });
    res.writeHead(out.status, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(out.body));
  }
  let p = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!path.extname(p)) p += ".html";
  const file = path.join(__dirname, path.normalize(p).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(__dirname)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}).listen(PORT, () => console.log(`Waitlist preview on http://localhost:${PORT}${env.MOCK_EMAIL ? " (mock email)" : ""}`));
