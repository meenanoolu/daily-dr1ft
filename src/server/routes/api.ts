import { Hono } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import { getUtcDateKey } from '../core/post';
import type {
  CompleteRunRequest,
  DailyStateResponse,
  HazardType,
  SectorConfig,
  ShareScoreRequest,
} from '../../shared/types/game';

export const api = new Hono();

const DEFAULT_POOL: Array<{ hazard: HazardType; label: string }> = [
  { hazard: 'trucks', label: 'Semi-Truck Convoy' },
  { hazard: 'fog', label: 'Midnight Fog' },
  { hazard: 'cones', label: 'Roadwork Chicane' },
  { hazard: 'ice', label: 'Black Ice Drift' },
  { hazard: 'fast', label: 'Speed Trap' },
];

function hashDate(dateKey: string): number {
  let hash = 0;
  for (let i = 0; i < dateKey.length; i++) {
    hash = (hash * 31 + dateKey.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function buildDailySectors(
  dateKey: string,
  mutations: Array<{ hazard: HazardType; label: string; addedBy?: string }>
): SectorConfig[] {
  const seed = hashDate(dateKey);

  // Sector 0: Clean warm-up highway so players grasp steering in 3 seconds
  const sectors: SectorConfig[] = [
    { index: 0, hazard: 'normal', label: 'Open Highway' },
  ];

  // Sectors 1–3: Community !comment mutations first, deterministic daily fallbacks otherwise
  for (let i = 0; i < 3; i++) {
    const mut = mutations[i];
    if (mut) {
      sectors.push({
        index: i + 1,
        hazard: mut.hazard,
        label: mut.label,
        addedBy: mut.addedBy,
      });
    } else {
      const pick = DEFAULT_POOL[(seed + i * 2) % DEFAULT_POOL.length]!;
      sectors.push({
        index: i + 1,
        hazard: pick.hazard,
        label: pick.label,
      });
    }
  }

  // Sector 4: High-energy finish sprint
  sectors.push({ index: 4, hazard: 'fast', label: 'Final Stretch' });

  return sectors;
}

function getYesterdayUtcKey(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

api.get('/state', async (c) => {
  try {
    const postId = context.postId ?? 'dev-post';
    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const dateKey = (await redis.get(`post:${postId}:dateKey`)) ?? getUtcDateKey();

    const [mutationsRaw, streakRaw, lastDate, bestDailyRaw, bestEndlessRaw, runsRaw] =
      await Promise.all([
        redis.get(`post:${postId}:mutations`),
        redis.get(`user:${username}:streak`),
        redis.get(`user:${username}:lastDate`),
        redis.get(`user:${username}:daily:${dateKey}:best`),
        redis.get(`user:${username}:endless:best`),
        redis.get(`post:${postId}:runs`),
      ]);

    const mutations = mutationsRaw ? JSON.parse(mutationsRaw) : [];
    const sectors = buildDailySectors(dateKey, mutations);

    const payload: DailyStateResponse = {
      dateKey,
      postId,
      username,
      sectors,
      userStreak: streakRaw ? Number(streakRaw) : 0,
      bestDailyScore: bestDailyRaw ? Number(bestDailyRaw) : null,
      bestEndlessScore: bestEndlessRaw ? Number(bestEndlessRaw) : 0,
      hasCompletedToday: lastDate === dateKey,
      communityRuns: runsRaw ? Number(runsRaw) : 0,
    };

    return c.json(payload);
  } catch (error) {
    console.error('GET /api/state error:', error);
    return c.json({ status: 'error', message: 'Failed to load daily state' }, 500);
  }
});

api.post('/complete', async (c) => {
  try {
    const postId = context.postId ?? 'dev-post';
    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const dateKey = (await redis.get(`post:${postId}:dateKey`)) ?? getUtcDateKey();
    const body = (await c.req.json()) as CompleteRunRequest;

    let userStreak = Number((await redis.get(`user:${username}:streak`)) ?? '0');
    let bestDailyScore: number | null = null;
    let bestEndlessScore = Number((await redis.get(`user:${username}:endless:best`)) ?? '0');
    let communityRuns = Number((await redis.get(`post:${postId}:runs`)) ?? '0');

    if (body.mode === 'daily') {
      communityRuns = await redis.incrBy(`post:${postId}:runs`, 1);

      const prevBestRaw = await redis.get(`user:${username}:daily:${dateKey}:best`);
      const prevBest = prevBestRaw ? Number(prevBestRaw) : -1;
      bestDailyScore = Math.max(prevBest, body.score);
      await redis.set(`user:${username}:daily:${dateKey}:best`, String(bestDailyScore));

      const lastDate = await redis.get(`user:${username}:lastDate`);
      if (lastDate !== dateKey) {
        const yesterday = getYesterdayUtcKey(dateKey);
        userStreak = lastDate === yesterday ? userStreak + 1 : 1;
        await redis.set(`user:${username}:streak`, String(userStreak));
        await redis.set(`user:${username}:lastDate`, dateKey);
      }
    } else {
      bestEndlessScore = Math.max(bestEndlessScore, body.score);
      await redis.set(`user:${username}:endless:best`, String(bestEndlessScore));
    }

    return c.json({
      status: 'ok',
      userStreak,
      bestDailyScore,
      bestEndlessScore,
      communityRuns,
    });
  } catch (error) {
    console.error('POST /api/complete error:', error);
    return c.json({ status: 'error', message: 'Failed to save run' }, 500);
  }
});

api.post('/share', async (c) => {
  try {
    const postId = context.postId;
    if (!postId) {
      return c.json({ status: 'error', message: 'Missing postId' }, 400);
    }

    const body = (await c.req.json()) as ShareScoreRequest;
    const dateKey = (await redis.get(`post:${postId}:dateKey`)) ?? getUtcDateKey();
    let pinnedCommentId = await redis.get(`post:${postId}:pinnedCommentId`);

    // Fallback: create the pinned score thread if this post predates our post.ts update
    if (!pinnedCommentId) {
      const pinned = await reddit.submitComment({
        id: postId,
        text: `**🏁 Daily Dr1ft (${dateKey}) — Score Thread**\n\nReply with your Daily Dr1ft runs here!`,
      });
      await pinned.distinguish(true);
      pinnedCommentId = pinned.id;
      await redis.set(`post:${postId}:pinnedCommentId`, pinnedCommentId);
    }

    const scoreText =
      `**Daily Dr1ft • ${dateKey}**\n` +
      `${body.sectorIcons}\n` +
      `Score: **${body.score}** | Sectors: **${body.sectorsCleared}/5** | Near-Misses: **${body.nearMisses}**`;

    await reddit.submitComment({
      id: pinnedCommentId as `t1_${string}`,
      text: scoreText,
      runAs: 'USER',
    });

    return c.json({ status: 'shared' });
  } catch (error) {
    console.error('POST /api/share error:', error);
    return c.json({ status: 'error', message: 'Failed to share score' }, 500);
  }
});

api.post('/subscribe', async (c) => {
  try {
    await reddit.subscribeToCurrentSubreddit();
    return c.json({ status: 'subscribed' });
  } catch (error) {
    console.error('POST /api/subscribe error:', error);
    return c.json({ status: 'error', message: 'Failed to subscribe' }, 500);
  }
});