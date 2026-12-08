import { navigateTo, navigateToPost } from '@devvit/web/client';
import { useEffect, useState } from 'react';
import { isPostId } from '../../shared/ids';
import type { ArchiveEntry, ArchiveResponse } from '../../shared/types/profile';
import { Modal } from './Modal';

type ArchiveModalProps = {
  onClose: () => void;
};

function formatDay(dateKey: string): string {
  return new Date(`${dateKey}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Jump to a past day's post, where it plays as Practice Mode. */
function openEntry(entry: ArchiveEntry): void {
  try {
    if (isPostId(entry.postId)) navigateToPost(entry.postId);
    else navigateTo(entry.url);
  } catch (error) {
    console.error('archive navigation failed:', error);
  }
}

export const ArchiveModal = ({ onClose }: ArchiveModalProps) => {
  const [data, setData] = useState<ArchiveResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/archive')
      .then((res) => (res.ok ? res.json() : null))
      .then((body: ArchiveResponse | null) => {
        if (!active) return;
        if (body) setData(body);
        else setFailed(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const todayKey = new Date().toISOString().slice(0, 10);

  return (
    <Modal title="Archive" onClose={onClose}>
      <div className="text-[11px] font-mono text-zinc-300 mb-1.5">
        Replay any past road in Practice Mode. Scores are not saved.
      </div>
      {data === null && (
        <div className="text-zinc-300 py-6 text-center text-[11px] font-mono">
          {failed ? 'Could not load the archive.' : 'Loading…'}
        </div>
      )}
      {data !== null && data.entries.length === 0 && (
        <div className="text-zinc-300 py-6 text-center text-[11px] font-mono">
          No days yet. Check back after tomorrow’s post.
        </div>
      )}
      {data !== null && data.entries.length > 0 && (
        <ul className="flex flex-col gap-[3px]">
          {data.entries.map((entry) => {
            const isCurrent = entry.postId === data.currentPostId;
            const isToday = entry.dateKey === todayKey;
            return (
              <li key={entry.postId}>
                <div
                  className={`flex items-center justify-between gap-2 pl-3 pr-1.5 py-[3px] rounded-lg border ${
                    isCurrent
                      ? 'bg-orange-500/15 border-orange-400'
                      : 'bg-[#141720] border-[#2a3142]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="w-[78px] shrink-0 text-xs font-bold text-white tabular-nums">
                      {formatDay(entry.dateKey)}
                    </span>
                    <span className="px-1.5 py-[1px] rounded-md bg-[#0d0f14] border border-[#2a3142] text-[9.5px] font-mono uppercase tracking-wider text-amber-300 truncate">
                      {entry.modifier}
                    </span>
                  </span>
                  {isCurrent ? (
                    <span className="shrink-0 px-2.5 h-[22px] inline-flex items-center text-[10px] font-black tracking-wider text-orange-300">
                      {isToday ? 'TODAY' : 'YOU ARE HERE'}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openEntry(entry)}
                      aria-label={`Play ${formatDay(entry.dateKey)}`}
                      className="shrink-0 h-[22px] px-3 rounded-full bg-[#ff6b00] text-black text-[11px] font-black hover:brightness-110 active:scale-95 transition cursor-pointer"
                    >
                      {isToday ? 'Play today' : 'Play'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
};
