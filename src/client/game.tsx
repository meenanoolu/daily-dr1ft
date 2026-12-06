import './index.css';

import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DailyStateResponse, HazardType, SectorConfig } from '../shared/types/game';

const CANVAS_W = 360;
const CANVAS_H = 560;
const ROAD_LEFT = 36;
const ROAD_W = CANVAS_W - ROAD_LEFT * 2;
const LANE_COUNT = 3;
const LANE_W = ROAD_W / LANE_COUNT;
const SECTOR_DURATION = 8; // 8s per sector × 5 sectors = 40s daily run

const HAZARD_ICON: Record<HazardType, string> = {
  normal: '🛣️',
  trucks: '🚛',
  fog: '🌫️',
  fast: '⚡',
  cones: '🚧',
  ice: '🧊',
};

interface Obstacle {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
  kind: 'car' | 'truck' | 'cone';
  color: string;
  nearMissed: boolean;
}

interface FloatingText {
  x: number;
  y: number;
  text: string;
  alpha: number;
}

interface RunSummary {
  mode: 'daily' | 'endless';
  score: number;
  sectorsCleared: number;
  nearMisses: number;
  survived: boolean;
  sectorIcons: string;
}

const FALLBACK_SECTORS: SectorConfig[] = [
  { index: 0, hazard: 'normal', label: 'Open Highway' },
  { index: 1, hazard: 'cones', label: 'Roadwork Chicane' },
  { index: 2, hazard: 'fast', label: 'Speed Trap' },
  { index: 3, hazard: 'fog', label: 'Midnight Fog' },
  { index: 4, hazard: 'fast', label: 'Final Stretch' },
];

export const Game = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [dailyState, setDailyState] = useState<DailyStateResponse | null>(null);
  const sectorsRef = useRef<SectorConfig[]>(FALLBACK_SECTORS);

  const [mode, setMode] = useState<'daily' | 'endless'>('daily');
  const [phase, setPhase] = useState<'ready' | 'playing' | 'ended'>('ready');
  const [runKey, setRunKey] = useState(0);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [hud, setHud] = useState({
    score: 0,
    sectorIndex: 0,
    sectorLabel: 'Open Highway',
    addedBy: undefined as string | undefined,
    nearMisses: 0,
    progressPct: 0,
  });
  const [shareStatus, setShareStatus] = useState<'idle' | 'sharing' | 'shared' | 'error'>('idle');
  const [subStatus, setSubStatus] = useState<'idle' | 'done'>('idle');

  const keysRef = useRef({ left: false, right: false });

  // Load daily state from server
  useEffect(() => {
    let active = true;
    fetch('/api/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DailyStateResponse | null) => {
        if (active && data) {
          setDailyState(data);
          if (data.sectors?.length) {
            sectorsRef.current = data.sectors;
            setHud((prev) => ({
              ...prev,
              sectorLabel: data.sectors[0]?.label ?? prev.sectorLabel,
              addedBy: data.sectors[0]?.addedBy,
            }));
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Robust keyboard listeners (prevent scroll + clear on blur)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      ) {
        e.preventDefault();
      }
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keysRef.current.left = true;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keysRef.current.right = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keysRef.current.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keysRef.current.right = false;
    };
    const onBlur = () => {
      keysRef.current = { left: false, right: false };
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const finishRun = useCallback(async (result: RunSummary) => {
    keysRef.current = { left: false, right: false };
    setSummary(result);
    setPhase('ended');
    setShareStatus('idle');

    try {
      const res = await fetch('/api/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: result.mode,
          score: result.score,
          sectorsCleared: result.sectorsCleared,
          nearMisses: result.nearMisses,
          survived: result.survived,
        }),
      });
      if (res.ok) {
        const updated = await res.json();
        setDailyState((prev) =>
          prev
            ? {
                ...prev,
                userStreak: updated.userStreak ?? prev.userStreak,
                bestDailyScore: updated.bestDailyScore ?? prev.bestDailyScore,
                bestEndlessScore: updated.bestEndlessScore ?? prev.bestEndlessScore,
                communityRuns: updated.communityRuns ?? prev.communityRuns,
                hasCompletedToday: result.mode === 'daily' ? true : prev.hasCompletedToday,
              }
            : prev
        );
      }
    } catch {
      // Non-blocking save
    }
  }, []);

  // Draw static start-line grid when waiting for player to launch
  useEffect(() => {
    if (phase !== 'ready') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const playerX = CANVAS_W / 2;
    const playerY = CANVAS_H - 96;
    const playerW = 38;
    const playerH = 60;

    // Background & asphalt
    ctx.fillStyle = '#111318';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = '#1f232b';
    ctx.fillRect(ROAD_LEFT, 0, ROAD_W, CANVAS_H);

    // Shoulder stripes
    ctx.fillStyle = '#f97316';
    ctx.fillRect(ROAD_LEFT - 4, 0, 4, CANVAS_H);
    ctx.fillRect(ROAD_LEFT + ROAD_W, 0, 4, CANVAS_H);

    // Dashed lane dividers
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 3;
    ctx.setLineDash([22, 22]);
    for (let lane = 1; lane < LANE_COUNT; lane++) {
      const lx = ROAD_LEFT + lane * LANE_W;
      ctx.beginPath();
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx, CANVAS_H);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Checkered start line right ahead of the car
    const lineY = playerY - playerH / 2 - 26;
    const sq = 12;
    const cols = Math.floor(ROAD_W / sq);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < cols; col++) {
        ctx.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#0f172a';
        ctx.fillRect(ROAD_LEFT + col * sq, lineY + row * sq, sq, sq);
      }
    }

    // Parked player car
    ctx.fillStyle = '#ff4500';
    ctx.fillRect(playerX - playerW / 2, playerY - playerH / 2, playerW, playerH);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(playerX - playerW / 2 + 5, playerY - playerH / 2 + 12, playerW - 10, 14);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(playerX - playerW / 2 + 4, playerY - playerH / 2, 8, 4);
    ctx.fillRect(playerX + playerW / 2 - 12, playerY - playerH / 2, 8, 4);
  }, [phase]);

  // Main 60fps Canvas driving loop
  useEffect(() => {
    if (phase !== 'playing') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    window.focus();
    canvas.focus({ preventScroll: true });

    let cancelled = false;
    const sectors = sectorsRef.current;

    let playerX = CANVAS_W / 2;
    const playerY = CANVAS_H - 96;
    const playerW = 38;
    const playerH = 60;
    let vx = 0;

    let elapsed = 0;
    let score = 0;
    let nearMisses = 0;
    let roadOffset = 0;
    let spawnTimer = 0.8;
    let hudTimer = 0;
    let lastSectorIndex = -1;
    let bannerText = '';
    let bannerAlpha = 0;

    const obstacles: Obstacle[] = [];
    const floats: FloatingText[] = [];
    let rafId = 0;
    let lastTime = performance.now();

    const getSectorAt = (t: number): { sector: SectorConfig; rawIndex: number } => {
      const rawIndex = Math.max(0, Math.floor(t / SECTOR_DURATION));
      if (mode === 'daily') {
        return {
          sector: sectors[Math.min(rawIndex, sectors.length - 1)]!,
          rawIndex,
        };
      }
      return {
        sector: sectors[rawIndex % sectors.length]!,
        rawIndex,
      };
    };

    const spawnSingle = (
      lane: number,
      hazard: HazardType,
      speedMult: number,
      yOffset = 0,
      forceDivider = false
    ) => {
      let x = ROAD_LEFT + lane * LANE_W + LANE_W / 2;
      if (forceDivider) {
        const divider = lane === 0 ? 1 : 2;
        x = ROAD_LEFT + divider * LANE_W;
      } else {
        x += (Math.random() - 0.5) * 26;
      }

      const roll = Math.random();

      if (hazard === 'cones' && roll < 0.55) {
        obstacles.push({
          x,
          y: -30 - yOffset,
          w: 30,
          h: 30,
          speed: 270 * speedMult,
          kind: 'cone',
          color: '#f97316',
          nearMissed: false,
        });
        return;
      }

      if (hazard === 'trucks' && roll < 0.6) {
        obstacles.push({
          x,
          y: -95 - yOffset,
          w: 50,
          h: 102,
          speed: 235 * speedMult,
          kind: 'truck',
          color: '#d97706',
          nearMissed: false,
        });
        return;
      }

      const colors = ['#38bdf8', '#a855f7', '#ec4899', '#22c55e', '#eab308'];
      obstacles.push({
        x,
        y: -60 - yOffset,
        w: 42,
        h: 60,
        speed: (255 + Math.random() * 55) * speedMult,
        kind: 'car',
        color: colors[Math.floor(Math.random() * colors.length)]!,
        nearMissed: false,
      });
    };

    const spawnWave = (hazard: HazardType, speedMult: number, sectorIdx: number) => {
      const primaryLane = Math.floor(Math.random() * LANE_COUNT);

      const straddleChance = sectorIdx === 0 ? 0 : Math.min(0.22, sectorIdx * 0.06);
      const doubleChance = sectorIdx === 0 ? 0 : Math.min(0.35, sectorIdx * 0.1);

      const straddle = Math.random() < straddleChance;
      spawnSingle(primaryLane, hazard, speedMult, 0, straddle);

      if (!straddle && Math.random() < doubleChance) {
        const otherLane = (primaryLane + 1 + Math.floor(Math.random() * 2)) % LANE_COUNT;
        spawnSingle(otherLane, hazard, speedMult, 60 + Math.random() * 50, false);
      }
    };

    const step = (now: number) => {
      if (cancelled) return;
      const dt = Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
      lastTime = now;

      elapsed += dt;
      const totalDailyTime = sectors.length * SECTOR_DURATION;

      if (mode === 'daily' && elapsed >= totalDailyTime) {
        const icons = sectors.map((s) => HAZARD_ICON[s.hazard]).join('') + '🏁';
        void finishRun({
          mode: 'daily',
          score: Math.round(score + 500),
          sectorsCleared: sectors.length,
          nearMisses,
          survived: true,
          sectorIcons: icons,
        });
        return;
      }

      const { sector, rawIndex } = getSectorAt(elapsed);
      if (rawIndex !== lastSectorIndex) {
        lastSectorIndex = rawIndex;
        bannerText = `${HAZARD_ICON[sector.hazard]} ${sector.label.toUpperCase()}`;
        bannerAlpha = 1.4;
      }
      if (bannerAlpha > 0) {
        bannerAlpha = Math.max(0, bannerAlpha - dt * 0.7);
      }

      const isIce = sector.hazard === 'ice';
      const isFast = sector.hazard === 'fast';

      const baseRamp = 0.88 + Math.min(rawIndex, 4) * 0.1;
      const hazardBoost = isFast ? 0.2 : sector.hazard === 'fog' ? 0.05 : 0;
      const endlessBoost = mode === 'endless' ? Math.min(elapsed * 0.014, 0.85) : 0;
      const speedMult = baseRamp + hazardBoost + endlessBoost;

      const accel = isIce ? 640 : 1950;
      const friction = isIce ? 0.96 : 0.82;
      const maxSpeed = isIce ? 350 : 300;

      if (keysRef.current.left) vx -= accel * dt;
      if (keysRef.current.right) vx += accel * dt;
      if (!keysRef.current.left && !keysRef.current.right) {
        vx *= Math.pow(friction, dt * 60);
      }
      vx = Math.max(-maxSpeed, Math.min(maxSpeed, vx));
      playerX += vx * dt;

      const minX = ROAD_LEFT + playerW / 2 + 4;
      const maxX = ROAD_LEFT + ROAD_W - playerW / 2 - 4;
      if (playerX < minX) {
        playerX = minX;
        vx = 0;
      } else if (playerX > maxX) {
        playerX = maxX;
        vx = 0;
      }

      score += dt * 45 * speedMult;
      roadOffset = (roadOffset + 340 * speedMult * dt) % 44;

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnWave(sector.hazard, speedMult, rawIndex);
        const sectorBase = Math.max(0.62, 1.05 - Math.min(rawIndex, 4) * 0.11);
        const hazardAdj = sector.hazard === 'cones' ? -0.06 : isFast ? -0.04 : 0;
        spawnTimer = Math.max(0.42, (sectorBase + hazardAdj) / Math.sqrt(speedMult));
      }

      for (let i = obstacles.length - 1; i >= 0; i--) {
        const o = obstacles[i]!;
        o.y += o.speed * dt;

        const dx = Math.abs(o.x - playerX);
        const dy = Math.abs(o.y - playerY);
        const hitX = (o.w + playerW) * 0.45;
        const hitY = (o.h + playerH) * 0.45;

        if (dx < hitX && dy < hitY) {
          const cleared = Math.min(Math.floor(elapsed / SECTOR_DURATION), sectors.length);
          const icons =
            sectors
              .slice(0, Math.max(1, cleared + 1))
              .map((s) => HAZARD_ICON[s.hazard])
              .join('') + '💥';
          void finishRun({
            mode,
            score: Math.round(score),
            sectorsCleared: cleared,
            nearMisses,
            survived: false,
            sectorIcons: icons,
          });
          return;
        }

        if (!o.nearMissed && o.y > playerY && dx < hitX + 24 && dy < hitY + 24) {
          o.nearMissed = true;
          nearMisses += 1;
          score += 150;
          floats.push({ x: playerX, y: playerY - 36, text: 'NEAR MISS +150', alpha: 1 });
        }

        if (o.y > CANVAS_H + 120) {
          obstacles.splice(i, 1);
        }
      }

      for (let i = floats.length - 1; i >= 0; i--) {
        const f = floats[i]!;
        f.y -= 48 * dt;
        f.alpha -= 1.4 * dt;
        if (f.alpha <= 0) floats.splice(i, 1);
      }

      hudTimer += dt;
      if (hudTimer >= 0.1) {
        hudTimer = 0;
        setHud({
          score: Math.round(score),
          sectorIndex: sector.index,
          sectorLabel: sector.label,
          addedBy: sector.addedBy,
          nearMisses,
          progressPct: mode === 'daily' ? Math.min(100, (elapsed / totalDailyTime) * 100) : 100,
        });
      }

      // --- RENDER ---
      ctx.fillStyle = isIce ? '#0f172a' : '#111318';
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      ctx.fillStyle = isIce ? '#1e293b' : '#1f232b';
      ctx.fillRect(ROAD_LEFT, 0, ROAD_W, CANVAS_H);

      ctx.fillStyle = isFast ? '#ef4444' : isIce ? '#38bdf8' : '#f97316';
      ctx.fillRect(ROAD_LEFT - 4, 0, 4, CANVAS_H);
      ctx.fillRect(ROAD_LEFT + ROAD_W, 0, 4, CANVAS_H);

      ctx.strokeStyle = isIce ? 'rgba(125,211,252,0.45)' : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 3;
      ctx.setLineDash([22, 22]);
      ctx.lineDashOffset = -roadOffset;
      for (let lane = 1; lane < LANE_COUNT; lane++) {
        const lx = ROAD_LEFT + lane * LANE_W;
        ctx.beginPath();
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, CANVAS_H);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      for (const o of obstacles) {
        if (o.kind === 'cone') {
          ctx.fillStyle = '#f97316';
          ctx.beginPath();
          ctx.moveTo(o.x, o.y - 14);
          ctx.lineTo(o.x - 14, o.y + 14);
          ctx.lineTo(o.x + 14, o.y + 14);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(o.x - 7, o.y, 14, 4);
        } else {
          ctx.fillStyle = o.color;
          ctx.fillRect(o.x - o.w / 2, o.y - o.h / 2, o.w, o.h);
          ctx.fillStyle = 'rgba(15,23,42,0.75)';
          ctx.fillRect(o.x - o.w / 2 + 5, o.y + o.h / 2 - 18, o.w - 10, 10);
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(o.x - o.w / 2 + 4, o.y - o.h / 2, 8, 4);
          ctx.fillRect(o.x + o.w / 2 - 12, o.y - o.h / 2, 8, 4);
        }
      }

      ctx.save();
      ctx.translate(playerX, playerY);
      ctx.rotate((vx / maxSpeed) * (isIce ? 0.28 : 0.14));
      ctx.fillStyle = '#ff4500';
      ctx.fillRect(-playerW / 2, -playerH / 2, playerW, playerH);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-playerW / 2 + 5, -playerH / 2 + 12, playerW - 10, 14);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-playerW / 2 + 4, -playerH / 2, 8, 4);
      ctx.fillRect(playerW / 2 - 12, -playerH / 2, 8, 4);
      ctx.restore();

      if (sector.hazard === 'fog') {
        const grad = ctx.createRadialGradient(
          playerX,
          playerY - 60,
          48,
          playerX,
          playerY - 60,
          235
        );
        grad.addColorStop(0, 'rgba(15,23,42,0)');
        grad.addColorStop(0.65, 'rgba(15,23,42,0.72)');
        grad.addColorStop(1, 'rgba(15,23,42,0.95)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      }

      if (bannerAlpha > 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, bannerAlpha);
        ctx.fillStyle = 'rgba(9, 11, 16, 0.78)';
        ctx.fillRect(ROAD_LEFT, 86, ROAD_W, 34);
        ctx.font = 'bold 14px monospace';
        ctx.fillStyle = '#fb923c';
        ctx.textAlign = 'center';
        ctx.fillText(bannerText, CANVAS_W / 2, 108);
        ctx.restore();
      }

      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'center';
      for (const f of floats) {
        ctx.fillStyle = `rgba(250, 204, 21, ${Math.max(0, f.alpha)})`;
        ctx.fillText(f.text, f.x, f.y);
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [phase, mode, runKey, finishRun]);

  const startRun = (nextMode: 'daily' | 'endless') => {
    keysRef.current = { left: false, right: false };
    setHud({
      score: 0,
      sectorIndex: 0,
      sectorLabel: sectorsRef.current[0]?.label ?? 'Open Highway',
      addedBy: sectorsRef.current[0]?.addedBy,
      nearMisses: 0,
      progressPct: nextMode === 'endless' ? 100 : 0,
    });
    setMode(nextMode);
    setSummary(null);
    setPhase('playing');
    setRunKey((k) => k + 1);
  };

  const handleShareScore = async () => {
    if (!summary || shareStatus === 'sharing' || shareStatus === 'shared') return;
    setShareStatus('sharing');
    try {
      const res = await fetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          score: summary.score,
          sectorsCleared: summary.sectorsCleared,
          nearMisses: summary.nearMisses,
          sectorIcons: summary.sectorIcons,
        }),
      });
      setShareStatus(res.ok ? 'shared' : 'error');
    } catch {
      setShareStatus('error');
    }
  };

  const handleSubscribe = async () => {
    if (subStatus === 'done') return;
    try {
      const res = await fetch('/api/subscribe', { method: 'POST' });
      if (res.ok) setSubStatus('done');
    } catch {
      setSubStatus('idle');
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-[#0a0c10] text-zinc-100 p-2 select-none">
      {/* Compact Top HUD */}
      <div className="w-full max-w-[360px] flex items-center justify-between text-xs font-mono mb-1.5 px-1">
        <div>
          <span className="text-zinc-400">SCORE </span>
          <span className="text-white font-bold text-sm">{hud.score}</span>
        </div>
        <div className="text-center truncate px-2">
          <span className="text-orange-400 font-bold">{hud.sectorLabel}</span>
          {hud.addedBy && <span className="text-zinc-400 ml-1">u/{hud.addedBy}</span>}
        </div>
        <div className="text-zinc-400">
          {mode === 'daily' ? `S${hud.sectorIndex + 1}/5` : '∞'}
        </div>
      </div>

      {/* Daily Progress Bar */}
      <div className="w-full max-w-[360px] h-1.5 bg-zinc-800 rounded-full overflow-hidden mb-2">
        <div
          className="h-full bg-orange-500 transition-all duration-100"
          style={{ width: `${hud.progressPct}%` }}
        />
      </div>

      {/* Canvas Container */}
      <div className="relative w-full max-w-[360px] rounded-xl overflow-hidden border border-zinc-800 shadow-2xl">
        <canvas
          ref={canvasRef}
          tabIndex={0}
          width={CANVAS_W}
          height={CANVAS_H}
          className="block w-full h-auto touch-none outline-none"
          onPointerDown={(e) => {
            window.focus();
            e.currentTarget.focus({ preventScroll: true });
            if (phase === 'ready') {
              startRun('daily');
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const isLeft = e.clientX - rect.left < rect.width / 2;
            keysRef.current.left = isLeft;
            keysRef.current.right = !isLeft;
          }}
          onPointerUp={() => {
            keysRef.current = { left: false, right: false };
          }}
          onPointerLeave={() => {
            keysRef.current = { left: false, right: false };
          }}
        />

        {/* Start-Line Launch Prompt */}
        {phase === 'ready' && (
          <div
            onClick={() => {
              window.focus();
              canvasRef.current?.focus({ preventScroll: true });
              startRun('daily');
            }}
            className="absolute inset-0 flex flex-col items-center justify-center pb-24 cursor-pointer"
          >
            <div className="px-4 py-2.5 rounded-xl bg-zinc-950/85 border border-orange-500/60 shadow-xl text-center">
              <div className="text-sm font-black tracking-wider text-white">
                CLICK ANYWHERE TO LAUNCH
              </div>
              <div className="text-[11px] font-mono text-zinc-400 mt-0.5">
                ← / → or A / D • Hold Left / Right on mobile
              </div>
            </div>
          </div>
        )}

        {/* End Screen Overlay */}
        {phase === 'ended' && summary && (
          <div className="absolute inset-0 bg-zinc-950/92 backdrop-blur-sm flex flex-col items-center justify-center p-5 text-center">
            <div className="text-xs font-mono uppercase tracking-widest text-orange-400 mb-1">
              {summary.survived ? 'CHECKERED FLAG!' : 'WRECKED'}
            </div>
            <h2 className="text-3xl font-black text-white mb-1">{summary.score} PTS</h2>
            <div className="text-lg tracking-widest mb-3">{summary.sectorIcons}</div>

            <div className="grid grid-cols-3 gap-2 w-full mb-4 text-xs font-mono">
              <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-2">
                <div className="text-zinc-400">SECTORS</div>
                <div className="text-white font-bold text-sm">
                  {summary.mode === 'daily' ? `${summary.sectorsCleared}/5` : summary.sectorsCleared}
                </div>
              </div>
              <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-2">
                <div className="text-zinc-400">NEAR MISS</div>
                <div className="text-yellow-400 font-bold text-sm">{summary.nearMisses}</div>
              </div>
              <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-2">
                <div className="text-zinc-400">STREAK</div>
                <div className="text-orange-400 font-bold text-sm">
                  🔥 {dailyState?.userStreak ?? 1}d
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 w-full">
              {summary.mode === 'daily' && (
                <button
                  onClick={handleShareScore}
                  disabled={shareStatus === 'sharing' || shareStatus === 'shared'}
                  className="w-full py-2.5 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:bg-emerald-700 text-white font-bold text-sm cursor-pointer transition-colors"
                >
                  {shareStatus === 'shared'
                    ? '✓ Posted to Score Thread!'
                    : shareStatus === 'sharing'
                      ? 'Posting...'
                      : shareStatus === 'error'
                        ? 'Retry Share Score'
                        : 'Share Score to Thread'}
                </button>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => startRun('daily')}
                  className="py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white font-semibold text-xs cursor-pointer"
                >
                  Retry Daily
                </button>
                <button
                  onClick={() => startRun('endless')}
                  className="py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold text-xs cursor-pointer"
                >
                  Endless Mode ∞
                </button>
              </div>

              <button
                onClick={handleSubscribe}
                disabled={subStatus === 'done'}
                className="w-full py-2 rounded-lg border border-zinc-700 hover:border-zinc-500 text-zinc-300 text-xs cursor-pointer mt-1"
              >
                {subStatus === 'done'
                  ? '✓ Subscribed for Daily Runs'
                  : '+ Subscribe for Tomorrow’s Road'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Subtle Controls Hint */}
      <div className="text-[11px] font-mono text-zinc-500 mt-2">
        ← / → or A / D • Hold Left / Right side on mobile
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Game />
  </StrictMode>
);