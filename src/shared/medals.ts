import type { DailyRule } from './dailyRule';
import {
  BASE_POINTS_PER_SECOND,
  DAILY_DURATION,
  FINISH_BONUS,
  SECTOR_COUNT,
  SECTOR_DURATION,
  sectorSpeedMult,
} from './scoring';
import type { SectorConfig } from './types/game';

export type MedalTier = 'bronze' | 'silver' | 'gold' | 'apex';

export const MEDAL_ORDER: MedalTier[] = ['bronze', 'silver', 'gold', 'apex'];

export const MEDAL_LABEL: Record<MedalTier, string> = {
  bronze: 'Bronze',
  silver: 'Silver',
  gold: 'Gold',
  apex: 'Apex',
};

/**
 * Points of near-miss bonus on top of a clean finish. Calibrated on real Easy Tuesday
 * play (average about 4,300, best about 6,000): Gold sits just above an average finish
 * with combos, Apex needs a near-flawless high-combo run.
 */
const GOLD_EXTRA = 2400;
const APEX_EXTRA = 5200;

/** Sectors that must be cleared (reached) before each tier can be earned. */
const SECTORS_REQUIRED: Record<MedalTier, number> = {
  bronze: 2, // reach Sector 3
  silver: 4, // reach Sector 5
  gold: SECTOR_COUNT, // finish the run
  apex: SECTOR_COUNT,
};

export type MedalLadder = Record<MedalTier, number>;

/** Base survival points earned over the first `seconds` of a Daily run, before near-miss bonuses. */
function baseThrough(
  sectors: SectorConfig[],
  rule: DailyRule,
  seconds: number
): number {
  let total = 0;
  for (let i = 0; i < sectors.length; i++) {
    const sector = sectors[i];
    if (!sector) break;
    const start = i * SECTOR_DURATION;
    const span = Math.min(seconds, start + SECTOR_DURATION) - start;
    if (span <= 0) break;
    total +=
      span *
      BASE_POINTS_PER_SECOND *
      sectorSpeedMult(i, sector.hazard, rule.pace);
  }
  return total * rule.scoreMult;
}

/** Score targets for today's road. Deterministic from the day's pace, multiplier and hazards. */
export function getMedalLadder(
  sectors: SectorConfig[],
  rule: DailyRule
): MedalLadder {
  const cleanFinish =
    baseThrough(sectors, rule, DAILY_DURATION) + FINISH_BONUS * rule.scoreMult;
  return {
    bronze: Math.round(baseThrough(sectors, rule, 2 * SECTOR_DURATION)),
    silver: Math.round(baseThrough(sectors, rule, 4 * SECTOR_DURATION)),
    gold: Math.round(cleanFinish + GOLD_EXTRA * rule.scoreMult),
    apex: Math.round(cleanFinish + APEX_EXTRA * rule.scoreMult),
  };
}

export type MedalRun = {
  score: number;
  sectorsCleared: number;
};

export type MedalProgress = {
  /** Medal earned, or null if none yet. */
  tier: MedalTier | null;
  /** The next tier to aim for, or null at Apex. */
  next: MedalTier | null;
  /** Points still needed for `next` (0 when only progress is missing). */
  pointsToNext: number;
  /** True when `next` also needs the run to get further, not just more points. */
  needsProgress: boolean;
};

/** Highest tier whose score target and progress requirement are both met. */
export function getMedalProgress(
  run: MedalRun,
  ladder: MedalLadder
): MedalProgress {
  let tier: MedalTier | null = null;
  for (const candidate of MEDAL_ORDER) {
    if (
      run.score >= ladder[candidate] &&
      run.sectorsCleared >= SECTORS_REQUIRED[candidate]
    ) {
      tier = candidate;
    }
  }
  const next =
    tier === null
      ? 'bronze'
      : (MEDAL_ORDER[MEDAL_ORDER.indexOf(tier) + 1] ?? null);
  if (next === null) {
    return { tier, next, pointsToNext: 0, needsProgress: false };
  }
  return {
    tier,
    next,
    pointsToNext: Math.max(0, ladder[next] - run.score),
    needsProgress: run.sectorsCleared < SECTORS_REQUIRED[next],
  };
}

/** One short line telling the player what the next medal needs. */
export function medalHint(progress: MedalProgress): string {
  const { next } = progress;
  if (next === null) return 'Top medal earned';
  const label = MEDAL_LABEL[next];
  if (progress.needsProgress) {
    if (next === 'bronze') return 'Reach Sector 3 for Bronze';
    if (next === 'silver') return 'Reach Sector 5 for Silver';
    return `Finish the run for ${label}`;
  }
  return `+${progress.pointsToNext} PTS to ${label}`;
}
