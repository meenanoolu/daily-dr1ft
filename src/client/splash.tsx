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
    <div className="flex flex-col justify-between h-dvh overflow-hidden bg-[#0d0f14] text-zinc-100 px-3 py-2.5 select-none">
      {/* Timing-tower header */}
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tracking-wider text-zinc-300">
        <span className="px-2 py-0.5 rounded-sm bg-[#141720] border border-zinc-700 border-l-4 border-l-orange-500 text-zinc-100 tabular-nums">
          {isPractice ? `PRACTICE · ${dateKey}` : dateKey}
        </span>
        <div className="flex items-center gap-1.5">
          {state && state.userStreak > 0 && (
            <span className="px-2 py-0.5 rounded-sm bg-[#141720] border border-amber-500/70 text-amber-300 tabular-nums">
              🔥 {state.userStreak}d
            </span>
          )}
          <span className="px-2 py-0.5 rounded-sm bg-[#141720] border border-zinc-700 tabular-nums">
            {state?.communityRuns ?? 0} runs
          </span>
        </div>
      </div>

      {/* Hero */}
      <div className="flex flex-col items-center text-center min-h-0">
        <h1 className="text-3xl sm:text-4xl font-black italic tracking-tight text-white leading-none">
          DAILY <span className="text-orange-500">DR1FT</span>
        </h1>
        <div className="flex gap-1 mt-1.5" aria-hidden>
          <span className="h-0.5 w-10 bg-orange-500" />
          <span className="h-0.5 w-5 bg-amber-400" />
        </div>
        <p className="text-xs text-zinc-300 mt-1.5 max-w-sm leading-snug">
          Survive 40 seconds. Comment{' '}
          <span className="font-mono text-amber-300">
            !fog !ice !trucks !cones !fast
          </span>{' '}
          to sabotage the road for everyone.
        </p>
        <div className="mt-1 text-[11px] font-mono uppercase tracking-wider text-amber-300 truncate max-w-full">
          {rule.name}
        </div>

        {/* Telemetry bar: five sector segments, amber tick when a commenter added it */}
        <div className="grid grid-cols-5 gap-px mt-2 w-full max-w-sm bg-zinc-700 border border-zinc-700">
          {(state?.sectors ?? []).map((sector) => (
            <div
              key={sector.index}
              className={`flex flex-col items-center min-w-0 px-0.5 py-1 bg-[#141720] border-t-2 leading-tight ${
                sector.addedBy ? 'border-amber-400' : 'border-transparent'
              }`}
              title={
                sector.addedBy
                  ? `${sector.label} · added by u/${sector.addedBy}`
                  : sector.label
              }
            >
              <span className="text-base leading-none">
                {HAZARD_ICON[sector.hazard]}
              </span>
              <span
                className={`text-[10px] font-medium w-full truncate text-center mt-0.5 ${
                  sector.addedBy ? 'text-amber-300' : 'text-zinc-300'
                }`}
              >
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
          className="w-full max-w-xs py-2.5 px-6 rounded-md bg-orange-500 hover:bg-orange-400 active:bg-orange-600 text-black font-black text-base tracking-wide cursor-pointer transition-colors"
          onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
        >
          {ctaLabel}
        </button>
        <div className="text-[11px] font-mono text-zinc-300 truncate max-w-full tabular-nums">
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
