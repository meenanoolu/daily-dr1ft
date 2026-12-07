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

export interface DailyStateResponse {
  dateKey: string;
  postId: string;
  username: string;
  sectors: SectorConfig[];
  userStreak: number;
  bestDailyScore: number | null;
  bestEndlessScore: number;
  hasCompletedToday: boolean;
  communityRuns: number;
  topDriver: TopDriver | null;
}

export interface CompleteRunRequest {
  mode: 'daily' | 'endless';
  score: number;
  sectorsCleared: number;
  nearMisses: number;
  survived: boolean;
}

export interface ShareScoreRequest {
  score: number;
  sectorsCleared: number;
  nearMisses: number;
  sectorIcons: string; // e.g. "🟩🚛🌫️⚡🏁"
}