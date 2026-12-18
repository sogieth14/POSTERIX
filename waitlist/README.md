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

## Go live (about 15 minutes)

### 1. Deploy on Vercel
1. Go to vercel.com/new and import the `sogieth14/POSTERIX` repository.
2. Under **Root Directory**, choose `waitlist`. Framework preset: **Other**. No build command.
3. Click **Deploy**. You get an address like `posterix-waitlist.vercel.app`.

### 2. Create the mailing list in Resend
1. Sign up at resend.com.
2. **API Keys → Create API key** with *Full access* (adding contacts needs it). Copy it.
3. Optional: **Audience** (contacts) → copy the audience id if you want signups in a specific list.
   Without it, signups go to your default contacts.

Signups are collected as soon as the key is in place. To also send the **welcome email**, Resend
needs a domain you own (step 4); until then the page still saves every email.

### 3. Add the settings in Vercel
Project → **Settings → Environment Variables**, then redeploy:

| Name | Example | Needed |
| --- | --- | --- |
| `RESEND_API_KEY` | `re_…` | yes |
| `WAITLIST_FROM` | `Posterix <hello@posterix.app>` | for the welcome email |
| `WAITLIST_REPLY_TO` | `you@gmail.com` | recommended, replies come to you |
| `SITE_URL` | `https://posterix.app` | yes, used for the logo in the email |
| `RESEND_AUDIENCE_ID` | `aud_…` | optional |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | from Upstash | optional backup copy + spam limit |

For the optional backup: Vercel project → **Storage → Upstash for Redis → Connect**. It fills in
the two `KV_` variables for you. Every signup is then also kept in the Redis set `waitlist:emails`.

### 4. Domain
1. Buy a domain (Vercel → **Domains**, or any registrar).
2. Vercel project → **Settings → Domains → Add** and follow the DNS steps.
3. Resend → **Domains → Add domain** (use the same domain), add the DNS records it shows, wait for
   *Verified*. Then set `WAITLIST_FROM` to an address on that domain and redeploy.
4. In `index.html`, change `og:image` to the full address, e.g. `https://posterix.app/assets/og.png`,
   so link previews show the image on every platform.

### 5. Using the list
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
