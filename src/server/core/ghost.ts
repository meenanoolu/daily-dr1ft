import { redis } from '@devvit/web/server';
import { validateGhostSamples } from '../../shared/ghost';
import type { GhostRun } from '../../shared/types/game';

function ghostKey(postId: string, dateKey: string): string {
  return `post:${postId}:ghost:${dateKey}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Today's #1 ghost, or null if nobody has set one yet. */
export async function readGhost(
  postId: string,
  dateKey: string
): Promise<GhostRun | null> {
  try {
    const raw = await redis.get(ghostKey(postId, dateKey));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    const { username, score } = value;
    const samples = validateGhostSamples(value.samples);
    if (typeof username !== 'string' || typeof score !== 'number' || !samples) {
      return null;
    }
    return { username, score, samples };
  } catch {
    return null;
  }
}

export type GhostCandidate = {
  postId: string;
  dateKey: string;
  username: string;
  score: number;
  /** Raw, untrusted samples from the client. */
  samples: unknown;
  /** Highest score on today's leaderboard, after this run was written. */
  topScore: number;
};

/**
 * Saves the run as today's #1 ghost when it ties or beats the top of the leaderboard
 * and beats the saved ghost. Invalid samples are ignored.
 */
export async function maybeSaveGhost(run: GhostCandidate): Promise<void> {
  const samples = validateGhostSamples(run.samples);
  if (!samples) return;
  if (run.score < run.topScore) return;
  const existing = await readGhost(run.postId, run.dateKey);
  if (existing && run.score <= existing.score) return;
  const ghost: GhostRun = {
    username: run.username,
    score: run.score,
    samples,
  };
  await redis.set(ghostKey(run.postId, run.dateKey), JSON.stringify(ghost));
}
