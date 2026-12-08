export type LifetimeStats = {
  totalRuns: number;
  bestScore: number;
  totalScore: number;
  bestStreak: number;
  currentStreak: number;
  totalNearMisses: number;
  /** Rounded average score per run, or null before the first run. */
  avgScore: number | null;
};

export type MeResponse = {
  username: string;
  snoovatarUrl: string | null;
  stats: LifetimeStats;
};

export type LeaderboardRow = {
  username: string;
  score: number;
  snoovatarUrl: string | null;
};

export type LeaderboardResponse = {
  top: LeaderboardRow[];
  /** The caller's true rank on today's board, or null if they have no score. */
  rank: number | null;
  /** The caller's own row, so it can be pinned when they are outside the top list. */
  me: LeaderboardRow | null;
};

export type ArchiveEntry = {
  dateKey: string;
  postId: string;
  url: string;
  title: string;
  modifier: string;
};

export type ArchiveResponse = {
  entries: ArchiveEntry[];
  currentPostId: string | null;
};
