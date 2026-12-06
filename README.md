# 🏁 Daily Dr1ft

**A Reddit-native daily arcade drifter where the comments section literally rewrites today's highway.**

Built for the **Reddit Game of the Day Hackathon** using **Devvit Web**, **Hono**, **Redis**, **React Canvas**, and **Devvit Journeys**.

## What Makes It Reddit-Native
* **Live Comment Mutators:** Anyone commenting `!trucks`, `!fog`, `!ice`, `!cones`, or `!fast` on today's post mutates a sector of the daily track in real time—complete with live `u/username` attribution in the HUD.
* **Single Pinned Score Thread:** Clicking **Share Score to Thread** posts a formatted run card (`🛣️🚧⚡🌫️🏁`, score, sectors cleared, near-misses) as a reply under one pinned score comment so the subreddit stays clean.
* **Daily Top-5 Leaderboard & Streaks:** Redis sorted sets power today's live Top-5 drivers, personal rank (`YOU #1`), and multi-day streak persistence.
* **Zero-Friction Controls:** Checkered start-line **Click Anywhere to Launch** locks keyboard focus (`← / →` or `A / D`) immediately on desktop and supports hold-left/hold-right steering on mobile.
* **Procedural Web Audio & Visual Juice:** Synthesized Web Audio SFX (near-miss chimes, sector sweeps, crash thuds) with a HUD mute toggle, drift skid marks, speed lines, headlight fog cones, and crash sparks—zero external audio assets.
* **Devvit Journeys Telemetry:** Full client-to-server lifecycle instrumentation (`appReady`, `startJourney`, sector `progress`, `near_miss` / `share_score` interactions, and `endJourney`) bridged cleanly into Hono.

## Comment Commands
Drop any of these in the post comments to mutate today's track:

| Command | Sector Hazard | Effect |
| :--- | :--- | :--- |
| `!trucks` | 🚛 Big Rig Convoy | Heavy semi-trucks with tighter passing lanes |
| `!fog` | 🌫️ Midnight Fog | Radial headlight cone visibility |
| `!ice` | 🧊 Black Ice Drift | Low-friction drift physics + tire skid marks |
| `!cones` | 🚧 Roadwork Chicane | Tight cone obstacles across lanes |
| `!fast` | ⚡ Speed Trap | High-velocity traffic + speed lines |

## Tech Stack
* **Frontend:** React 19, TypeScript, Tailwind CSS, HTML5 2D Canvas, Web Audio API
* **Backend:** Devvit Web (`@devvit/web/server`), Hono, Redis (`zAdd` / `zRange` leaderboards, daily state, streaks)
* **Analytics:** `@devvit/analytics` (Devvit Journeys)

## Local Development & Deploy
```bash
npm install
npm run dev       # Playtest on your test subreddit
npm run test:types
npm run lint
npm run deploy    # Build + devvit upload