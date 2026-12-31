# Turn on Posterix's built-in AI

Posterix's AI writes DM openers, coaches replies, drafts campaign briefs and writes hooks and captions. The AI key stays on your server, never in the browser. Until a key is added, the app still works and the AI buttons fall back to copying a ready-made prompt.

Posterix runs on **Google Gemini's free tier** by default, so you don't need a card. A paid Claude key works too (see the end of this page).

## 1. Get a free Gemini key

1. Open https://aistudio.google.com/apikey and sign in with your Google account.
2. Accept the terms if asked, then click **Create API key**. If it asks for a project, let it create a new one.
3. Copy the key. Don't paste it into chats or emails.

Good to know:
- The free tier has per-minute and per-day limits per model. That's plenty for testing and the first users. When you outgrow it, turn on billing in AI Studio and the same key keeps working.
- Outside the EU, UK and Switzerland, Google may use free-tier prompts to improve its models. Posterix only sends what the task needs: the lead or campaign details you typed, or when you ask Posty, your question, which screen you are on, what is waiting, your goal, a short summary of your clients, drafts and leads (names, companies, stages and the start of each draft, but no email addresses, handles or notes), the person's name, role and company, and the message or reply you are working on.

## 2. Add it in Vercel

1. Open your Posterix project in Vercel and go to **Settings → Environment Variables**.
2. Add `GEMINI_API_KEY` with the key as its value. Tick Production (and Preview if you want).
3. Optional extras:
   - `POSTERIX_AI_DAILY_CAP` sets the AI requests allowed per workspace per day. The default is 300.
   - `POSTERIX_AI_MODEL` picks a different Gemini model, e.g. `gemini-3.8-flash` for stronger writing with a lower free daily limit. The default is `gemini-3.5-flash-lite`.
4. Go to **Deployments**, open the latest one and click **Redeploy**, so the new variable takes effect.

## 3. Check it

Open Posterix with sync turned on (a workspace key), go to **Outreach → Today's queue** and click **Ask Posty to write it**. If it says AI is not switched on, check the variable name and redeploy. If it says the key was rejected, create a new key in AI Studio and replace it.

## Getting the day ready each night

Once the key is in, Today shows a switch: **Posty gets it ready each night**. It is off until someone in the workspace turns it on. When it is on, Posterix writes these ahead of time and leaves them in **Clear your day** for a yes or no:

- follow-ups that are due and got no reply (up to 12)
- two posts for each client who has a goal or voice notes (up to 5 clients a night, and none for a client with 3 posts already waiting)
- a weekly report per client, from numbers Posterix counted (up to 5 a night)

It never sends, posts or approves anything.

- The timer is in `vercel.json` (`crons`, 04:00 UTC, 5 to 6 in the morning in Lagos). Vercel's free plan allows one run a day. If the night was missed, the run happens when someone opens Posterix.
- One workspace uses at most 22 AI requests a night. They count towards the daily cap above. The free Gemini limit is shared by all workspaces, so check it in AI Studio as you grow.
- On Google's free tier, Google may use the text to improve its products. Before real client work goes through it, consider turning on billing in AI Studio.
- Optional: add `CRON_SECRET` (any long random text) in Vercel, so only Vercel can start the timer.
- A workspace nobody opens for two weeks is skipped until someone does.

## Running on your own computer

```
npm install
GEMINI_API_KEY=your-key node server.js
```

On Windows PowerShell: `$env:GEMINI_API_KEY="your-key"; node server.js`

## Using Claude instead (paid)

1. Sign in at https://platform.claude.com, add a payment method under **Billing** (the minimum top-up is $5), and create a key under **API keys**.
2. Add it in Vercel as `ANTHROPIC_API_KEY` and redeploy. If only this key is set, Posterix uses Claude Haiku 5.5. If both keys are set, add `POSTERIX_AI_PROVIDER` = `anthropic` to pick Claude.

## What it can and can't do

- Fixed tasks only: opener, reply coach, brief, caption, follow-up, posts, weekly report, rewrite, and Ask Posty (reading a goal, answering questions about the app and what is in the workspace, writing its messages, three takes on a post). The server holds the prompts, so the endpoint can't be used as a general chatbot.
- Each workspace has a daily cap, so a leaked workspace key can't run up a large bill.
- It never sends anything. Every message is still sent by you.
