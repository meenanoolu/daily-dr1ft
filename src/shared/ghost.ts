/** How often the player's x position is sampled during a Daily run (samples per second of simulation time). */
export const GHOST_HZ = 10;
/** 40s at 10 Hz is 400 samples, plus the t=0 sample. */
export const GHOST_MAX_SAMPLES = 401;
/** The road spans about 57-303 px; this leaves room without trusting wild values. */
export const GHOST_MIN_X = 40;
export const GHOST_MAX_X = 320;
/** The car tops out near 36 px per sample (355 px/s at 10 Hz); allow headroom. */
export const GHOST_MAX_STEP = 45;

/**
 * Returns the samples if they are a plausible driving line, otherwise null.
 * An invalid ghost is simply ignored; it never blocks a score from saving.
 */
export function validateGhostSamples(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length < 1 || value.length > GHOST_MAX_SAMPLES) return null;
  const samples: number[] = [];
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item)) return null;
    if (item < GHOST_MIN_X || item > GHOST_MAX_X) return null;
    const previous = samples[samples.length - 1];
    if (previous !== undefined && Math.abs(item - previous) > GHOST_MAX_STEP) {
      return null;
    }
    samples.push(item);
  }
  return samples;
}
