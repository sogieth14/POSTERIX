const { handleSubscribe } = require("../lib/subscribe");

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Use POST." });
  }
  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (_) { body = {}; }
  }
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const out = await handleSubscribe({ body, ip, env: process.env });
  res.setHeader("Cache-Control", "no-store");
  return res.status(out.status).json(out.body);
};
