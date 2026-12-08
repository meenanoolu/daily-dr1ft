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

/** Where the difficulty dot sits on the gauge (0 = Easy end, 1 = Hard end), from the real traffic pace. */
function gaugePosition(pace: number): number {
  if (pace < 0) return 0.12;
  if (pace > 0) return 0.88;
  return 0.5;
}

type StatTileProps = { label: string; value: string };

const StatTile = ({ label, value }: StatTileProps) => (
  <div className="flex flex-col items-center justify-center px-2 py-1.5 bg-[#181d29] border border-[#2a3142] rounded-lg">
    <span className="text-[21px] leading-none font-black text-white tabular-nums">
      {value}
    </span>
    <span className="mt-1 text-[10px] font-mono uppercase tracking-wider text-zinc-400">
      {label}
    </span>
  </div>
);

export const Splash = () => {
  const [state, setState] = useState<DailyStateResponse | null>(null);
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DailyStateResponse | null) => {
        if (active && data) {
          setState(data);
          setJoined(Boolean(data.joined));
        }
      })
      .catch(() => {
        // Keep splash playable even if state fetch is delayed
      });
    return () => {
      active = false;
    };
  }, []);

  const handleJoin = async () => {
    if (joined || joining) return;
    setJoining(true);
    try {
      const res = await fetch('/api/subscribe', { method: 'POST' });
      if (res.ok) setJoined(true);
    } catch {
      // Leave the pill as "+ Join" so the player can retry.
    } finally {
      setJoining(false);
    }
  };

  const dateKey = state?.dateKey ?? new Date().toISOString().slice(0, 10);
  const rule = getDailyRule(dateKey);
  const isPractice = state?.isPractice ?? false;
  const runs = state?.communityRuns ?? 0;

  const ctaLabel = isPractice
    ? 'PRACTICE THIS ROAD →'
    : state?.hasCompletedToday
      ? 'BEAT YOUR DAILY SCORE →'
      : 'DRIVE TODAY’S RUN →';

  return (
    <div className="flex flex-col justify-evenly gap-1.5 h-dvh overflow-hidden bg-[#0d0f14] text-zinc-100 px-3 py-2 select-none">
      {/* Timing-tower header: date + streak on the left, Join on the right */}
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tracking-wider text-zinc-300">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="px-2 py-0.5 rounded-sm bg-[#141720] border border-zinc-700 border-l-4 border-l-orange-500 text-zinc-100 tabular-nums truncate">
            {isPractice ? `PRACTICE · ${dateKey}` : dateKey}
          </span>
          {state && state.userStreak > 0 && (
            <span className="px-2 py-0.5 rounded-sm bg-[#141720] border border-amber-500/70 text-amber-300 tabular-nums shrink-0">
              🔥 {state.userStreak}d
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleJoin}
          disabled={joined || joining}
          className={`shrink-0 px-2.5 py-0.5 rounded-sm border font-bold cursor-pointer transition-colors ${
            joined
              ? 'border-zinc-700 text-zinc-300 cursor-default'
              : 'border-orange-500 text-orange-400 hover:bg-orange-500 hover:text-black'
          }`}
        >
          {joined ? '✓ Joined' : '+ Join'}
        </button>
      </div>

      {/* Hero */}
      <div className="flex flex-col items-center text-center min-h-0">
        <h1 className="text-[32px] sm:text-4xl font-black italic tracking-tight text-white leading-none">
          DAILY <span className="text-orange-500">DR1FT</span>
        </h1>
        <p className="text-xs text-zinc-300 mt-1 max-w-sm leading-snug">
          Survive 40 seconds. Comment{' '}
          <span className="font-mono text-amber-300">
            !fog !ice !trucks !cones !fast
          </span>{' '}
          to sabotage the road for everyone.
        </p>

        {/* Difficulty gauge, driven by today's real traffic pace */}
        <div className="mt-1.5 w-full max-w-sm">
          <div className="text-[11px] font-mono uppercase tracking-wider text-amber-300 truncate">
            {rule.name}
            {rule.scoreMult > 1 ? ` · ×${rule.scoreMult}` : ''}
          </div>
          <div className="flex items-center gap-2 mt-0.5 text-[10px] font-mono uppercase text-zinc-300">
            <span>Easy</span>
            <div
              className="relative flex-1 h-0.5 bg-zinc-700"
              role="img"
              aria-label={`Difficulty: ${
                rule.pace < 0 ? 'easy' : rule.pace > 0 ? 'hard' : 'medium'
              }`}
            >
              <span
                className="absolute top-1/2 w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-orange-500 border border-[#0d0f14]"
                style={{ left: `${gaugePosition(rule.pace) * 100}%` }}
              />
            </div>
            <span>Hard</span>
          </div>
        </div>

        {/* Telemetry bar: five sector segments, amber tick when a commenter added it */}
        <div className="grid grid-cols-5 gap-px mt-2 w-full max-w-sm bg-[#2a3142] border border-[#2a3142] rounded-lg overflow-hidden">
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
              <span className="text-[10px] font-semibold w-full truncate text-center mt-0.5 text-white">
                {HAZARD_SHORT[sector.hazard]}
              </span>
              <span
                className={`text-[9px] w-full truncate text-center ${
                  sector.addedBy ? 'text-amber-300' : 'text-transparent'
                }`}
              >
                {sector.addedBy ? `by u/${sector.addedBy}` : '·'}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Primary CTA + live community stats */}
      <div className="flex flex-col items-center gap-2">
        <button
          className="w-full max-w-sm py-2.5 px-6 rounded-lg bg-[#ff6b00] text-black font-black text-base tracking-wide cursor-pointer shadow-[0_3px_0_#b34700] hover:brightness-110 active:translate-y-[1px] active:shadow-[0_2px_0_#b34700] transition"
          onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
        >
          {ctaLabel}
        </button>
        <div className="grid grid-cols-2 gap-2 w-full max-w-sm">
          <StatTile label="Runs Today" value={runs > 0 ? String(runs) : '—'} />
          <StatTile
            label="Avg Score"
            value={
              runs > 0 && state?.avgScore != null ? String(state.avgScore) : '—'
            }
          />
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
