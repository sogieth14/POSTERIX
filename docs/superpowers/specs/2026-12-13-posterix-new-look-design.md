# Posterix new look + launch video: design

Date: 2026-12-13. Mockup: https://claude.ai/artifact/AeLGXji8bj2x2XXaqxt9Wd

## Why
Posterix is going to launch. When someone opens it they should feel they have every
tool for social media management and outreach in one place, easy and complete: a
command center. The launch video shows the app itself, so the app's look comes first.

## Goals
- Dark, calm, premium UI. One brand palette used in the app, the logo and the video.
- Every tool visible by name on desktop (sidebar), reachable in one tap on phone.
- A dashboard home ("Today") that shows what needs attention now.
- Launch video in the style of the "$100M startup" reference: dark stage, glow,
  one-word kinetic text, tilted 3D shots of the real UI, logo end card.

## Non-goals
- No rebuild in a new framework. No change to how sending works (still manual,
  every send needs confirmation).

## Anti-goals
- Loud, neon, "too much going on". Colour is only where attention is needed.

## Palette (agreed with the user)
| Role | Hex |
|---|---|
| Background | #0b0810 |
| Card | #150f1b, border #2a2131 |
| Magenta: brand, primary actions, active nav | #a3154f (deep #6e0c35, text on dark #e0628f) |
| Light blue: links, secondary info | #7fb0d0 |
| Lime: good news only (sent, live, growth) | #9cb83a |
| Text / muted | #f6eef6 / #a99cae |

Type: Space Grotesk headings, Inter body.

## Approaches considered
1. **Restyle the existing app in place** (chosen). posterix.html is self-contained and
   already themed through CSS variables, so a new palette plus a new navigation shell
   keeps every feature working. Days, not weeks.
2. Rebuild in React/Vite. Cleaner long term, but weeks of work and risk before launch.
3. New marketing site only, app unchanged. Fast, but the video would show the old UI.

Video: build in code (Remotion) from real screenshots of the restyled app, render MP4
in the container. Chosen over hand-editing because words and timing stay easy to change.

## Design
- **Desktop:** V11-style glass sidebar (logo, search, Today, Posts > Calendar / Drafts /
  Media library, Outreach, Clients, Inbox and outbox, Sender, Analytics, Accounts; plan
  card and profile at bottom). Collapses to an icon rail.
- **Today:** stat tiles (scheduled, waiting approval, leads, reply rate), approval queue,
  outreach pipeline, this week strip.
- **Phone:** same content as cards; floating glass pill tab bar (Today, Posts, Outreach,
  Inbox) plus a magenta + button for Create post.
- Existing screens (Drafts, Outreach, Clients, Outbox, Sender, Accounts) get the new
  theme first; layout changes only where the mockup shows them.

## Open
- Launch date (decides polish depth).
- Analytics is in the sidebar but not built yet: placeholder or cut.
- Where posterix.html, app.js and styles.css diverge, posterix.html is treated as the
  live app (app.js/styles.css look like older copies).
