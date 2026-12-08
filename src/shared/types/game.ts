export type HazardType = 'normal' | 'trucks' | 'fog' | 'fast' | 'cones' | 'ice';

export interface SectorConfig {
  index: number; // 0 to 4 (5 sectors total)
  hazard: HazardType;
  label: string;
  addedBy?: string; // Reddit username who injected this sector via comment
}

export interface TopDriver {
  username: string;
  score: number;
}

/** A recorded driving line: the player's x position every 0.1s of a Daily run. */
export type GhostRun = {
  username: string;
  score: number;
  samples: number[];
};

export interface DailyStateResponse {
  dateKey: string;
  /** True when this post belongs to an earlier UTC day. Practice runs skip streak and leaderboard writes. */
  isPractice: boolean;
  postId: string;
  username: string;
  sectors: SectorConfig[];
  userStreak: number;
  bestDailyScore: number | null;
  bestEndlessScore: number;
  hasCompletedToday: boolean;
  communityRuns: number;
  /** Average score of today's counted runs, or null before the first one. */
  avgScore: number | null;
  /** True when this player already clicked Join (our own flag; the app cannot read memberships). */
  joined: boolean;
  /** Today's #1 ghost, or null until a Daily run sets one. */
  ghost: GhostRun | null;
  topDriver: TopDriver | null;
}

export interface CompleteRunRequest {
  mode: 'daily' | 'endless';
  score: number;
  sectorsCleared: number;
  nearMisses: number;
  survived: boolean;
  /** Run length in seconds (used for the endless score cap). */
  elapsedSec?: number;
}

export interface ShareScoreRequest {
  score: number;
  sectorsCleared: number;
  nearMisses: number;
}
