import type { HazardType } from './types/game';

/** Constants shared by the game client and the server score sanity check. */
export const SECTOR_COUNT = 5;
export const SECTOR_DURATION = 8; // seconds per sector
export const DAILY_DURATION = SECTOR_COUNT * SECTOR_DURATION; // 40s
export const FINISH_BONUS = 500;
export const BASE_POINTS_PER_SECOND = 45;
export const NEAR_MISS_BASE = 150;
export const MAX_COMBO = 5;

/** Fastest possible wave interval in the spawner (seconds). */
export const MIN_WAVE_INTERVAL = 0.45;
/** Generous upper bound of near misses a single wave can award. */
export const MAX_NEAR_MISSES_PER_WAVE = 2;
/** Highest speed multiplier outside endless mode: ramp 1.28 + hazard 0.2 + pace headroom. */
const MAX_SPEED_MULT_DAILY = 1.28 + 0.2 + 0.2;
/** Endless mode adds up to 0.85 on top. */
const MAX_SPEED_MULT_ENDLESS = MAX_SPEED_MULT_DAILY + 0.85;
/** Extra tolerance so no legitimate high-skill run is ever rejected. */
const HEADROOM = 1.15;
export const MAX_ENDLESS_SECONDS = 3600;

/**
 * Traffic speed multiplier for a sector: the ramp up the run, a small boost for Speed Trap
 * and Midnight Fog, any Endless ramp, and the day's pace. Shared by the sim and the medal targets.
 */
export function sectorSpeedMult(
  sectorIndex: number,
  hazard: HazardType,
  pace: number,
  endlessBoost = 0
): number {
  const baseRamp = 0.88 + Math.min(sectorIndex, 4) * 0.1;
  const hazardBoost = hazard === 'fast' ? 0.2 : hazard === 'fog' ? 0.05 : 0;
  return baseRamp + hazardBoost + endlessBoost + pace;
}

export type ScoreCapInput = {
  mode: 'daily' | 'endless';
  nearMisses: number;
  scoreMult: number;
  /** Run length in seconds. Only used for endless mode. */
  elapsedSec?: number;
};

/** Highest score a legitimate run could reach. Used to reject forged scores. */
export function getMaxScore({
  mode,
  nearMisses,
  scoreMult,
  elapsedSec,
}: ScoreCapInput): number {
  const seconds =
    mode === 'daily'
      ? DAILY_DURATION
      : Math.min(MAX_ENDLESS_SECONDS, Math.max(0, elapsedSec ?? 0));
  const speed =
    mode === 'daily' ? MAX_SPEED_MULT_DAILY : MAX_SPEED_MULT_ENDLESS;
  const maxWaves = Math.ceil(seconds / MIN_WAVE_INTERVAL) + 1;
  const maxNearMisses = Math.min(
    Math.max(0, nearMisses),
    maxWaves * MAX_NEAR_MISSES_PER_WAVE
  );
  const base = seconds * BASE_POINTS_PER_SECOND * speed;
  const bonus = maxNearMisses * NEAR_MISS_BASE * MAX_COMBO;
  const finish = mode === 'daily' ? FINISH_BONUS : 0;
  return Math.ceil((base + bonus + finish) * scoreMult * HEADROOM);
}
