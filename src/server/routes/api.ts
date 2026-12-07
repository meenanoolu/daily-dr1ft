import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import { telemetry } from '@devvit/analytics/server/reddit';
import type {
  DailyStateResponse,
  HazardType,
  SectorConfig,
} from '../../shared/types/game';
import { getDailyRule } from '../../shared/dailyRule';

export const api = new Hono();

const DEFAULT_SECTORS: SectorConfig[] = [
  { index: 0, hazard: 'normal', label: 'Open Highway' },
  { index: 1, hazard: 'cones', label: 'Roadwork Chicane' },
  { index: 2, hazard: 'fast', label: 'Speed Trap' },
  { index: 3, hazard: 'fog', label: 'Midnight Fog' },
  { index: 4, hazard: 'fast', label: 'Final Stretch' },
];

const HAZARD_LABELS: Record<HazardType, string> = {
  normal: 'Open Highway',
  trucks: 'Big Rig Convoy',
  fog: 'Midnight Fog',
  fast: 'Speed Trap',
  cones: 'Roadwork Chicane',
  ice: 'Black Ice Drift',
};

function getUtcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function getYesterdayDateKey(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return getUtcDateKey(d);
}

function applyDateFeature(sectors: SectorConfig[], dateKey: string): SectorConfig[] {
  const features: Array<{ hazard: HazardType; label: string }> = [
    { hazard: 'trucks', label: 'Big Rig Convoy' },
    { hazard: 'fog', label: 'Midnight Fog' },
    { hazard: 'fast', label: 'Speed Trap' },
    { hazard: 'cones', label: 'Roadwork Chicane' },
    { hazard: 'ice', label: 'Black Ice Drift' },
  ];
  let hash = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    hash ^= dateKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const feature = features[(hash >>> 0) % features.length]!;
  const next = sectors.map((sector) => ({ ...sector }));
  const sector = next[1];
  if (!sector || sector.addedBy) return next;
  next[1] = { ...sector, hazard: feature.hazard, label: feature.label };
  return next;
}

async function loadDailySectors(postId: string, dateKey: string): Promise<SectorConfig[]> {
  let sectors: SectorConfig[] | null = null;
  const raw = await redis.get(`post:${postId}:sectors:${dateKey}`);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as SectorConfig[];
      if (Array.isArray(parsed) && parsed.length === 5) {
        sectors = parsed;
      }
    } catch {
      // Fall back to defaults if malformed
    }
  }
  if (!sectors) {
    sectors = DEFAULT_SECTORS.map((s) => ({ ...s }));
    await redis.set(`post:${postId}:sectors:${dateKey}`, JSON.stringify(sectors));
  }
  return applyCommunityMutations(postId, applyDateFeature(sectors, dateKey));
}

type StoredMutation = {
  hazard: HazardType;
  label: string;
  addedBy?: string;
};

async function applyCommunityMutations(
  postId: string,
  sectors: SectorConfig[]
): Promise<SectorConfig[]> {
  const raw = await redis.get(`post:${postId}:mutations`);
  if (!raw) return sectors;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return sectors;
  }
  if (!Array.isArray(parsed)) return sectors;

  const mutations = parsed.filter(
    (item): item is StoredMutation =>
      !!item &&
      typeof item === 'object' &&
      typeof (item as StoredMutation).hazard === 'string' &&
      typeof (item as StoredMutation).label === 'string' &&
      (item as StoredMutation).hazard in HAZARD_LABELS
  );

  const next = sectors.map((sector) => ({ ...sector }));
  // Newest first. Overlay onto sectors 2, 3, and 4.
  mutations.slice(0, 3).forEach((mutation, i) => {
    const idx = 2 + i;
    const current = next[idx];
    if (!current) return;
    next[idx] = {
      ...current,
      hazard: mutation.hazard,
      label: mutation.label,
      addedBy: mutation.addedBy,
    };
  });
  return next;
}

api.get('/state', async (c) => {
  try {
    const postId = context.postId ?? 'dev-post';
    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const dateKey = (await redis.get(`post:${postId}:dateKey`)) ?? getUtcDateKey();

    await redis.set(`post:${postId}:dateKey`, dateKey);

    const sectors = await loadDailySectors(postId, dateKey);

    const [
      streakRaw,
      bestDailyRaw,
      bestEndlessRaw,
      completedRaw,
      communityRunsRaw,
      lbRaw,
    ] = await Promise.all([
      redis.get(`user:${username}:streak`),
      redis.get(`user:${username}:bestDaily:${dateKey}`),
      redis.get(`user:${username}:bestEndless`),
      redis.get(`user:${username}:completed:${dateKey}`),
      redis.get(`post:${postId}:communityRuns:${dateKey}`),
      redis.zRange(`post:${postId}:lb:${dateKey}`, 0, 49, { by: 'rank' }),
    ]);

    const leader = [...lbRaw].reverse()[0];
    const response: DailyStateResponse = {
      postId,
      username,
      dateKey,
      sectors,
      userStreak: streakRaw ? Number(streakRaw) || 0 : 0,
      bestDailyScore: bestDailyRaw !== null ? Number(bestDailyRaw) || 0 : null,
      bestEndlessScore: bestEndlessRaw !== null ? Number(bestEndlessRaw) || 0 : 0,
      hasCompletedToday: completedRaw === 'true',
      communityRuns: communityRunsRaw ? Number(communityRunsRaw) || 0 : 0,
      topDriver: leader
        ? { username: leader.member, score: Number(leader.score) || 0 }
        : null,
    };

    return c.json(response);
  } catch (error) {
    console.error('GET /api/state error:', error);
    return c.json({ error: 'Failed to load daily state' }, 500);
  }
});

api.post('/complete', async (c) => {
  try {
    const postId = context.postId ?? 'dev-post';
    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const dateKey = (await redis.get(`post:${postId}:dateKey`)) ?? getUtcDateKey();
    const journeyId = c.req.header('x-devvit-journey-id') ?? '';

    const body = (await c.req.json()) as {
      mode?: 'daily' | 'endless';
      score?: number;
      sectorsCleared?: number;
      nearMisses?: number;
      survived?: boolean;
    };

    const mode = body.mode === 'endless' ? 'endless' : 'daily';
    const score = Math.max(0, Math.round(Number(body.score) || 0));
    const sectorsCleared = Math.max(0, Math.round(Number(body.sectorsCleared) || 0));

    const communityRunsKey = `post:${postId}:communityRuns:${dateKey}`;
    const currentCommunityRuns = Number((await redis.get(communityRunsKey)) ?? '0') || 0;
    const nextCommunityRuns = currentCommunityRuns + 1;
    await redis.set(communityRunsKey, String(nextCommunityRuns));

    const prevBestDailyRaw = await redis.get(`user:${username}:bestDaily:${dateKey}`);
    const prevBestEndlessRaw = await redis.get(`user:${username}:bestEndless`);
    let bestDailyScore = prevBestDailyRaw !== null ? Number(prevBestDailyRaw) || 0 : null;
    let bestEndlessScore = prevBestEndlessRaw !== null ? Number(prevBestEndlessRaw) || 0 : 0;

    let userStreak = Number((await redis.get(`user:${username}:streak`)) ?? '0') || 0;

    if (mode === 'daily') {
      bestDailyScore = bestDailyScore === null ? score : Math.max(bestDailyScore, score);
      await redis.set(`user:${username}:bestDaily:${dateKey}`, String(bestDailyScore));

      const alreadyCompleted = (await redis.get(`user:${username}:completed:${dateKey}`)) === 'true';
      if (!alreadyCompleted) {
        const lastPlayedDate = await redis.get(`user:${username}:lastPlayedDate`);
        if (lastPlayedDate === getYesterdayDateKey()) {
          userStreak += 1;
        } else if (lastPlayedDate !== dateKey) {
          userStreak = 1;
        }
        await redis.set(`user:${username}:streak`, String(userStreak));
        await redis.set(`user:${username}:lastPlayedDate`, dateKey);
        await redis.set(`user:${username}:completed:${dateKey}`, 'true');
      }

      const lbKey = `post:${postId}:lb:${dateKey}`;
      await redis.zAdd(lbKey, { score: bestDailyScore, member: username });
    } else {
      bestEndlessScore = Math.max(bestEndlessScore, score);
      await redis.set(`user:${username}:bestEndless`, String(bestEndlessScore));
    }

    // Non-blocking Devvit Journeys completion telemetry
    if (journeyId) {
      try {
        await telemetry.endJourney({
          journeyId,
          complete: mode === 'daily' ? Boolean(body.survived) || sectorsCleared >= 5 : true,
          game: {
            win: mode === 'daily' ? Boolean(body.survived) : score >= 1000,
            score,
          },
        });
      } catch {
        // Non-blocking in playtest/unapproved builds
      }
    }

    return c.json({
      ok: true,
      userStreak,
      bestDailyScore,
      bestEndlessScore,
      communityRuns: nextCommunityRuns,
      hasCompletedToday: mode === 'daily' ? true : undefined,
      journeyId: journeyId || undefined,
    });
  } catch (error) {
    console.error('POST /api/complete error:', error);
    return c.json({ error: 'Failed to save run completion' }, 500);
  }
});

api.get('/leaderboard', async (c) => {
  try {
    const postId = context.postId ?? 'dev-post';
    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const dateKey = (await redis.get(`post:${postId}:dateKey`)) ?? getUtcDateKey();
    const lbKey = `post:${postId}:lb:${dateKey}`;

    const rawEntries = await redis.zRange(lbKey, 0, 49, { by: 'rank' });
    const sorted = [...rawEntries].reverse();
    const top = sorted.slice(0, 5).map((item) => ({
      username: item.member,
      score: item.score,
    }));

    const foundIdx = sorted.findIndex((item) => item.member === username);
    const rank = foundIdx >= 0 ? foundIdx + 1 : null;

    return c.json({ top, rank });
  } catch (error) {
    console.error('GET /api/leaderboard error:', error);
    return c.json({ top: [], rank: null });
  }
});

api.post('/share', async (c) => {
  try {
    const postId = context.postId;
    if (!postId) {
      return c.json({ error: 'Missing postId in context' }, 400);
    }

    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const dateKey = (await redis.get(`post:${postId}:dateKey`)) ?? getUtcDateKey();

    const body = (await c.req.json()) as {
      score?: number;
      sectorsCleared?: number;
      nearMisses?: number;
      sectorIcons?: string;
    };

    const pinnedKey = `post:${postId}:pinnedCommentId`;
    let pinnedCommentId = await redis.get(pinnedKey);

    if (!pinnedCommentId) {
      const pinnedComment = await reddit.submitComment({
        id: postId as `t3_${string}`,
        text: `🏁 **Daily Dr1ft — ${dateKey} Official Score Thread**\n\nReply with your run results or drop \`!trucks\`, \`!fog\`, \`!ice\`, \`!cones\`, or \`!fast\` in the post comments to mutate today's road!`,
      });
      pinnedCommentId = pinnedComment.id;
      await redis.set(pinnedKey, pinnedCommentId);
    }

    const rule = getDailyRule(dateKey);
    const scoreText =
      `**Daily Drift • ${dateKey} • ${rule.name}**\n` +
      `${body.sectorIcons ?? '🛣️'}\n` +
      `u/${username} — Score: **${Math.round(Number(body.score) || 0)}** | Sectors: **${Math.round(Number(body.sectorsCleared) || 0)}/5** | Near-Misses: **${Math.round(Number(body.nearMisses) || 0)}**`;

    await reddit.submitComment({
      id: pinnedCommentId as `t1_${string}`,
      text: scoreText,
    });

    return c.json({ ok: true, pinnedCommentId });
  } catch (error) {
    console.error('POST /api/share error:', error);
    return c.json({ error: 'Failed to share score' }, 500);
  }
});

api.post('/subscribe', async (c) => {
  try {
    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const postId = context.postId ?? 'dev-post';
    await redis.hSet('subscribers:daily', { [username]: 'true' });
    await redis.set(`user:${username}:subscribedPost:${postId}`, 'true');
    return c.json({ ok: true });
  } catch (error) {
    console.error('POST /api/subscribe error:', error);
    return c.json({ error: 'Failed to subscribe' }, 500);
  }
});

export { HAZARD_LABELS };