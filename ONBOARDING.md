# Setup with Posty

A new, empty workspace opens on setup instead of an empty Today. Posty asks, reads and writes; the person decides.

**The rule for Posty:** on screen only while asking, reading, writing, waiting or reacting. Never decoration, never over someone's typing, no jokes on errors, and Posty never sends anything.

## The screens

| Step | What happens |
| --- | --- |
| Sign in | Posty waves once |
| What you do | Run clients' accounts, win clients with outreach, or both. Then: just me, or a team |
| Client | Name, plus optional handle, what they do and a few pasted posts. Posty reads the posts and says how they sound; the line can be edited |
| First post | Posty writes one. Keeping it saves a draft |
| First DM | A sheet or one person, then Posty writes the message. The person copies it, sends it and presses Mark sent |
| Connect | Accounts for posting, or Gmail for outreach. Optional |
| All set | The nightly switch (always starts off), invite, client page |

Every working screen has "Do it myself", which opens the normal page with one way back, and "Skip for now". "Put Posty away" closes setup; Ask Posty brings it back. A workspace that is already in use never sees it.

Afterwards there are two moments, each once: the first morning Posty has work ready, and the first reply (or a client's first yes).

Without an AI key, setup still works: Posty says so and offers a blank draft.

## What is stored

`onboarding` in the workspace data, merged across devices like every other collection:

- `setup`: the answers and where the person is (path, team, skipped steps, start and finish times)
- `first:<name>`: something happened, with the time of the first
- `count:<name>:<device>`: a simple count

Clients gained `handle`, `about` and `voiceSummary`. Posty uses the last two whenever it writes for that client, at night too.

## Is it working?

Run `Posterix.onboarding()` in the browser console. It covers the open workspace only. Nothing is sent to an analytics service, and there is no view across workspaces.

| Name | Meaning |
| --- | --- |
| `minutesToFirstValue` | From opening setup to the first kept post or sent DM |
| `first`: `saw-<step>` | Got as far as that step |
| `first`: `post-kept`, `dm-sent`, `reply`, `client-yes`, `night-on` | The firsts |
| `first`: `back-day-1`, `back-day-7`, `morning`, `clear-day-next-morning` | Came back |
| `counts`: `post-as-is` / `post-edited` / `post-dropped`, the same for `dm-` | How good Posty's writing was |
| `counts`: `voice-right` / `voice-changed` | Whether Posty heard the client's voice right |
| `counts`: `skip-<step>`, `self-<step>`, `away-<step>`, `ask-posty` | Where people leave, or ask |

## Changing it

The code is in `posterix.html`, from `setupReady`. Each screen is one entry in `SETUP_VIEW`: pose, title, what Posty says and the work.
Test: `tests/start.e2e.cjs`.
