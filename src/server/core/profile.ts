import { reddit, redis } from '@devvit/web/server';
import { getDailyRule } from '../../shared/dailyRule';
import { isPostId } from '../../shared/ids';
import type { ArchiveEntry, LifetimeStats } from '../../shared/types/profile';

const SNOO_TTL_SECONDS = 24 * 60 * 60;
const ARCHIVE_KEY = 'archive:posts';
const ARCHIVE_DAYS = 14;
const SUBSCRIBERS_KEY = 'subscribers:daily';

function num(value: string | null | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// ---------------------------------------------------------------- Snoovatars

/** Snoovatar image URL, cached for 24h. Null when the user has none or the lookup fails. */
export async function getSnoovatar(username: string): Promise<string | null> {
  const key = `snoo:${username}`;
  try {
    const cached = await redis.get(key);
    if (cached !== undefined) return cached === '' ? null : cached;
  } catch {
    // Fall through to a live lookup.
  }
  try {
    const url = await reddit.getSnoovatarUrl(username);
    try {
      await redis.set(key, url ?? '', {
        expiration: new Date(Date.now() + SNOO_TTL_SECONDS * 1000),
      });
    } catch {
      // Caching is best effort.
    }
    return url ?? null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- Joined flag

export async function hasJoined(username: string): Promise<boolean> {
  try {
    return (await redis.hGet(SUBSCRIBERS_KEY, username)) === 'true';
  } catch {
    return false;
  }
}

// ----------------------------------------------------------- Lifetime stats

function statsKey(username: string): string {
  return `user:${username}:stats`;
}

export async function readLifetimeStats(
  username: string
): Promise<LifetimeStats> {
  const [raw, streakRaw] = await Promise.all([
    redis.hGetAll(statsKey(username)),
    redis.get(`user:${username}:streak`),
  ]);
  const totalRuns = num(raw.totalRuns);
  const totalScore = num(raw.totalScore);
  const currentStreak = num(streakRaw);
  return {
    totalRuns,
    bestScore: num(raw.bestScore),
    totalScore,
    bestStreak: Math.max(num(raw.bestStreak), currentStreak),
    currentStreak,
    totalNearMisses: num(raw.totalNearMisses),
    avgScore: totalRuns > 0 ? Math.round(totalScore / totalRuns) : null,
  };
}

export type LifetimeRun = {
  username: string;
  score: number;
  nearMisses: number;
  currentStreak: number;
};

/**
 * Records one valid Daily run. Counters use atomic increments; the "best" fields
 * use an optimistic watch/multi transaction, retried a couple of times on conflict.
 */
export async function recordLifetimeRun(run: LifetimeRun): Promise<void> {
  const key = statsKey(run.username);
  await Promise.all([
    redis.hIncrBy(key, 'totalRuns', 1),
    redis.hIncrBy(key, 'totalScore', run.score),
    redis.hIncrBy(key, 'totalNearMisses', run.nearMisses),
  ]);

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const txn = await redis.watch(key);
      const [bestScoreRaw, bestStreakRaw] = await redis.hMGet(key, [
        'bestScore',
        'bestStreak',
      ]);
      await txn.multi();
      await txn.hSet(key, {
        bestScore: String(Math.max(num(bestScoreRaw), run.score)),
        bestStreak: String(Math.max(num(bestStreakRaw), run.currentStreak)),
        currentStreak: String(run.currentStreak),
      });
      const result = await txn.exec();
      if (Array.isArray(result) && result.length > 0) return;
    } catch {
      // Retry on a conflicting write.
    }
  }
}

// ------------------------------------------------------ Community run totals

function runStatsKey(postId: string, dateKey: string): string {
  return `post:${postId}:runStats:${dateKey}`;
}

export async function recordRunTotals(
  postId: string,
  dateKey: string,
  score: number
): Promise<void> {
  const key = runStatsKey(postId, dateKey);
  await Promise.all([
    redis.hIncrBy(key, 'runs', 1),
    redis.hIncrBy(key, 'scoreSum', score),
  ]);
}

/** Average score across today's counted runs, or null before the first one. */
export async function readAvgScore(
  postId: string,
  dateKey: string
): Promise<number | null> {
  try {
    const [runsRaw, sumRaw] = await redis.hMGet(runStatsKey(postId, dateKey), [
      'runs',
      'scoreSum',
    ]);
    const runs = num(runsRaw);
    return runs > 0 ? Math.round(num(sumRaw) / runs) : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ Archive

function parseArchiveEntry(raw: string): ArchiveEntry | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    const { dateKey, postId, url, title, modifier } = value;
    if (
      typeof dateKey === 'string' &&
      typeof postId === 'string' &&
      typeof url === 'string' &&
      typeof title === 'string' &&
      typeof modifier === 'string'
    ) {
      return { dateKey, postId, url, title, modifier };
    }
    return null;
  } catch {
    return null;
  }
}

export async function recordArchive(entry: ArchiveEntry): Promise<void> {
  await redis.hSet(ARCHIVE_KEY, { [entry.postId]: JSON.stringify(entry) });
}

/** Indexes a post in the archive if it is missing (covers posts made before the archive existed). */
export async function ensureArchived(
  postId: string,
  dateKey: string
): Promise<void> {
  try {
    if (!isPostId(postId)) return;
    if (await redis.hGet(ARCHIVE_KEY, postId)) return;
    const post = await reddit.getPostById(postId);
    await recordArchive({
      dateKey,
      postId,
      url: `https://www.reddit.com${post.permalink}`,
      title: post.title,
      modifier: getDailyRule(dateKey).name,
    });
  } catch (error) {
    console.error('ensureArchived error:', error);
  }
}

/** Newest first, at most the last 14 days. */
export async function readArchive(): Promise<ArchiveEntry[]> {
  const all = await redis.hGetAll(ARCHIVE_KEY);
  const entries: ArchiveEntry[] = [];
  for (const raw of Object.values(all)) {
    const entry = parseArchiveEntry(raw);
    if (entry) entries.push(entry);
  }
  entries.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  return entries.slice(0, ARCHIVE_DAYS);
}
