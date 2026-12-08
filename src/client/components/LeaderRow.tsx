import type { LeaderboardRow } from '../../shared/types/profile';
import { Avatar } from './Avatar';

type LeaderRowProps = {
  rank: number;
  row: LeaderboardRow;
  isMe: boolean;
  /** Roomy elevated card used in the Scores modal. */
  card?: boolean;
};

const MEDALS = ['🥇', '🥈', '🥉'];

/** One leaderboard line: rank, Snoovatar, u/name and score. The player's own row is highlighted. */
export const LeaderRow = ({ rank, row, isMe, card = false }: LeaderRowProps) =>
  card ? (
    <div
      className={`flex items-center justify-between gap-2 py-1.5 px-3 rounded-lg border ${
        isMe
          ? 'bg-orange-500/15 border-orange-400 text-white'
          : 'bg-[#141720] border-[#2a3142] text-zinc-100'
      }`}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <span
          className={`inline-flex items-center justify-center w-7 h-7 shrink-0 rounded-md text-[12px] font-black tabular-nums ${
            rank <= 3
              ? 'bg-[#0d0f14] border border-[#2a3142]'
              : 'bg-[#0d0f14] border border-[#2a3142] text-zinc-300'
          }`}
        >
          {MEDALS[rank - 1] ?? rank}
        </span>
        <Avatar username={row.username} url={row.snoovatarUrl} size={28} />
        <span className="truncate text-[13px] font-bold">
          u/{row.username}
          {isMe ? (
            <span className="text-orange-300 font-semibold"> (you)</span>
          ) : null}
        </span>
      </span>
      <span className="text-[15px] font-black text-white tabular-nums shrink-0">
        {row.score}
      </span>
    </div>
  ) : (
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
