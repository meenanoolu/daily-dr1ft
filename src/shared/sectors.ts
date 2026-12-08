import { HAZARD_LABEL, HAZARD_POOL } from './hazards';
import type { HazardType, SectorConfig } from './types/game';

/**
 * Removes repeated hazards from the base road while keeping every
 * community-mutated (addedBy) sector exactly as the commenter set it.
 * Runs on the server so every client receives the same final road.
 */
export function dedupeSectors(sectors: SectorConfig[]): SectorConfig[] {
  const seen = new Set<HazardType>();
  for (const s of sectors) {
    if (s.addedBy) seen.add(s.hazard);
  }
  return sectors.map((sector, idx) => {
    if (sector.addedBy || !seen.has(sector.hazard)) {
      seen.add(sector.hazard);
      return { ...sector, index: idx };
    }
    const replacement = HAZARD_POOL.find((h) => !seen.has(h)) ?? sector.hazard;
    seen.add(replacement);
    return {
      ...sector,
      index: idx,
      hazard: replacement,
      label: HAZARD_LABEL[replacement],
    };
  });
}

/** Hazard order of the road. Usernames are excluded so identical roads share a seed. */
export function sectorSignature(sectors: SectorConfig[]): string {
  return sectors.map((s) => s.hazard).join('|');
}

/** Seed for the whole run's traffic: the date plus the road's hazard signature. */
export function dailySeedString(
  dateKey: string,
  sectors: SectorConfig[]
): string {
  return `${dateKey}#${sectorSignature(sectors)}`;
}
