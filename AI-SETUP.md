# Turn on Posterix's built-in AI

Posterix uses Claude to write DM openers, coach replies, draft campaign briefs and write hooks and captions. The AI key stays on your server, never in the browser. Until a key is added, the app still works and the AI buttons fall back to copying a ready-made prompt.

## 1. Get an API key

1. Sign in at https://platform.claude.com (a Claude Console account, separate from claude.ai).
2. Add a payment method under **Billing**. Posterix uses Claude Haiku 5.5 by default, at about $0.10 per million input tokens and $0.50 per million output tokens. A typical opener costs a small fraction of a cent.
3. Under **API keys**, create a key named `posterix` and copy it. You only see it once.

## 2. Add it in Vercel

1. Open your Posterix project in Vercel and go to **Settings → Environment Variables**.
2. Add `ANTHROPIC_API_KEY` with the key as its value. Tick Production (and Preview if you want).
3. Optional extras:
   - `POSTERIX_AI_DAILY_CAP` sets the AI requests allowed per workspace per day. The default is 300.
   - `POSTERIX_AI_MODEL` picks a different Claude model, e.g. `claude-sonnet-5-5` for stronger but costlier writing. The default is `claude-haiku-5-5`.
4. Go to **Deployments**, open the latest one and click **Redeploy**, so the new variable takes effect.

## 3. Check it

Open Posterix with sync turned on (a workspace key), go to **Outreach → Today's queue** and click **Write with AI**. If it says AI is not switched on, check the variable name and redeploy.

## Running on your own computer

```
npm install
ANTHROPIC_API_KEY=your-key node server.js
```

On Windows PowerShell: `$env:ANTHROPIC_API_KEY="your-key"; node server.js`

## What it can and can't do

- Fixed tasks only: opener, reply coach, brief, caption. The server holds the prompts, so the endpoint can't be used as a general chatbot.
- Each workspace has a daily cap, so a leaked workspace key can't run up a large bill.
- It never sends anything. Every message is still sent by you.
