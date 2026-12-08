import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DailyStateResponse, HazardType } from '../shared/types/game';
import { getDailyRule } from '../shared/dailyRule';
import { HAZARD_ICON } from '../shared/hazards';

const HAZARD_SHORT: Record<HazardType, string> = {
  normal: 'Open',
  trucks: 'Rigs',
  fog: 'Fog',
  fast: 'Speed',
  cones: 'Cones',
  ice: 'Ice',
};

const HAZARD_BADGE: Record<HazardType, string> = {
  normal: 'bg-zinc-800/90 text-zinc-200 border-zinc-700',
  trucks: 'bg-amber-950/80 text-amber-300 border-amber-700/60',
  fog: 'bg-slate-800/90 text-slate-200 border-slate-600',
  fast: 'bg-rose-950/80 text-rose-300 border-rose-700/60',
  cones: 'bg-orange-950/80 text-orange-300 border-orange-700/60',
  ice: 'bg-cyan-950/80 text-cyan-300 border-cyan-700/60',
};

export const Splash = () => {
  const [state, setState] = useState<DailyStateResponse | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DailyStateResponse | null) => {
        if (active && data) setState(data);
      })
      .catch(() => {
        // Keep splash playable even if state fetch is delayed
      });
    return () => {
      active = false;
    };
  }, []);

  const dateKey = state?.dateKey ?? new Date().toISOString().slice(0, 10);
  const rule = getDailyRule(dateKey);
  const isPractice = state?.isPractice ?? false;

  const ctaLabel = isPractice
    ? 'PRACTICE THIS ROAD →'
    : state?.hasCompletedToday
      ? 'BEAT YOUR DAILY SCORE →'
      : 'DRIVE TODAY’S RUN →';

  return (
    <div className="flex flex-col justify-between h-dvh overflow-hidden bg-[#07080f] text-zinc-100 px-3 py-2.5 select-none">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tracking-wider text-zinc-300">
        <span className="px-2 py-0.5 rounded bg-[#111322] border border-zinc-800 text-zinc-100">
          {isPractice ? `PRACTICE · ${dateKey}` : dateKey}
        </span>
        <div className="flex items-center gap-1.5">
          {state && state.userStreak > 0 && (
            <span className="px-2 py-0.5 rounded bg-orange-500/15 border border-orange-500/40 text-orange-300">
              🔥 {state.userStreak}d
            </span>
          )}
          <span className="px-2 py-0.5 rounded bg-[#111322] border border-zinc-800">
            {state?.communityRuns ?? 0} runs
          </span>
        </div>
      </div>

      {/* Hero */}
      <div className="flex flex-col items-center text-center min-h-0">
        <h1 className="text-3xl sm:text-4xl font-black italic tracking-tight text-white drop-shadow-[0_0_14px_rgba(249,115,22,0.85)] leading-none">
          DAILY <span className="text-orange-400">DR1FT</span>
        </h1>
        <p className="text-xs text-zinc-300 mt-1.5 max-w-sm leading-snug">
          Survive 40 seconds. Comment{' '}
          <span className="font-mono text-orange-200">
            !fog !ice !trucks !cones !fast
          </span>{' '}
          to sabotage the road for everyone.
        </p>
        <div className="mt-1 text-[11px] font-mono uppercase tracking-wider text-orange-300 truncate max-w-full">
          {rule.name}
        </div>

        {/* Road strip: one row of five sectors */}
        <div className="grid grid-cols-5 gap-1 mt-2 w-full max-w-sm">
          {(state?.sectors ?? []).map((sector) => (
            <div
              key={sector.index}
              className={`flex flex-col items-center min-w-0 px-0.5 py-1 rounded-md border leading-tight ${HAZARD_BADGE[sector.hazard]}`}
              title={
                sector.addedBy
                  ? `${sector.label} · added by u/${sector.addedBy}`
                  : sector.label
              }
            >
              <span className="text-base leading-none">
                {HAZARD_ICON[sector.hazard]}
              </span>
              <span className="text-[10px] font-medium w-full truncate text-center mt-0.5">
                {sector.addedBy
                  ? `u/${sector.addedBy}`
                  : HAZARD_SHORT[sector.hazard]}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Primary CTA */}
      <div className="flex flex-col items-center gap-1">
        <button
          className="w-full max-w-xs py-2.5 px-6 rounded-xl bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-500 hover:to-amber-400 active:scale-[0.98] text-white font-black text-base tracking-wide shadow-[0_0_20px_rgba(249,115,22,0.35)] cursor-pointer transition-all"
          onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
        >
          {ctaLabel}
        </button>
        <div className="text-[11px] font-mono text-zinc-300 truncate max-w-full">
          {state?.topDriver && (
            <>
              🥇 u/{state.topDriver.username}{' '}
              <span className="text-white font-bold">
                {state.topDriver.score}
              </span>
            </>
          )}
          {state?.topDriver && state.bestDailyScore !== null && (
            <span className="mx-1.5">·</span>
          )}
          {state && state.bestDailyScore !== null && (
            <>
              Your best{' '}
              <span className="text-white font-bold">
                {state.bestDailyScore}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
