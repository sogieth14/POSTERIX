# Real posting and stats

Posterix can post drafts straight to social networks and pull the numbers back
in. Everything here is free unless a step says otherwise, and nothing that
costs money happens without you switching it on.

| Network | How | Cost |
|---|---|---|
| Bluesky | Direct, with an app password | Free, nothing to set up |
| Threads, LinkedIn, Facebook | Through Zernio | Free for your first 2 accounts |
| Instagram, TikTok, YouTube, Pinterest | Through Zernio | Same, but they need a picture or video (coming next) |
| X (Twitter) | Through Zernio | **Paid**: X charges about $0.015 a post, $0.20 with a link. Off by default |

## 1. Bluesky (free, works now)
Nothing to set up on the server. In Posterix: **Accounts > Real posting & stats**,
pick **Bluesky**, enter your handle and an **app password** (Bluesky >
Settings > Privacy and security > App passwords). Never use your main password.

## 2. Zernio for the other networks (free for 2 accounts)
1. Sign up at https://zernio.com. Per Zernio's docs, the first 2 accounts don't
   need a card. If Zernio asks for one anyway, adding it charges nothing.
2. Create an API key in Zernio's dashboard.
3. Add it in Vercel: **Project > Settings > Environment Variables**:
   `ZERNIO_API_KEY` = your key. Redeploy.
4. In Posterix: **Accounts > Real posting & stats**, pick a network and press
   **Connect**. You sign in on that network's own page.

Zernio's first 2 connected accounts are free. A 3rd account needs a card on
Zernio (from $6 a month per account); Posterix tells you and connects nothing.
Disconnecting an account in Posterix removes it from Zernio too, which frees
the slot.

## 3. X (paid, off until you say so)
X charges for its API, so it stays off. To turn it on later:
1. Add a card (or prepaid balance) in Zernio. Zernio passes X's fees through
   at cost, with no markup.
2. In Vercel, set `POSTERIX_X_POSTING=on` and redeploy.
3. Connect X in Accounts. Every X post shows its cost and asks you to confirm.

**X stats for free:** export your analytics from X (Analytics > export data
as .csv) and upload the file in **Accounts > Upload X analytics**. Posterix
matches each row to the draft it came from and keeps every row for reports.
Reading the same numbers through X's API costs $0.005 per post per read. To
allow that anyway, set `POSTERIX_X_STATS=on` (each **Refresh stats** press then
reads each X post at most once every 30 minutes).

## Other settings
- `POSTERIX_DAILY_POST_CAP`: most posts a workspace can send in a day (default 30).

## Good to know
- Connected accounts belong to the workspace, so every member of a team
  workspace can post from them. With real logins on, only signed-in members
  can post, and requests from other websites are refused.
- Accounts connected before logins were switched on stay connected.
- Zernio never sees your workspace key, only a scrambled stand-in for it.
- Scheduling a post for later works on Zernio accounts. Bluesky posts go out
  right away for now.
