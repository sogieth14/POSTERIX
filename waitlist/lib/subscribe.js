// Waitlist signup logic, shared by the Vercel function (api/subscribe.js) and the local dev server.
//
// Environment variables (set them in Vercel > Project > Settings > Environment Variables):
//   RESEND_API_KEY      required. Resend API key with "Full access" (contacts need it).
//   WAITLIST_FROM       optional. Sender for the welcome email, e.g. "Posterix <hello@your-domain.com>",
//                       on a domain verified in Resend. Without it, signups still go on the list,
//                       but no welcome email is sent (Resend only mails strangers from a verified domain).
//   RESEND_AUDIENCE_ID  optional. Puts contacts in a specific Resend audience/segment list.
//   WAITLIST_REPLY_TO   optional. Where replies to the welcome email go.
//   SITE_URL            optional. Public address of this site, used for the logo in the email.
//   KV_REST_API_URL / KV_REST_API_TOKEN  optional. Upstash Redis: keeps a backup copy of every
//                       signup and rate-limits abuse. Same variables the main app uses.

const { welcomeEmail } = require("./welcome-email");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESEND = "https://api.resend.com";

async function redis(env, commands) {
  if (!env.KV_REST_API_URL || !env.KV_REST_API_TOKEN) return null;
  try {
    const res = await fetch(`${env.KV_REST_API_URL}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.KV_REST_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(commands),
    });
    if (!res.ok) return null;
    return (await res.json()).map((r) => r.result);
  } catch (_) {
    return null;
  }
}

async function resend(env, path, body) {
  const res = await fetch(`${RESEND}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

// Returns { status, body } so any server can send it.
async function handleSubscribe({ body, ip, env }) {
  const email = String((body && body.email) || "").trim().toLowerCase();
  const honeypot = String((body && body.company) || "");
  const source = String((body && body.source) || "").slice(0, 60);

  if (honeypot) return { status: 200, body: { ok: true } }; // bots fill hidden fields; pretend it worked
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return { status: 400, body: { ok: false, error: "Enter a full email address, like you@youragency.com." } };
  }

  // Rate limit: 8 signups per IP per hour (only when Redis is connected).
  if (ip) {
    const r = await redis(env, [["INCR", `waitlist:rl:${ip}`], ["EXPIRE", `waitlist:rl:${ip}`, "3600", "NX"]]);
    if (r && r[0] > 8) {
      return { status: 429, body: { ok: false, error: "Too many signups from this network. Try again in an hour." } };
    }
  }

  // Backup copy + duplicate check.
  const now = new Date().toISOString();
  const saved = await redis(env, [
    ["SADD", "waitlist:emails", email],
    ["HSETNX", `waitlist:entry:${email}`, "joined", now],
    ["HSETNX", `waitlist:entry:${email}`, "source", source || "direct"],
  ]);
  const alreadyInRedis = saved ? saved[0] === 0 : false;

  if (env.MOCK_EMAIL === "1") {
    return { status: 200, body: { ok: true, already: email.startsWith("again") } };
  }
  if (!env.RESEND_API_KEY) {
    if (saved) return { status: 200, body: { ok: true, already: alreadyInRedis } };
    console.error("waitlist: RESEND_API_KEY not set and no Redis backup configured");
    return { status: 503, body: { ok: false, error: "Signups are paused for a moment. Try again shortly." } };
  }

  // 1. Add to the mailing list.
  const contactPath = env.RESEND_AUDIENCE_ID ? `/audiences/${env.RESEND_AUDIENCE_ID}/contacts` : "/contacts";
  const contact = await resend(env, contactPath, { email, unsubscribed: false });
  const duplicate =
    !contact.ok && /already exists|duplicate/i.test(JSON.stringify(contact.data || {}));
  if (!contact.ok && !duplicate) {
    console.error("waitlist: Resend contact error", contact.status, contact.data);
    if (!saved) {
      return { status: 502, body: { ok: false, error: "Signup didn’t go through. Try again in a moment." } };
    }
  }

  const already = alreadyInRedis || duplicate;
  if (already) return { status: 200, body: { ok: true, already: true } };
  if (!env.WAITLIST_FROM) return { status: 200, body: { ok: true, already: false } }; // no domain yet: list only

  // 2. Welcome email.
  const siteUrl = (env.SITE_URL || "").replace(/\/$/, "") || "https://posterix.subarusmm.xyz/waitlist";
  const mail = welcomeEmail({ siteUrl, replyTo: env.WAITLIST_REPLY_TO });
  const sent = await resend(env, "/emails", {
    from: env.WAITLIST_FROM,
    to: [email],
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    ...(env.WAITLIST_REPLY_TO ? { reply_to: env.WAITLIST_REPLY_TO } : {}),
    tags: [{ name: "type", value: "waitlist_welcome" }],
  });
  if (!sent.ok) console.error("waitlist: welcome email failed", sent.status, sent.data);

  return { status: 200, body: { ok: true, already: false } };
}

module.exports = { handleSubscribe };
