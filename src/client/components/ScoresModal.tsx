import { useEffect, useState } from 'react';
import type {
  LeaderboardResponse,
  MeResponse,
} from '../../shared/types/profile';
import { Avatar } from './Avatar';
import { LeaderRow } from './LeaderRow';
import { Modal } from './Modal';

type ScoresModalProps = {
  username: string;
  isPractice: boolean;
  onClose: () => void;
};

type Tab = 'everyone' | 'me';

const TABS: Tab[] = ['everyone', 'me'];

type StatCellProps = { label: string; value: string };

const StatCell = ({ label, value }: StatCellProps) => (
  <div className="bg-[#141720] border border-[#2a3142] rounded-lg px-3 py-2">
    <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-300">
      {label}
    </div>
    <div className="text-lg font-black text-white tabular-nums leading-tight">
      {value}
    </div>
  </div>
);

export const ScoresModal = ({
  username,
  isPractice,
  onClose,
}: ScoresModalProps) => {
  const [tab, setTab] = useState<Tab>('everyone');
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [boardFailed, setBoardFailed] = useState(false);
  const [meFailed, setMeFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/leaderboard')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: LeaderboardResponse | null) => {
        if (!active) return;
        if (data) setBoard(data);
        else setBoardFailed(true);
      })
      .catch(() => {
        if (active) setBoardFailed(true);
      });
    fetch('/api/me')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: MeResponse | null) => {
        if (!active) return;
        if (data) setMe(data);
        else setMeFailed(true);
      })
      .catch(() => {
        if (active) setMeFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const shown = board === null ? [] : board.top.slice(0, 7);
  const inTopList = shown.some((row) => row.username === username);
  const stats = me?.stats ?? null;

  return (
    <Modal title="Scores" onClose={onClose}>
      <div
        className="grid grid-cols-2 gap-px bg-zinc-700 border border-zinc-700 rounded-sm mb-3"
        role="tablist"
      >
        {TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`py-1.5 text-xs font-black uppercase tracking-wider cursor-pointer ${
              tab === id
                ? 'bg-orange-500 text-black'
                : 'bg-[#141720] text-zinc-200 hover:text-white'
            }`}
          >
            {id === 'everyone' ? 'Everyone' : 'Me'}
          </button>
        ))}
      </div>

      {tab === 'everyone' && (
        <div className="font-mono text-[11px]">
          <div className="text-zinc-300 font-bold mb-1.5">
            {isPractice ? 'THAT DAY’S TOP DRIVERS' : 'TODAY’S TOP DRIVERS'}
          </div>
          {board === null && (
            <div className="text-zinc-300 py-6 text-center">
              {boardFailed ? 'Could not load scores.' : 'Loading…'}
            </div>
          )}
          {board !== null && board.top.length === 0 && (
            <div className="text-zinc-300 py-6 text-center">
              No runs yet. Be the first driver of the day.
            </div>
          )}
          <div className="flex flex-col gap-1">
            {shown.map((row, idx) => (
              <LeaderRow
                key={`${row.username}-${idx}`}
                rank={idx + 1}
                row={row}
                isMe={row.username === username}
                card
              />
            ))}
            {board !== null && board.me && board.rank && !inTopList && (
              <>
                <div className="text-center text-zinc-500 leading-none">⋮</div>
                <LeaderRow rank={board.rank} row={board.me} isMe card />
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'me' && (
        <div>
          {stats === null ? (
            <div className="text-zinc-300 py-6 text-center text-[11px] font-mono">
              {meFailed ? 'Could not load your stats.' : 'Loading…'}
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center text-center mb-4 mt-1">
                <span className="rounded-full p-[3px] bg-gradient-to-b from-orange-500 to-amber-400">
                  <span className="block rounded-full bg-[#0d0f14] p-[3px]">
                    <Avatar
                      username={me?.username ?? username}
                      url={me?.snoovatarUrl ?? null}
                      size={62}
                    />
                  </span>
                </span>
                <div className="mt-2 text-base font-black text-white truncate max-w-full">
                  u/{me?.username ?? username}
                </div>
                <span className="mt-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-400/10 border border-amber-400/60 text-[11px] font-bold text-amber-300 tabular-nums">
                  🔥 {stats.currentStreak}d streak · best {stats.bestStreak}d
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <StatCell
                  label="Current Streak"
                  value={`${stats.currentStreak}d`}
                />
                <StatCell label="Best Streak" value={`${stats.bestStreak}d`} />
                <StatCell
                  label="Runs Completed"
                  value={String(stats.totalRuns)}
                />
                <StatCell label="Best Score" value={String(stats.bestScore)} />
                <StatCell
                  label="Avg Score"
                  value={stats.avgScore === null ? '—' : String(stats.avgScore)}
                />
                <StatCell
                  label="Near Misses"
                  value={String(stats.totalNearMisses)}
                />
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
};
