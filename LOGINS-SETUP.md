# Turn on Posterix logins

Posterix has real accounts: people sign in with **Google** or an **email link**,
their workspaces follow them to every device, and team workspaces are shared
only with the people invited to them. Both sign-in methods are free.

Logins switch on by themselves as soon as one sign-in method is set up.
Until then Posterix keeps working the old way (invite code).

## What happens to work made before logins
Nothing is lost. The first time someone signs in on a device, the workspaces
already on that device are registered to their account. A team workspace from
before belongs to whoever signs in with it first; teammates then join it from
that person's invite link.

## Option 1: Google sign-in (recommended, free)
Uses the same Google key as Gmail sending, so if you follow GMAIL-SETUP.md
you only do this once.

1. Open https://console.cloud.google.com/ and pick (or create) the "Posterix" project.
2. **APIs & Services > OAuth consent screen**: External, app name "Posterix",
   your email as support and developer contact. Scopes for sign-in alone are the
   basic `openid`, `email` and `profile` (no review needed).
3. **Credentials > Create credentials > OAuth client ID**, type **Web application**.
   Authorized redirect URI: `https://YOUR-SITE/api/google/callback`
   (sign-in and Gmail share this one address; for the local server use
   `http://localhost:8080/api/google/callback`).
4. Copy the **Client ID** and **Client secret**.
5. In Vercel: Project > Settings > Environment Variables, add
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then redeploy.

While the consent screen is in **Testing**, only the Google accounts listed
under Test users can sign in. Press **Publish app** when you want anyone to
sign in. Sign-in alone needs no Google review; the Gmail sending scopes do.

## Option 2: Email link (free up to 3,000 emails a month)
1. Make a free account at https://resend.com and create an API key.
2. In Vercel add `RESEND_API_KEY`.
3. Until you verify a domain in Resend, it only delivers to your own Resend
   account email. Once a domain (for example posterix.com) is verified, add
   `POSTERIX_EMAIL_FROM`, for example `Posterix <login@posterix.com>`.

## Storage
Accounts live in the same Upstash Redis store as workspaces
(`KV_REST_API_URL` / `KV_REST_API_TOKEN`). Logins need it.

## Other switches
- `POSTERIX_AUTH=off` turns logins off again (old invite-code mode).
- `POSTERIX_AUTH=required` keeps the sign-in screen even with no method set up.
- `PUBLIC_URL` (for example `https://app.posterix.com`) if the Google redirect
  address doesn't match automatically.
- `POSTERIX_EMAIL_LINK_DEV=1` is for local testing only: on localhost the
  sign-in link is shown on screen instead of emailed. It never works on a real site.

## Teams
- **New team workspace** makes a workspace you own.
- **Copy invite link** gives a link; whoever opens it and signs in joins.
- Under **People in this workspace** the owner can remove someone (they lose
  access straight away) or **Reset invite link** so old links stop working.
- **Sign out** clears that device's copy; everything stays in the account.

## Tests
- `node tests/auth.test.mjs` (sign-in, sessions, membership; no browser)
- Browser run: see the top of `tests/auth.e2e.cjs`.
