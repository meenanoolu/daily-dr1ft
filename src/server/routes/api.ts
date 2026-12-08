import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import { telemetry } from '@devvit/analytics/server/reddit';
import type {
  DailyStateResponse,
  HazardType,
  SectorConfig,
} from '../../shared/types/game';
import { getDailyRule } from '../../shared/dailyRule';
import { HAZARD_ICON, HAZARD_LABEL, isHazardType } from '../../shared/hazards';
import { dedupeSectors } from '../../shared/sectors';
import { hashString } from '../../shared/rng';
import { maybeSaveGhost, readGhost } from '../core/ghost';
import { SECTOR_COUNT, getMaxScore } from '../../shared/scoring';
import {
  MEDAL_LABEL,
  getMedalLadder,
  getMedalProgress,
} from '../../shared/medals';
import type {
  ArchiveResponse,
  LeaderboardResponse,
  LeaderboardRow,
  MeResponse,
} from '../../shared/types/profile';
import {
  ensureArchived,
  getSnoovatar,
  hasJoined,
  readArchive,
  readAvgScore,
  readLifetimeStats,
  recordLifetimeRun,
  recordRunTotals,
} from '../core/profile';

export const api = new Hono();

const MAX_SHARES_PER_POST = 3;

const DEFAULT_SECTORS: SectorConfig[] = [
  { index: 0, hazard: 'normal', label: HAZARD_LABEL.normal },
  { index: 1, hazard: 'cones', label: HAZARD_LABEL.cones },
  { index: 2, hazard: 'fast', label: HAZARD_LABEL.fast },
  { index: 3, hazard: 'fog', label: HAZARD_LABEL.fog },
  { index: 4, hazard: 'fast', label: HAZARD_LABEL.fast },
];

function getUtcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/** Date key shifted by whole days (UTC). */
function shiftDateKey(dateKey: string, days: number): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return getUtcDateKey(d);
}

/** The day a post belongs to. Falls back to today for posts created before the key existed. */
async function getPostDateKey(postId: string): Promise<string> {
  const stored = await redis.get(`post:${postId}:dateKey`);
  if (stored) return stored;
  const today = getUtcDateKey();
  await redis.set(`post:${postId}:dateKey`, today);
  return today;
}

function toCount(value: unknown): number {
  return Math.max(0, Math.round(Number(value) || 0));
}

function applyDateFeature(
  sectors: SectorConfig[],
  dateKey: string
): SectorConfig[] {
  const features: HazardType[] = ['trucks', 'fog', 'fast', 'cones', 'ice'];
  const feature = features[hashString(dateKey) % features.length]!;
  const next = sectors.map((sector) => ({ ...sector }));
  const sector = next[1];
  if (!sector || sector.addedBy) return next;
  next[1] = { ...sector, hazard: feature, label: HAZARD_LABEL[feature] };
  return next;
}

async function loadDailySectors(
  postId: string,
  dateKey: string
): Promise<SectorConfig[]> {
  let sectors: SectorConfig[] | null = null;
  const raw = await redis.get(`post:${postId}:sectors:${dateKey}`);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as SectorConfig[];
      if (Array.isArray(parsed) && parsed.length === SECTOR_COUNT) {
        sectors = parsed;
      }
    } catch {
      // Fall back to defaults if malformed
    }
  }
  if (!sectors) {
    sectors = DEFAULT_SECTORS.map((s) => ({ ...s }));
    await redis.set(
      `post:${postId}:sectors:${dateKey}`,
      JSON.stringify(sectors)
    );
  }
  const mutated = await applyCommunityMutations(
    postId,
    applyDateFeature(sectors, dateKey)
  );
  return dedupeSectors(mutated);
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
      isHazardType((item as StoredMutation).hazard)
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
      label: HAZARD_LABEL[mutation.hazard],
      addedBy: mutation.addedBy,
    };
  });
  return next;
}

const LEADERBOARD_SIZE = 10;

/** Top drivers (highest score first), the caller's true rank and the caller's own row. */
async function readStanding(
  postId: string,
  dateKey: string,
  username: string,
  withAvatars: boolean
): Promise<LeaderboardResponse> {
  const lbKey = `post:${postId}:lb:${dateKey}`;
  const [entries, ascendingRank, total, myScore] = await Promise.all([
    redis.zRange(lbKey, 0, LEADERBOARD_SIZE - 1, { by: 'rank', reverse: true }),
    redis.zRank(lbKey, username),
    redis.zCard(lbKey),
    redis.zScore(lbKey, username),
  ]);
  const rank = ascendingRank === undefined ? null : total - ascendingRank;

  const names = new Set<string>(entries.map((item) => item.member));
  names.add(username);
  const avatars = new Map<string, string | null>();
  if (withAvatars) {
    await Promise.all(
      [...names].map(async (name) => {
        avatars.set(name, await getSnoovatar(name));
      })
    );
  }
  const avatarOf = (name: string): string | null => avatars.get(name) ?? null;

  const top: LeaderboardRow[] = entries.map((item) => ({
    username: item.member,
    score: Number(item.score) || 0,
    snoovatarUrl: avatarOf(item.member),
  }));
  const me: LeaderboardRow | null =
    myScore === undefined
      ? null
      : { username, score: myScore, snoovatarUrl: avatarOf(username) };
  return { top, rank, me };
}

api.get('/state', async (c) => {
  try {
    const postId = context.postId ?? 'dev-post';
    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const dateKey = await getPostDateKey(postId);

    const sectors = await loadDailySectors(postId, dateKey);
    // Index this post in the archive if it is missing (covers posts made before the archive existed).
    await ensureArchived(postId, dateKey);

    const [
      streakRaw,
      bestDailyRaw,
      bestEndlessRaw,
      completedRaw,
      communityRunsRaw,
      standing,
      avgScore,
      joined,
      ghost,
    ] = await Promise.all([
      redis.get(`user:${username}:streak`),
      redis.get(`user:${username}:bestDaily:${dateKey}`),
      redis.get(`user:${username}:bestEndless`),
      redis.get(`user:${username}:completed:${dateKey}`),
      redis.get(`post:${postId}:communityRuns:${dateKey}`),
      readStanding(postId, dateKey, username, false),
      readAvgScore(postId, dateKey),
      hasJoined(username),
      readGhost(postId, dateKey),
    ]);

    const leader = standing.top[0];
    const response: DailyStateResponse = {
      postId,
      username,
      dateKey,
      isPractice: dateKey !== getUtcDateKey(),
      sectors,
      userStreak: streakRaw ? Number(streakRaw) || 0 : 0,
      bestDailyScore:
        bestDailyRaw !== undefined ? Number(bestDailyRaw) || 0 : null,
      bestEndlessScore:
        bestEndlessRaw !== null ? Number(bestEndlessRaw) || 0 : 0,
      hasCompletedToday: completedRaw === 'true',
      communityRuns: communityRunsRaw ? Number(communityRunsRaw) || 0 : 0,
      avgScore,
      joined,
      ghost,
      topDriver: leader
        ? { username: leader.username, score: leader.score }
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
    const dateKey = await getPostDateKey(postId);
    const isPractice = dateKey !== getUtcDateKey();
    const journeyId = c.req.header('x-devvit-journey-id') ?? '';

    const body = (await c.req.json()) as {
      mode?: 'daily' | 'endless';
      score?: number;
      sectorsCleared?: number;
      nearMisses?: number;
      survived?: boolean;
      elapsedSec?: number;
      ghost?: unknown;
    };

    const mode = body.mode === 'endless' ? 'endless' : 'daily';
    const score = toCount(body.score);
    const sectorsCleared = Math.min(SECTOR_COUNT, toCount(body.sectorsCleared));
    const nearMisses = toCount(body.nearMisses);

    // Reject forged scores. Uses the post's own day so Golden Friday's multiplier applies.
    const maxScore = getMaxScore({
      mode,
      nearMisses,
      scoreMult: getDailyRule(dateKey).scoreMult,
      elapsedSec: Number(body.elapsedSec) || 0,
    });
    if (score > maxScore) {
      return c.json({ error: 'Score out of range' }, 400);
    }

    const prevBestDailyRaw = await redis.get(
      `user:${username}:bestDaily:${dateKey}`
    );
    const prevBestEndlessRaw = await redis.get(`user:${username}:bestEndless`);
    let bestDailyScore =
      prevBestDailyRaw !== null ? Number(prevBestDailyRaw) || 0 : null;
    let bestEndlessScore =
      prevBestEndlessRaw !== null ? Number(prevBestEndlessRaw) || 0 : 0;
    let userStreak =
      Number((await redis.get(`user:${username}:streak`)) ?? '0') || 0;

    const communityRunsKey = `post:${postId}:communityRuns:${dateKey}`;
    let communityRuns = Number((await redis.get(communityRunsKey)) ?? '0') || 0;

    if (mode === 'endless') {
      bestEndlessScore = Math.max(bestEndlessScore, score);
      await redis.set(`user:${username}:bestEndless`, String(bestEndlessScore));
    } else if (!isPractice) {
      // Only today's post counts toward the leaderboard, streak and run count.
      communityRuns += 1;
      await redis.set(communityRunsKey, String(communityRuns));

      bestDailyScore =
        bestDailyScore === null ? score : Math.max(bestDailyScore, score);
      await redis.set(
        `user:${username}:bestDaily:${dateKey}`,
        String(bestDailyScore)
      );

      const alreadyCompleted =
        (await redis.get(`user:${username}:completed:${dateKey}`)) === 'true';
      if (!alreadyCompleted) {
        const lastPlayedDate = await redis.get(
          `user:${username}:lastPlayedDate`
        );
        if (lastPlayedDate === shiftDateKey(dateKey, -1)) {
          userStreak += 1;
        } else if (lastPlayedDate !== dateKey) {
          userStreak = 1;
        }
        await redis.set(`user:${username}:streak`, String(userStreak));
        await redis.set(`user:${username}:lastPlayedDate`, dateKey);
        await redis.set(`user:${username}:completed:${dateKey}`, 'true');
      }

      await redis.zAdd(`post:${postId}:lb:${dateKey}`, {
        score: bestDailyScore,
        member: username,
      });

      // Stats are written last and on their own, so a stats error can never lose a score.
      try {
        await recordRunTotals(postId, dateKey, score);
        await recordLifetimeRun({
          username,
          score,
          nearMisses,
          currentStreak: userStreak,
        });
      } catch (error) {
        console.error('stats write error:', error);
      }

      // Today's #1 ghost. Invalid or missing samples are ignored and never block the score.
      try {
        const [top] = await redis.zRange(`post:${postId}:lb:${dateKey}`, 0, 0, {
          by: 'rank',
          reverse: true,
        });
        await maybeSaveGhost({
          postId,
          dateKey,
          username,
          score,
          samples: body.ghost,
          topScore: top ? Number(top.score) || 0 : score,
        });
      } catch (error) {
        console.error('ghost write error:', error);
      }
    }

    // Non-blocking Devvit Journeys completion telemetry
    if (journeyId) {
      try {
        await telemetry.endJourney({
          journeyId,
          complete:
            mode === 'daily'
              ? Boolean(body.survived) || sectorsCleared >= SECTOR_COUNT
              : true,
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
      isPractice,
      userStreak,
      bestDailyScore,
      bestEndlessScore,
      communityRuns,
      hasCompletedToday: mode === 'daily' && !isPractice ? true : undefined,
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
    const dateKey = await getPostDateKey(postId);
    return c.json(await readStanding(postId, dateKey, username, true));
  } catch (error) {
    console.error('GET /api/leaderboard error:', error);
    const empty: LeaderboardResponse = { top: [], rank: null, me: null };
    return c.json(empty);
  }
});

api.get('/me', async (c) => {
  try {
    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const [stats, snoovatarUrl] = await Promise.all([
      readLifetimeStats(username),
      getSnoovatar(username),
    ]);
    const response: MeResponse = { username, snoovatarUrl, stats };
    return c.json(response);
  } catch (error) {
    console.error('GET /api/me error:', error);
    return c.json({ error: 'Failed to load profile' }, 500);
  }
});

api.get('/archive', async (c) => {
  try {
    const postId = context.postId ?? null;
    if (postId) {
      await ensureArchived(postId, await getPostDateKey(postId));
    }
    const response: ArchiveResponse = {
      entries: await readArchive(),
      currentPostId: postId,
    };
    return c.json(response);
  } catch (error) {
    console.error('GET /api/archive error:', error);
    const empty: ArchiveResponse = { entries: [], currentPostId: null };
    return c.json(empty);
  }
});

api.post('/share', async (c) => {
  try {
    const postId = context.postId;
    if (!postId) {
      return c.json({ error: 'Missing postId in context' }, 400);
    }

    const username = (await reddit.getCurrentUsername()) ?? 'driver';
    const dateKey = await getPostDateKey(postId);
    if (dateKey !== getUtcDateKey()) {
      return c.json({ error: 'Practice runs cannot be shared' }, 400);
    }

    const body = (await c.req.json()) as {
      score?: number;
      sectorsCleared?: number;
      nearMisses?: number;
    };
    const score = toCount(body.score);
    const sectorsCleared = Math.min(SECTOR_COUNT, toCount(body.sectorsCleared));
    const nearMisses = toCount(body.nearMisses);

    const rule = getDailyRule(dateKey);
    const maxScore = getMaxScore({
      mode: 'daily',
      nearMisses,
      scoreMult: rule.scoreMult,
    });
    if (score > maxScore) {
      return c.json({ error: 'Score out of range' }, 400);
    }

    // Keep the thread clean: a few score cards per player per post.
    const shareCount = await redis.incrBy(
      `post:${postId}:shares:${username}`,
      1
    );
    if (shareCount > MAX_SHARES_PER_POST) {
      return c.json({ error: 'Share limit reached' }, 429);
    }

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

    // Build the sector strip on the server so the client cannot inject arbitrary text.
    const sectors = await loadDailySectors(postId, dateKey);
    const finished = sectorsCleared >= SECTOR_COUNT;
    const icons =
      sectors
        .slice(0, finished ? SECTOR_COUNT : Math.max(1, sectorsCleared + 1))
        .map((s) => HAZARD_ICON[s.hazard])
        .join('') + (finished ? '🏁' : '💥');

    // The medal is worked out here from the score and today's road, so a client cannot claim one.
    const medal = getMedalProgress(
      { score, sectorsCleared },
      getMedalLadder(sectors, rule)
    ).tier;
    const medalText = medal ? ` Medal: **${MEDAL_LABEL[medal]}** |` : '';

    const scoreText =
      `**Daily Drift • ${dateKey} • ${rule.name}**\n` +
      `${icons}\n` +
      `u/${username} — Score: **${score}** |${medalText} Sectors: **${sectorsCleared}/${SECTOR_COUNT}** | Near-Misses: **${nearMisses}**`;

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
    // Real subreddit subscription. Falls back to the Redis flag if the user
    // declines the prompt or the app is not yet approved to act as the user.
    let subscribed = false;
    try {
      await reddit.subscribeToCurrentSubreddit();
      subscribed = true;
    } catch (error) {
      console.error('subscribeToCurrentSubreddit failed:', error);
    }
    await redis.hSet('subscribers:daily', { [username]: 'true' });
    await redis.set(`user:${username}:subscribedPost:${postId}`, 'true');
    return c.json({ ok: true, subscribed });
  } catch (error) {
    console.error('POST /api/subscribe error:', error);
    return c.json({ error: 'Failed to subscribe' }, 500);
  }
});
