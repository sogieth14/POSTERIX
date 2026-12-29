# Connect Claude or ChatGPT to Posterix

Posterix has an address that AI apps can connect to: `https://YOUR-SITE/api/mcp`
(on the live app, `https://posterix.vercel.app/api/mcp`). Accounts > Claude and
ChatGPT shows it with a Copy button and lists the connected apps.

No new keys are needed. It uses the same logins and storage as the app
(LOGINS-SETUP.md), so it is off when logins are off.

## Claude (all plans; the free plan allows one custom connector)
1. Open https://claude.ai/customize/connectors, press **Add**, then **Add custom connector**.
2. Paste the address, press **Continue**, then **Add**. Sign-in method: OAuth, automatic registration.
3. Sign in to Posterix, pick a workspace, press **Connect**.
4. In a chat, press **+** > **Connectors** and turn Posterix on.

On Team and Enterprise an owner adds it first, under Organization settings > Connectors.

## ChatGPT (on the web)
1. Open https://chatgpt.com/plugins, press **+**, then **Add custom MCP server**.
2. Name it Posterix, paste the address, choose **OAuth**, accept the warning, press **Create as a plugin** and install it.
3. Sign in to Posterix, pick a workspace, press **Connect**.
4. In a new chat type **@** and pick Posterix.

OpenAI's pages disagree on which plans may add a server that can save things.
Business, Enterprise and Edu can; Plus and Pro may be limited to reading.

## What the app can do
| Tool | What it does |
|---|---|
| `list_clients` | Reads clients, their goal and tone |
| `list_leads` | Finds saved people, their stage, drafts and recent messages |
| `add_leads` | Saves up to 50 people at a time, each with a ready message if there is one |
| `update_lead` | Changes a stage or details, adds a note |
| `save_dm_draft` | Writes or replaces the ready message for one person |

It can't send, approve or delete. A DM waits on the lead (`dmDraft`) in today's
list under Outreach. An email, or a message to someone already contacted, waits
in the Outbox as a draft. People are matched by email, or by platform and
handle, so sending a list twice adds nobody twice.

## How it is kept safe
- OAuth 2.1 with PKCE. Codes only go to Claude, ChatGPT or an app on the person's own computer (`redirectApp` in lib/oauth.js; add another app there).
- A connection reaches one workspace, and stops when the person leaves it or presses Disconnect.
- Access tokens last an hour. Refresh tokens change on every use, last 90 days unused, and are stored only as hashes.

## The logo in Claude's connector list
Claude doesn't read the logo a connector sends. By several developers' reports
(https://github.com/anthropics/claude-ai-mcp/issues/152, still open in December
2026) it asks Google for the icon of the last two parts of the address. For
`posterix.vercel.app` that is `vercel.app`, which isn't ours, so the list shows
a plain letter. No change in this code can fix that; an own domain can:
1. Put the app on the domain, for example `app.posterix.com`.
2. Keep the logo as the icon of the main site too (`posterix.com`): that is the one Claude looks up.
3. Once Google shows it, remove the connector in Claude and add it again with the new address.

Posterix still sends its logo (`icons` in lib/mcp.js) and has a `/favicon.ico`,
for apps that do read them.

## Tests
- `node tests/mcp.test.mjs`
- Browser run with the official client library: see the top of `tests/mcp.e2e.cjs`.
