const assert = require("assert");
const { handleSubscribe } = require("../lib/subscribe");

const calls = [];
global.fetch = async (url, opts) => {
  calls.push({ url, body: JSON.parse(opts.body) });
  if (url.endsWith("/contacts") && JSON.parse(opts.body).email === "dupe@x.com") {
    return { ok: false, status: 409, json: async () => ({ message: "Contact already exists" }) };
  }
  return { ok: true, status: 200, json: async () => ({ id: "1" }) };
};
const env = { RESEND_API_KEY: "k", WAITLIST_FROM: "Posterix <hi@posterix.app>", SITE_URL: "https://posterix.app/" };

(async () => {
  let r = await handleSubscribe({ body: { email: "nope" }, env });
  assert.equal(r.status, 400);

  r = await handleSubscribe({ body: { email: "a@b.com", company: "bot" }, env });
  assert.equal(r.status, 200); assert.equal(calls.length, 0, "honeypot sends nothing");

  r = await handleSubscribe({ body: { email: " New@Agency.com " }, env });
  assert.deepEqual(r.body, { ok: true, already: false });
  assert.equal(calls[0].url, "https://api.resend.com/contacts");
  assert.equal(calls[0].body.email, "new@agency.com");
  assert.equal(calls[1].url, "https://api.resend.com/emails");
  assert.ok(calls[1].body.html.includes("https://posterix.app/assets/icon-512.png"));

  calls.length = 0;
  r = await handleSubscribe({ body: { email: "dupe@x.com" }, env });
  assert.deepEqual(r.body, { ok: true, already: true });
  assert.equal(calls.length, 1, "no second welcome email for duplicates");

  calls.length = 0;
  r = await handleSubscribe({ body: { email: "c@d.com" }, env: { ...env, RESEND_AUDIENCE_ID: "aud_1" } });
  assert.equal(calls[0].url, "https://api.resend.com/audiences/aud_1/contacts");

  calls.length = 0;
  r = await handleSubscribe({ body: { email: "e@f.com" }, env: { RESEND_API_KEY: "k" } });
  assert.deepEqual(r.body, { ok: true, already: false }, "no sender domain yet: still joins the list");
  assert.equal(calls.length, 1, "contact only, no welcome email without WAITLIST_FROM");
  assert.equal(calls[0].url, "https://api.resend.com/contacts");

  r = await handleSubscribe({ body: { email: "c@d.com" }, env: {} });
  assert.equal(r.status, 503, "no provider and no backup -> clear error");

  console.log("subscribe tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
