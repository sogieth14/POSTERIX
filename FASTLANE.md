# Posterix fast lane (Vercel)

Write the release steps once, then ship by pushing.

| Lane | How to run it | Where it goes |
|------|---------------|---------------|
| **preview** | Push any branch or open a pull request | A private preview link Vercel posts on the PR |
| **beta** | Push to the `beta` branch | A stable link: `posterix-git-beta-<your-team>.vercel.app` |
| **release** | Merge into `main` | The live app (`<project>.vercel.app` or your own domain) |

On every push GitHub checks the files, that the JavaScript parses and that every API
route has a Vercel function. After every deployment it opens the app and `/api/health`.
The live app fails the check if sync storage is missing.

## One-time setup (about 5 minutes)

1. **Import the repo.** vercel.com > Add New > Project > import `sogieth14/POSTERIX`.
   Framework preset: **Other**. Leave the build command and output directory empty. Deploy.
2. **Add sync storage.** In the project: Storage > Create / Connect > **Upstash for Redis**
   (free plan) > connect it to all environments. This adds `KV_REST_API_URL` and
   `KV_REST_API_TOKEN` automatically.
3. **Redeploy once** (Deployments > ... > Redeploy) so the app picks up the storage.
4. Open the link, then Accounts > Sync and paste your workspace key on each device.

Optional: Settings > Domains to add your own domain.

## Moving off Cloudflare
After Vercel is live and you've copied your data across (Export JSON from the old link,
Import JSON on the new one), delete the Cloudflare worker, or leave it until you're sure.

## How the API runs on Vercel
`lib/api.js` holds the API logic, shared with the Cloudflare worker and `server.js`.
`api/*.js` are one-line Vercel functions that hand each request to it with Redis storage
(`api/_lib/`). A new route under `/api/...` needs a matching file in `api/`; the check
above fails if one is missing.

## Next: app stores (fastlane proper)
Phase 2 wraps Posterix as an Android app (Trusted Web Activity) and adds a real
[fastlane](https://docs.fastlane.tools) `Fastfile` with `beta` (Play internal testing) and
`release` lanes. That needs a Google Play developer account ($25 once). iOS would need an
Apple developer account ($99/year).
