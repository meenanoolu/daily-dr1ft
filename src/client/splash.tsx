import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DailyStateResponse, HazardType, SectorConfig } from '../shared/types/game';
import { getDailyRule } from '../shared/dailyRule';

const HAZARD_META: Record<HazardType, { icon: string; label: string; badge: string }> = {
  normal: {
    icon: '🛣️',
    label: 'Open Highway',
    badge: 'bg-zinc-800/90 text-zinc-200 border-zinc-700',
  },
  trucks: {
    icon: '🚛',
    label: 'Big Rig Convoy',
    badge: 'bg-amber-950/80 text-amber-300 border-amber-700/60',
  },
  fog: {
    icon: '🌫️',
    label: 'Midnight Fog',
    badge: 'bg-slate-800/90 text-slate-200 border-slate-600',
  },
  fast: {
    icon: '⚡',
    label: 'Speed Trap',
    badge: 'bg-rose-950/80 text-rose-300 border-rose-700/60',
  },
  cones: {
    icon: '🚧',
    label: 'Roadwork Chicane',
    badge: 'bg-orange-950/80 text-orange-300 border-orange-700/60',
  },
  ice: {
    icon: '🧊',
    label: 'Black Ice Drift',
    badge: 'bg-cyan-950/80 text-cyan-300 border-cyan-700/60',
  },
};

const HAZARD_POOL: HazardType[] = ['cones', 'trucks', 'fog', 'fast', 'ice'];

/** Deduplicates base sectors while preserving community-mutated (addedBy) sectors. */
function dedupeSectors(sectors: SectorConfig[]): SectorConfig[] {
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
      label: HAZARD_META[replacement].label,
    };
  });
}

export const Splash = () => {
  const [state, setState] = useState<DailyStateResponse | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DailyStateResponse | null) => {
        if (active && data) {
          setState({
            ...data,
            sectors: data.sectors?.length ? dedupeSectors(data.sectors) : [],
          });
        }
      })
      .catch(() => {
        // Keep splash playable even if state fetch is delayed
      });
    return () => {
      active = false;
    };
  }, []);

  const rule = getDailyRule(state?.dateKey ?? new Date().toISOString().slice(0, 10));

  return (
    <div className="flex flex-col justify-between min-h-screen bg-[#07080f] text-zinc-100 p-4 sm:p-6 select-none">
      {/* Top Bar */}
      <div className="flex items-center justify-between text-xs font-mono tracking-wider text-zinc-400">
        <span className="px-2 py-1 rounded bg-[#111322] border border-zinc-800 text-zinc-200">
          {state?.dateKey ?? 'TODAY'}
        </span>
        <div className="flex items-center gap-2">
          {state && state.userStreak > 0 && (
            <span className="px-2 py-1 rounded bg-orange-500/15 border border-orange-500/40 text-orange-300">
              🔥 {state.userStreak}d streak
            </span>
          )}
          <span className="px-2 py-1 rounded bg-[#111322] border border-zinc-800">
            {state?.communityRuns ?? 0} runs
          </span>
        </div>
      </div>

      {/* Hero */}
      <div className="flex flex-col items-center text-center my-4">
        <div className="text-[11px] font-mono uppercase tracking-[0.25em] text-orange-400 mb-1">
          4-Lane Community Highway
        </div>
        <h1 className="text-4xl sm:text-5xl font-black italic tracking-tight text-white drop-shadow-[0_0_14px_rgba(249,115,22,0.85)]">
          DAILY <span className="text-orange-400">DR1FT</span>
        </h1>
        <p className="text-xs sm:text-sm text-zinc-400 mt-2 max-w-sm">
          Survive 40 seconds across 5 daily sectors. Thread tight gaps to chain{' '}
          <span className="text-yellow-300 font-semibold">x5 drift combos</span>—or comment{' '}
          <span className="font-mono text-zinc-200">!trucks !fog !ice !cones !fast</span> to
          sabotage today's road for everyone.
        </p>

        <div className="mt-3 text-[11px] font-mono uppercase tracking-wider text-orange-300">
          {rule.name} · {rule.detail}
        </div>
        {state?.topDriver && (
          <div className="mt-1 text-xs font-mono text-zinc-300">
            🥇 Top driver: <span className="text-white font-bold">u/{state.topDriver.username}</span>{' '}
            ({state.topDriver.score})
          </div>
        )}

        {/* Live Sector Strip */}
        <div className="flex flex-wrap justify-center gap-1.5 mt-4 max-w-md">
          {(state?.sectors ?? []).map((sector) => {
            const meta = HAZARD_META[sector.hazard];
            return (
              <div
                key={sector.index}
                className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium ${meta.badge}`}
                title={sector.addedBy ? `Mutated by u/${sector.addedBy}` : sector.label}
              >
                <span>{meta.icon}</span>
                <span>{sector.label}</span>
                {sector.addedBy && (
                  <span className="text-[10px] opacity-75 font-mono">u/{sector.addedBy}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Primary CTA */}
      <div className="flex flex-col items-center gap-2">
        <button
          className="w-full max-w-xs py-3 px-6 rounded-xl bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-500 hover:to-amber-400 active:scale-[0.98] text-white font-black text-base tracking-wide shadow-[0_0_20px_rgba(249,115,22,0.35)] cursor-pointer transition-all"
          onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
        >
          {state?.hasCompletedToday ? 'BEAT YOUR DAILY SCORE →' : 'DRIVE TODAY’S RUN →'}
        </button>
        {state?.bestDailyScore !== null && state?.bestDailyScore !== undefined && (
          <div className="text-xs font-mono text-zinc-400">
            Today's Best:{' '}
            <span className="text-zinc-100 font-bold">{state.bestDailyScore}</span>
          </div>
        )}
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);