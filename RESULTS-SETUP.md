# Results: every account in one place

The **Results** page compares all of a client's accounts, explains the changes
with AI, and sets them next to competitors. Nothing here costs money.

| Network | Your client's accounts | Competitors |
|---|---|---|
| Bluesky | Read live, nothing to set up | Read live |
| YouTube | Read live with a free `YOUTUBE_API_KEY` | Read live with the same key |
| LinkedIn, Facebook, Instagram, TikTok, Threads, Pinterest | Read live once connected through Zernio (first 2 accounts free) | Typed in |
| X (Twitter) | Upload X's own analytics file, or type in | Typed in |
| CoinMarketCap, Telegram, Discord, Reddit, other | Typed in | Typed in |

- **LinkedIn personal profiles** only report posts published through Zernio. Company pages report everything.
- **X** charges for every read, so it is only read live if `POSTERIX_X_STATS=on`.
- **CoinMarketCap** has no API for one page's followers. Community posts per coin need its $299 a month Growth plan.

## Competitors
Open **Results > Competitors**. Give a competitor a name, then add each platform they are on; accounts with the same name stay together.
- Every platform shows who leads: interactions per post, the same figure for every 1,000 followers (fair between small and big accounts), growth and pace.
- Where a network does not share their numbers, type in what you can see and use **Save a post** for the ones that did well. The AI studies those.
- **Compare us** asks the AI what each competitor does better and how to catch up.

## Turning the parts on
1. **AI**: `GEMINI_API_KEY` (see AI-SETUP.md). Google may use what is sent on the free tier to improve its products.
2. **YouTube**: in Google Cloud, enable *YouTube Data API v3*, create an API key and add it in Vercel as `YOUTUBE_API_KEY`.
3. **Connected accounts**: see POSTING-SETUP.md.
4. **News**: press **Add news topics** on the page. Headlines come from the GDELT Project, which is free and needs no key. Only the topics you type are sent.

## How far to trust it
- The server does all the arithmetic. The AI only explains it and has to point at the facts it used; a finding whose numbers are not in your data is thrown away.
- Reasons are marked *likely* or *possible*. Nobody outside a network can see exactly why a post took off.
- Networks only give today's follower count, so growth appears once there are two days to compare. Connected accounts may bring their own history.
