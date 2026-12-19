# Connect Gmail to Posterix

Posterix can send approved emails from a Gmail or Google Workspace inbox and
mark leads as Replied when someone answers. Each send still needs a person
to approve the email and then confirm the send.

This needs a Google sign-in key ("OAuth client"). You set it up once for the
whole server, and it takes about 10 minutes.

## 1. Create the Google sign-in key
1. Open https://console.cloud.google.com/ and create a project (e.g. "Posterix").
2. **APIs & Services > Library**: enable **Gmail API**.
3. **APIs & Services > OAuth consent screen**: choose **External** (or **Internal**
   if everyone is on your Google Workspace domain). Fill in the app name and your email.
   Add the scopes `gmail.send` and `gmail.metadata`.
4. While the app is in **Testing**, add every Gmail address that will connect
   under **Test users** (up to 100).
5. **APIs & Services > Credentials > Create credentials > OAuth client ID**:
   - Type: **Web application**
   - Authorized redirect URI: `https://YOUR-SITE/api/google/callback`
     (for the local server: `http://localhost:8080/api/google/callback`)
6. Copy the **Client ID** and **Client secret**.

## 2. Give them to the server
| Host | Where |
|------|-------|
| Vercel | Project > Settings > Environment Variables |
| Cloudflare | Worker > Settings > Variables (mark the secret as encrypted) |
| Local | `GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node server.js` |

Variables:
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (required)
- `PUBLIC_URL` (optional, e.g. `https://posterix.vercel.app`, if the redirect URI doesn't match automatically)
- `POSTERIX_DAILY_EMAIL_CAP` (optional, default 40 emails per workspace per day)

Redeploy, then open Posterix > Accounts > **Email sending (Gmail)** > **Connect Gmail**.

## Good to know
- `gmail.metadata` lets Posterix see who replied (sender and date only, never the
  message text). Without it, sending still works but reply tracking is off.
- Google's "unverified app" screen shows while the app is in Testing. Before you
  open Posterix to the public, Google has to verify the app, and because
  `gmail.metadata` is a restricted scope, that includes a security assessment.
- For cold outreach, connect a separate inbox on a separate domain (e.g.
  `getposterix.co` instead of your main domain) and warm it up before sending at volume.
- Setting these keys also turns on Posterix logins (see LOGINS-SETUP.md): only
  members of a workspace can send from its connected inbox. Sign-in and Gmail
  share the same redirect URI.
