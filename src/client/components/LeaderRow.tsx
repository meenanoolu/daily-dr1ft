import type { LeaderboardRow } from '../../shared/types/profile';
import { Avatar } from './Avatar';

type LeaderRowProps = {
  rank: number;
  row: LeaderboardRow;
  isMe: boolean;
};

const MEDALS = ['🥇', '🥈', '🥉'];

/** One leaderboard line: rank, Snoovatar, u/name and score. The player's own row is highlighted. */
export const LeaderRow = ({ rank, row, isMe }: LeaderRowProps) => (
  <div
    className={`flex items-center justify-between gap-2 py-1 px-1.5 border-l-2 ${
      isMe
        ? 'bg-orange-500/20 border-orange-400 text-white font-bold'
        : 'border-transparent text-zinc-200'
    }`}
  >
    <span className="flex items-center gap-1.5 min-w-0">
      <span className="w-5 text-center tabular-nums shrink-0">
        {MEDALS[rank - 1] ?? `${rank}.`}
      </span>
      <Avatar username={row.username} url={row.snoovatarUrl} />
      <span className="truncate">
        u/{row.username}
        {isMe ? ' (you)' : ''}
      </span>
    </span>
    <span className="font-bold text-white tabular-nums shrink-0">
      {row.score}
    </span>
  </div>
);
