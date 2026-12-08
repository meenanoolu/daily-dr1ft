import type { HazardType } from './types/game';

export const HAZARD_LABEL: Record<HazardType, string> = {
  normal: 'Open Highway',
  trucks: 'Big Rig Convoy',
  fog: 'Midnight Fog',
  fast: 'Speed Trap',
  cones: 'Roadwork Chicane',
  ice: 'Black Ice Drift',
};

export const HAZARD_ICON: Record<HazardType, string> = {
  normal: '🛣️',
  trucks: '🚛',
  fog: '🌫️',
  fast: '⚡',
  cones: '🚧',
  ice: '🧊',
};

/** Hazards that can be added by comment commands or picked as a replacement. */
export const HAZARD_POOL: HazardType[] = [
  'cones',
  'trucks',
  'fog',
  'fast',
  'ice',
];

/** Comment command to hazard. Only these five commands mutate the road. */
export const COMMAND_HAZARD: Record<string, HazardType> = {
  '!trucks': 'trucks',
  '!fog': 'fog',
  '!fast': 'fast',
  '!cones': 'cones',
  '!ice': 'ice',
};

export function isHazardType(value: unknown): value is HazardType {
  return typeof value === 'string' && value in HAZARD_LABEL;
}
