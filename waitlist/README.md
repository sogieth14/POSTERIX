# Posterix waitlist site

A static landing page plus one Vercel function (`api/subscribe.js`) that adds each signup to a
Resend mailing list and sends a welcome email. It lives in this repo but deploys as its **own
Vercel project** with the root directory set to `waitlist`, so it never touches the main app.

```
waitlist/
  index.html, styles.css, app.js   the page
  privacy.html                     waitlist privacy note (/privacy)
  api/subscribe.js                 POST /api/subscribe (Vercel function)
  lib/subscribe.js                 signup logic: validation, rate limit, Resend contact + welcome email
  lib/welcome-email.js             welcome email copy (edit freely)
  assets/                          logo mark, icons, social share image
  dev-server.js                    local preview (npm run dev, mock email)
  test/subscribe.test.js           npm test
```

## Where it lives (Dec 31)

The live app serves this folder at **https://posterix.subarusmm.xyz/waitlist/**, and the app
itself is at https://posterix.subarusmm.xyz. Signups there go to the app's `/api/waitlist` (same
logic as `lib/subscribe.js`), saved in the app's Upstash Redis set `waitlist:emails`, and to Resend
contacts if `RESEND_API_KEY` is set on the app project.

The old GitHub Pages link (sogieth14.github.io/POSTERIX/waitlist/) still works. Once
posterix.subarusmm.xyz answers, it forwards visitors there by itself. Until then it posts signups to
https://posterix.vercel.app/api/waitlist.

Domain setup: Vercel → posterix project → Settings → Domains → add `posterix.subarusmm.xyz`, then in
Cloudflare (subarusmm.xyz) add the CNAME `posterix` → the value Vercel shows, Proxy status DNS only.

The steps below are for running the waitlist as its own separate Vercel project instead (optional).

## Optional: its own Vercel project (about 10 minutes, free)

### 1. Make the Vercel project
1. Open vercel.com/new while signed in to the same Vercel team as the main app (frex6).
2. Find `sogieth14/POSTERIX` and click **Import**.
3. **Project Name:** `getposterix`. This name becomes the address, getposterix.vercel.app.
4. **Framework Preset:** Other.
5. **Root Directory:** click **Edit**, pick `waitlist`, and click **Continue**.
6. Leave the build and output settings empty, and click **Deploy**.
7. When it finishes, open the address. If Vercel added extra letters because the name was taken, go
   to **Settings → Domains**, add `getposterix.vercel.app` (or another free `*.vercel.app` name), and
   use that address below.

The page works now, but the Join button can't save emails until step 3 is done.

### 2. Get a Resend key (free)
1. Sign up at resend.com.
2. **API Keys → Create API key**. Name it `posterix-waitlist`, choose **Full access** (adding
   contacts needs it), and copy the key, which starts with `re_`. It is shown only once.

### 3. Add the settings in Vercel
In the `getposterix` project, open **Settings → Environment Variables**. Add each one for all
environments, then go to **Deployments**, open the menu on the newest one, and click **Redeploy**.

| Name | Value | Needed |
| --- | --- | --- |
| `RESEND_API_KEY` | the `re_…` key from step 2 | yes |
| `SITE_URL` | `https://getposterix.vercel.app` | yes, used for the logo in the email |
| `WAITLIST_FROM` | `Posterix <hello@your-domain>` | only once you own a domain (step 5) |
| `WAITLIST_REPLY_TO` | your email | optional, replies to the welcome email come to you |
| `RESEND_AUDIENCE_ID` | `aud_…` | optional, a specific Resend list |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | from Upstash | optional backup copy + spam limit |

### 4. Check it
Join with your own email on getposterix.vercel.app. It should say you're on the list, and the
email should show up in Resend → **Contacts**.

Without a domain there is **no welcome email**: Resend only sends to other people from a domain you
own. Signups are still saved to the list, and you can email everyone at launch.

For the optional backup: Vercel project → **Storage → Upstash for Redis → Connect**. It fills in
the two `KV_` variables. Every signup is then also kept in the Redis set `waitlist:emails`.

### 5. Later: your own domain
1. Buy a domain (Vercel → **Domains**, or any registrar).
2. Vercel project → **Settings → Domains → Add** and follow the DNS steps.
3. Resend → **Domains → Add domain** (same domain), add the DNS records it shows, and wait for
   *Verified*. Then set `WAITLIST_FROM` to an address on that domain, update `SITE_URL`, and redeploy.
4. In `index.html`, change `og:image` and `og:url` to the new address.

### Old GitHub Pages copy
The copy at sogieth14.github.io/POSTERIX/waitlist/ can't save emails, because GitHub Pages has no
server for `/api/subscribe`. Once getposterix.vercel.app works, point it there (a redirect in
the page head) or turn Pages off in the repo's **Settings → Pages**.

### Using the list
Resend → **Audiences / Contacts** shows everyone who joined, with export to CSV.
**Broadcasts** sends launch emails to the whole list and handles unsubscribe links for you.

## Swapping in the launch film
The features film plays in the `.film` section (assets/film/, 16:9 on wide screens, 9:16 on phones). Web copies were re-encoded from the masters in project files video/. To use a film as the hero instead, replace `.kin` in `index.html` with
`<video src="assets/launch-film.mp4" poster="assets/launch-poster.jpg" autoplay muted loop playsinline></video>`
and drop the video files into `assets/`.

## Local preview
```
cd waitlist
npm run dev      # http://localhost:4321, emails are mocked unless RESEND_API_KEY is set
npm test
```
