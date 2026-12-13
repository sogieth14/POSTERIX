# Posterix fast lane

Write the release steps once, then ship with one push or one button.

| Lane | How to run it | Where it goes |
|------|---------------|---------------|
| **beta** | Push to the `beta` branch, or Actions > Fast lane > Run workflow > `beta` | `https://posterix-beta.<your-subdomain>.workers.dev` |
| **release** | Merge into `main`, or Actions > Fast lane > Run workflow > `release` | `https://posterix.<your-subdomain>.workers.dev` (the live app) |

Every run does the same steps:

1. **Check**: required files exist, every JS file parses, the manifest is valid.
2. **Ship**: `wrangler deploy` to the lane's worker, with the right sync storage.
3. **Smoke test**: opens the app and `/api/health`. The release lane fails if the live app has no sync storage.
4. **Summary**: the link to open is on the run's summary page.

Beta never touches live data. It uses its own KV if you give it one, and runs with sync off if you don't.

## One-time setup (about 5 minutes)

### 1. Cloudflare API token
Cloudflare dashboard > My Profile > API Tokens > Create Token > template **Edit Cloudflare Workers** > Continue > Create. Copy the token.

### 2. Cloudflare account ID
Cloudflare dashboard > Workers & Pages. The **Account ID** is in the right-hand column. Copy it.

### 3. KV namespace ID
Cloudflare dashboard > Storage & Databases > KV > `posterix`. Copy its **ID**.
(Optional: create a second namespace `posterix-beta` for beta and copy its ID too.)

### 4. Add them to GitHub
GitHub repo > Settings > Secrets and variables > Actions.

- **Secrets** tab > New repository secret:
  - `CLOUDFLARE_API_TOKEN` = the token from step 1
  - `CLOUDFLARE_ACCOUNT_ID` = the ID from step 2
- **Variables** tab > New repository variable:
  - `POSTERIX_KV_ID` = the ID from step 3
  - `POSTERIX_BETA_KV_ID` = the beta ID (optional)

### 5. If Cloudflare is already connected to this repo
If you set up "Workers Builds" (Connect to Git) in Cloudflare earlier, turn it off
(Worker > Settings > Build > Disconnect) so each push doesn't deploy twice.

## Why the KV ID now lives in the pipeline
`wrangler deploy` replaces the worker's settings with what the config says. A KV binding
added only in the dashboard would be dropped on the next deploy, so the pipeline adds it
from the `POSTERIX_KV_ID` variable each time. The ID is not a password, but keeping it
in a variable lets beta and release use different storage.

## Next: app stores (fastlane proper)
Phase 2 wraps Posterix as an Android app (Trusted Web Activity) and adds a real
[fastlane](https://docs.fastlane.tools) `Fastfile` with `beta` (Play internal testing) and
`release` lanes. That needs a Google Play developer account ($25 once). iOS would need an
Apple developer account ($99/year).
