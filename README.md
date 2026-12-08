# 🏁 Daily Dr1ft

**▶ Play it now: [r/DailyDr1ft](https://www.reddit.com/r/DailyDr1ft/)** (open today's post and tap **Drive Today's Run**)

A 40-second daily arcade drifter built for Reddit's Game of the Day Hackathon. Everyone drives the **same road** each day, and the **comments section rewrites it**.

Built with **Devvit Web**, **Hono**, **Redis**, **React + HTML5 Canvas**, and **Devvit Journeys**.

## How to Play & Sabotage (10 seconds)

**Drive:** `←` / `→` or `A` / `D` on desktop. Hold the left or right half of the screen on mobile. Survive 5 sectors (8 seconds each). Slip close to traffic without touching it to chain `DRIFT x2` to `x5` combos.

**Sabotage:** comment one of these on today's post. The newest three commands become Sectors 3-5 for everyone, with your `u/username` shown in the HUD.

| Command | Hazard | Effect |
| :--- | :--- | :--- |
| `!trucks` | 🚛 Big Rig Convoy | Semi-trucks with tighter passing lanes |
| `!fog` | 🌫️ Midnight Fog | Headlight-cone visibility only |
| `!ice` | 🧊 Black Ice Drift | Low-friction drift physics |
| `!cones` | 🚧 Roadwork Chicane | Cones and barricades across lanes |
| `!fast` | ⚡ Speed Trap | Faster traffic, police and bikes |

The app replies to each command (`🚧 u/name added Roadwork Chicane to Sector 3!`). If that hazard is already on the road, it tells you instead.

## Why It's a Daily Game

* **Same road for everyone.** Traffic is generated from a seeded PRNG (`dateKey` + the road's hazard signature) on a fixed 60 Hz simulation, so every player drives identical traffic and scores are comparable. Changing the road with a comment changes the seed.
* **Weekday rules.** `Easy Monday` / `Easy Tuesday` (slower traffic), `Daily Heat` (standard), `Golden Friday` (scores ×1.5), `Sunday Grand` (faster traffic). They change both speed and scoring in game.
* **Streaks and a daily leaderboard.** A Redis sorted set holds today's top drivers and your rank. Your streak grows each UTC day you play.
* **Practice mode.** Older posts stay playable with a `PRACTICE` badge. They never touch streaks or the leaderboard. The newest post in the subreddit is always the live daily.
* **Share to the thread.** One button posts a run card under a single pinned score comment, so the post stays clean.
* **Endless Mode ∞** (random seed, personal best only) for after you've nailed the daily.

## Architecture

```
src/
  client/
    splash.tsx        Inline feed card: date, streak, today's road strip, CTA
    game.tsx          Expanded 360x560 canvas game, fixed-step sim, WebAudio, end screen
  server/
    index.ts          Hono app (api, telemetry, internal routes)
    core/post.ts      Creates the daily post + pinned score thread
    routes/
      api.ts          /api/state, /complete, /leaderboard, /share, /subscribe
      triggers.ts     onCommentCreate: !commands -> Redis mutations + reply
      scheduler.ts    Daily 00:00 UTC post
      menu.ts         Moderator "Create Today's Daily Dr1ft"
      telemetry.ts    Devvit Journeys bridge
  shared/
    rng.ts            Seeded PRNG (mulberry32) and string hash
    sectors.ts        Road dedupe + seed string
    scoring.ts        Scoring constants and the server-side score cap
    dailyRule.ts      Weekday rules
    hazards.ts        Hazard labels, icons, and command map
```

Redis keys (all per post, so each day is isolated): `post:{id}:dateKey`, `post:{id}:mutations`, `post:{id}:lb:{date}` (sorted set), `post:{id}:pinnedCommentId`, plus per-user streak and best-score keys.

**Integrity.** The server rejects scores above a ceiling derived from run length, near-miss count, finish bonus, and the day's score multiplier (with headroom), and limits score-thread shares per player. Score cards are built server-side from the day's road.

## Local Development & Deploy

```bash
npm install
npm run dev          # devvit playtest on your test subreddit
npm run test:types
npm run lint
npm run deploy       # type-check + lint + devvit upload
npx devvit install r/DailyDr1ft
npx devvit install r/daily_dr1ft_dev
```

Requires Node.js 24 or newer. This project is not published to the app directory; it runs as an uploaded app on its demo subreddits.
