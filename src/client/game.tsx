import './index.css';

import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { telemetry } from '@devvit/analytics/client/reddit';
import type { DailyStateResponse, HazardType, SectorConfig } from '../shared/types/game';
import { getDailyRule } from '../shared/dailyRule';

const CANVAS_W = 360;
const CANVAS_H = 560;
const ROAD_LEFT = 34;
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
  colorDark: string;
  nearMissed: boolean;
}

interface FloatingText {
  x: number;
  y: number;
  text: string;
  alpha: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface SkidMark {
  x: number;
  y: number;
  alpha: number;
}

interface LeaderboardEntry {
  username: string;
  score: number;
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

const TRAFFIC_PALETTES: Array<{ light: string; dark: string }> = [
  { light: '#38bdf8', dark: '#1d4ed8' }, // Electric blue
  { light: '#4ade80', dark: '#15803d' }, // Neon green
  { light: '#c084fc', dark: '#7e22ce' }, // Violet
  { light: '#fb7185', dark: '#be123c' }, // Coral red
  { light: '#facc15', dark: '#ca8a04' }, // Amber gold
];

class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public unlock() {
    this.ensureContext();
  }

  public playNearMiss() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(580, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.11);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playSectorUp() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.16);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playCrash() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.28);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  private musicTimer: number | null = null;
  private nextNoteAt = 0;
  private stepIndex = 0;
  private musicOn = false;

  public startMusic() {
    if (this.musicOn || this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.musicOn = true;
    this.stepIndex = 0;
    this.nextNoteAt = ctx.currentTime + 0.06;
    this.scheduleMusic();
  }

  public stopMusic() {
    this.musicOn = false;
    if (this.musicTimer !== null) {
      window.clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private scheduleMusic = () => {
    const ctx = this.ctx;
    if (!ctx || !this.musicOn || this.muted) {
      this.musicOn = false;
      return;
    }
    while (this.nextNoteAt < ctx.currentTime + 0.25) {
      this.playBeat(this.stepIndex % 8, this.nextNoteAt);
      this.nextNoteAt += 0.15;
      this.stepIndex += 1;
    }
    this.musicTimer = window.setTimeout(this.scheduleMusic, 60);
  };

  private playBeat(step: number, when: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const tone = (freq: number, dur: number, type: OscillatorType, gainValue: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, when);
      gain.gain.setValueAtTime(gainValue, when);
      gain.gain.exponentialRampToValueAtTime(0.001, when + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(when);
      osc.stop(when + dur);
    };
    if (step % 2 === 0) tone(step % 4 === 0 ? 82 : 110, 0.12, 'square', 0.045);
    if (step === 0 || step === 4) tone(58, 0.16, 'sine', 0.08);
    tone(1600, 0.03, 'square', step % 2 === 0 ? 0.02 : 0.012);
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawNeonRail(ctx: CanvasRenderingContext2D, x: number, color: string, coreColor: string) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  ctx.fillStyle = color;
  ctx.fillRect(x - 3, 0, 6, CANVAS_H);
  ctx.shadowBlur = 0;
  ctx.fillStyle = coreColor;
  ctx.fillRect(x - 1, 0, 2, CANVAS_H);
  ctx.restore();
}

function drawPlayerCar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, tilt: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);

  // Forward glowing headlight beams
  for (const hx of [-w / 2 + 8, w / 2 - 8]) {
    const beam = ctx.createLinearGradient(hx, -h / 2, hx, -h / 2 - 58);
    beam.addColorStop(0, 'rgba(254, 240, 138, 0.55)');
    beam.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(hx - 4, -h / 2 + 2);
    ctx.lineTo(hx + 4, -h / 2 + 2);
    ctx.lineTo(hx + 16, -h / 2 - 58);
    ctx.lineTo(hx - 16, -h / 2 - 58);
    ctx.closePath();
    ctx.fill();
  }

  // Ground drop shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  drawRoundedRect(ctx, -w / 2 + 3, -h / 2 + 5, w, h, 11);
  ctx.fill();

  // Side mirrors
  ctx.fillStyle = '#ea580c';
  drawRoundedRect(ctx, -w / 2 - 3, -8, 4, 8, 2);
  ctx.fill();
  drawRoundedRect(ctx, w / 2 - 1, -8, 4, 8, 2);
  ctx.fill();

  // Metallic fiery orange-red body
  const bodyGrad = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  bodyGrad.addColorStop(0, '#ff7b00');
  bodyGrad.addColorStop(0.45, '#ff4500');
  bodyGrad.addColorStop(1, '#b91c1c');
  ctx.fillStyle = bodyGrad;
  drawRoundedRect(ctx, -w / 2, -h / 2, w, h, 11);
  ctx.fill();

  // Subtle hood racing highlight
  ctx.strokeStyle = 'rgba(255, 237, 213, 0.35)';
  ctx.lineWidth = 1.2;
  drawRoundedRect(ctx, -w / 2 + 1, -h / 2 + 1, w - 2, h - 2, 10);
  ctx.stroke();

  // Front windshield
  ctx.fillStyle = '#0f172a';
  drawRoundedRect(ctx, -w / 2 + 6, -h / 2 + 14, w - 12, 13, 4);
  ctx.fill();
  // Windshield gloss
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(-w / 2 + 8, -h / 2 + 16, w - 16, 3);

  // Roof panel
  ctx.fillStyle = '#ea580c';
  drawRoundedRect(ctx, -w / 2 + 7, -h / 2 + 28, w - 14, 14, 3);
  ctx.fill();

  // Rear window
  ctx.fillStyle = '#0f172a';
  drawRoundedRect(ctx, -w / 2 + 7, h / 2 - 16, w - 14, 8, 3);
  ctx.fill();

  // Glowing headlights
  ctx.fillStyle = '#fef9c3';
  drawRoundedRect(ctx, -w / 2 + 5, -h / 2 + 1, 7, 4, 2);
  ctx.fill();
  drawRoundedRect(ctx, w / 2 - 12, -h / 2 + 1, 7, 4, 2);
  ctx.fill();

  // Glowing red taillights
  ctx.save();
  ctx.shadowColor = '#ef4444';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#fca5a5';
  ctx.fillRect(-w / 2 + 5, h / 2 - 3, 8, 3);
  ctx.fillRect(w / 2 - 13, h / 2 - 3, 8, 3);
  ctx.restore();

  ctx.restore();
}

function drawTrafficCar(ctx: CanvasRenderingContext2D, o: Obstacle) {
  const x = o.x - o.w / 2;
  const y = o.y - o.h / 2;

  // Soft headlight glow downward
  const glow = ctx.createRadialGradient(o.x, y + o.h + 4, 2, o.x, y + o.h + 8, 22);
  glow.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - 6, y + o.h - 4, o.w + 12, 26);

  // Shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  drawRoundedRect(ctx, x + 2, y + 4, o.w, o.h, 10);
  ctx.fill();

  // Glossy gradient body
  const grad = ctx.createLinearGradient(x, y, x + o.w, y + o.h);
  grad.addColorStop(0, o.color);
  grad.addColorStop(1, o.colorDark);
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, x, y, o.w, o.h, 10);
  ctx.fill();

  // Body rim highlight
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, x + 0.5, y + 0.5, o.w - 1, o.h - 1, 10);
  ctx.stroke();

  // Front & rear tinted glass
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  drawRoundedRect(ctx, x + 7, y + 8, o.w - 14, 8, 3);
  ctx.fill();
  drawRoundedRect(ctx, x + 6, y + o.h - 18, o.w - 12, 10, 3);
  ctx.fill();

  ctx.fillStyle = '#f87171';
  ctx.fillRect(x + 5, y + o.h - 4, 8, 3);
  ctx.fillRect(x + o.w - 13, y + o.h - 4, 8, 3);
}

function drawSemiTruck(ctx: CanvasRenderingContext2D, o: Obstacle) {
  const x = o.x - o.w / 2;
  const y = o.y - o.h / 2;
  const cabH = o.h * 0.34;
  const trailerY = y + cabH + 2;
  const trailerH = o.h - cabH - 2;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  drawRoundedRect(ctx, x + 3, y + 5, o.w, o.h, 6);
  ctx.fill();

  const cabGrad = ctx.createLinearGradient(x, y, x + o.w, y + cabH);
  cabGrad.addColorStop(0, '#f59e0b');
  cabGrad.addColorStop(1, '#92400e');
  ctx.fillStyle = cabGrad;
  drawRoundedRect(ctx, x + 3, y, o.w - 6, cabH, 6);
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  drawRoundedRect(ctx, x + 7, y + 3, o.w - 14, 8, 2);
  ctx.fill();

  ctx.fillStyle = '#fef9c3';
  ctx.fillRect(x + 6, y + 1, 7, 3);
  ctx.fillRect(x + o.w - 13, y + 1, 7, 3);

  const trailerGrad = ctx.createLinearGradient(x, trailerY, x + o.w, trailerY);
  trailerGrad.addColorStop(0, '#94a3b8');
  trailerGrad.addColorStop(0.5, '#cbd5e1');
  trailerGrad.addColorStop(1, '#64748b');
  ctx.fillStyle = trailerGrad;
  drawRoundedRect(ctx, x, trailerY, o.w, trailerH, 4);
  ctx.fill();

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.lineWidth = 1;
  for (let rx = x + 7; rx < x + o.w - 4; rx += 7) {
    ctx.beginPath();
    ctx.moveTo(rx, trailerY + 3);
    ctx.lineTo(rx, trailerY + trailerH - 6);
    ctx.stroke();
  }

  ctx.fillStyle = '#f87171';
  ctx.fillRect(x + 5, y + o.h - 4, 8, 3);
  ctx.fillRect(x + o.w - 13, y + o.h - 4, 8, 3);
}

function drawArcadeCone(ctx: CanvasRenderingContext2D, o: Obstacle) {
  const half = o.w / 2;
  ctx.save();
  ctx.translate(o.x, o.y);

  // Shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  drawRoundedRect(ctx, -half + 2, -half + 3, o.w, o.w, 5);
  ctx.fill();

  // Orange square base
  ctx.fillStyle = '#ea580c';
  drawRoundedRect(ctx, -half, -half, o.w, o.w, 5);
  ctx.fill();

  // Reflective white ring
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(0, 0, half * 0.62, 0, Math.PI * 2);
  ctx.fill();

  // Inner bright orange tip
  ctx.fillStyle = '#fb923c';
  ctx.beginPath();
  ctx.arc(0, 0, half * 0.36, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export const Game = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const soundRef = useRef<SoundEngine>(new SoundEngine());

  const [dailyState, setDailyState] = useState<DailyStateResponse | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [userRank, setUserRank] = useState<number | null>(null);
  const sectorsRef = useRef<SectorConfig[]>(FALLBACK_SECTORS);
  const dateKeyRef = useRef(new Date().toISOString().slice(0, 10));

  const [mode, setMode] = useState<'daily' | 'endless'>('daily');
  const [phase, setPhase] = useState<'ready' | 'playing' | 'ended'>('ready');
  const [runKey, setRunKey] = useState(0);
  const [muted, setMuted] = useState(false);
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

  const refreshLeaderboard = useCallback(async () => {
    try {
      const res = await fetch('/api/leaderboard');
      if (res.ok) {
        const data = (await res.json()) as {
          top?: LeaderboardEntry[];
          rank?: number | null;
        };
        if (Array.isArray(data.top)) setLeaderboard(data.top);
        if (typeof data.rank === 'number') setUserRank(data.rank);
      }
    } catch {
      // Non-blocking
    }
  }, []);

  // Signal appReady once & load daily state + leaderboard
  useEffect(() => {
    let active = true;
    void telemetry.appReady().catch(() => {});

    fetch('/api/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DailyStateResponse | null) => {
        if (active && data) {
          setDailyState(data);
          if (data.dateKey) dateKeyRef.current = data.dateKey;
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

    fetch('/api/leaderboard')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { top?: LeaderboardEntry[]; rank?: number | null } | null) => {
        if (!active || !data) return;
        if (Array.isArray(data.top)) setLeaderboard(data.top);
        if (typeof data.rank === 'number') setUserRank(data.rank);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  // Robust keyboard listeners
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

  const finishRun = useCallback(
    async (result: RunSummary) => {
      keysRef.current = { left: false, right: false };
      setSummary(result);
      setPhase('ended');
      setShareStatus('idle');

      const journeyId = telemetry.getActiveJourneyId?.() ?? '';

      try {
        const res = await fetch('/api/complete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(journeyId ? { 'x-devvit-journey-id': journeyId } : {}),
          },
          body: JSON.stringify({
            mode: result.mode,
            score: result.score,
            sectorsCleared: result.sectorsCleared,
            nearMisses: result.nearMisses,
            survived: result.survived,
          }),
        });
        if (res.ok) {
          const updated = (await res.json()) as {
            userStreak?: number;
            bestDailyScore?: number | null;
            bestEndlessScore?: number;
            communityRuns?: number;
            journeyId?: string;
          };
          if (updated.journeyId) {
            telemetry.setJourneyId?.(updated.journeyId);
          }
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
          void refreshLeaderboard();
        }
      } catch {
        // Non-blocking save
      }
    },
    [refreshLeaderboard]
  );

  // Draw glowing start-line grid when waiting for player to launch
  useEffect(() => {
    if (phase !== 'ready') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const playerX = CANVAS_W / 2;
    const playerY = CANVAS_H - 96;

    ctx.fillStyle = '#090a12';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = '#141624';
    ctx.fillRect(ROAD_LEFT, 0, ROAD_W, CANVAS_H);

    drawNeonRail(ctx, ROAD_LEFT, '#f97316', '#ffedd5');
    drawNeonRail(ctx, ROAD_LEFT + ROAD_W, '#f97316', '#ffedd5');

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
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

    // Checkered start line
    const lineY = playerY - 58;
    const sq = 12;
    const cols = Math.floor(ROAD_W / sq);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < cols; col++) {
        ctx.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#0f172a';
        ctx.fillRect(ROAD_LEFT + col * sq, lineY + row * sq, sq, sq);
      }
    }

    drawPlayerCar(ctx, playerX, playerY, 40, 64, 0);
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
    const sound = soundRef.current;
    sound.startMusic();
    const rule = getDailyRule(dateKeyRef.current);

    let cancelled = false;
    const sectors = sectorsRef.current;

    let playerX = CANVAS_W / 2;
    const playerY = CANVAS_H - 96;
    const playerW = 40;
    const playerH = 64;
    let vx = 0;

    let elapsed = 0;
    let score = 0;
    let nearMisses = 0;
    let roadOffset = 0;
    let spawnTimer = 0.8;
    let hudTimer = 0;
    let lastSectorIndex = -1;
    let bannerText = '';
    let bannerCredit = '';
    let bannerAlpha = 0;
    let shakeTimer = 0;

    const obstacles: Obstacle[] = [];
    const floats: FloatingText[] = [];
    const particles: Particle[] = [];
    const skids: SkidMark[] = [];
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
        x += (Math.random() - 0.5) * 10;
      }

      const roll = Math.random();

      if (hazard === 'cones' && roll < 0.55) {
        obstacles.push({
          x,
          y: -30 - yOffset,
          w: 28,
          h: 28,
          speed: 270 * speedMult,
          kind: 'cone',
          color: '#f97316',
          colorDark: '#c2410c',
          nearMissed: false,
        });
        return;
      }

      if (hazard === 'trucks' && roll < 0.6) {
        obstacles.push({
          x,
          y: -95 - yOffset,
          w: 50,
          h: 104,
          speed: 235 * speedMult,
          kind: 'truck',
          color: '#d97706',
          colorDark: '#92400e',
          nearMissed: false,
        });
        return;
      }

      const pal = TRAFFIC_PALETTES[Math.floor(Math.random() * TRAFFIC_PALETTES.length)]!;
      obstacles.push({
        x,
        y: -60 - yOffset,
        w: 42,
        h: 62,
        speed: (255 + Math.random() * 55) * speedMult,
        kind: 'car',
        color: pal.light,
        colorDark: pal.dark,
        nearMissed: false,
      });
    };

    const spawnWave = (hazard: HazardType, speedMult: number, sectorIdx: number) => {
      const formations = sectorIdx === 0 ? [[0], [1], [2]] : [[0], [1], [2], [0, 2], [0, 1], [1, 2]];
      const laneCenter = (lane: number) => ROAD_LEFT + lane * LANE_W + LANE_W / 2;
      const openLane = (lanes: number[]) => [0, 1, 2].find((lane) => !lanes.includes(lane)) ?? 1;
      const gapIsOpen = (lane: number) =>
        !obstacles.some((o) => Math.abs(o.x - laneCenter(lane)) < LANE_W * 0.42 && o.y < 170);
      const usable = formations.filter((lanes) => gapIsOpen(openLane(lanes)));
      const pool = usable.length > 0 ? usable : formations;
      const lanes = pool[Math.floor(Math.random() * pool.length)]!;
      lanes.forEach((lane, i) => {
        spawnSingle(lane, hazard, speedMult, i * 72, false);
      });
    };

    const triggerCrashBurst = (cx: number, cy: number) => {
      soundRef.current.playCrash();
      shakeTimer = 0.28;
      const sparkColors = ['#ff4500', '#facc15', '#fb923c', '#ffffff'];
      for (let i = 0; i < 26; i++) {
        const angle = (Math.PI * 2 * i) / 26 + Math.random() * 0.3;
        const speed = 70 + Math.random() * 210;
        const life = 0.45 + Math.random() * 0.25;
        particles.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life,
          maxLife: life,
          size: 4 + Math.random() * 2,
          color: sparkColors[i % sparkColors.length]!,
        });
      }
    };

    const step = (now: number) => {
      if (cancelled) return;
      const dt = Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
      lastTime = now;

      elapsed += dt;
      if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);
      const totalDailyTime = sectors.length * SECTOR_DURATION;

      if (mode === 'daily' && elapsed >= totalDailyTime) {
        soundRef.current.playSectorUp();
        void telemetry.progress({ progress: 1 }).catch(() => {});
        const icons = sectors.map((s) => HAZARD_ICON[s.hazard]).join('') + '🏁';
        void finishRun({
          mode: 'daily',
          score: Math.round((score + 500) * rule.scoreMult),
          sectorsCleared: sectors.length,
          nearMisses,
          survived: true,
          sectorIcons: icons,
        });
        return;
      }

      const { sector, rawIndex } = getSectorAt(elapsed);
      if (rawIndex !== lastSectorIndex) {
        if (lastSectorIndex !== -1) {
          soundRef.current.playSectorUp();
          const pct = Math.min(0.95, rawIndex / sectors.length);
          void telemetry.progress({ progress: pct }).catch(() => {});
        }
        lastSectorIndex = rawIndex;
        bannerText = `${HAZARD_ICON[sector.hazard]} ${sector.label.toUpperCase()}`;
        bannerCredit = sector.addedBy ? `u/${sector.addedBy}` : '';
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
      const speedMult = Math.max(0.7, baseRamp + hazardBoost + endlessBoost + rule.pace);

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

      const minX = ROAD_LEFT + playerW / 2 + 5;
      const maxX = ROAD_LEFT + ROAD_W - playerW / 2 - 5;
      if (playerX < minX) {
        playerX = minX;
        vx = 0;
      } else if (playerX > maxX) {
        playerX = maxX;
        vx = 0;
      }

      // Drift skid marks + fiery orange/gold drift sparks
      if (Math.abs(vx) > (isIce ? 65 : 135)) {
        skids.push({ x: playerX - 13, y: playerY + 26, alpha: 0.42 });
        skids.push({ x: playerX + 13, y: playerY + 26, alpha: 0.42 });

        if (Math.random() < 0.75) {
          const sparkDir = vx > 0 ? -1 : 1;
          particles.push({
            x: playerX + sparkDir * 12 + (Math.random() - 0.5) * 6,
            y: playerY + 28,
            vx: sparkDir * (35 + Math.random() * 65),
            vy: 140 + Math.random() * 110,
            life: 0.22 + Math.random() * 0.14,
            maxLife: 0.36,
            size: 2.5 + Math.random() * 2,
            color: Math.random() < 0.5 ? '#fde047' : '#fb923c',
          });
        }
      }

      for (let i = skids.length - 1; i >= 0; i--) {
        const s = skids[i]!;
        s.y += 340 * speedMult * dt;
        s.alpha -= 0.45 * dt;
        if (s.alpha <= 0 || s.y > CANVAS_H) skids.splice(i, 1);
      }

      score += dt * 45 * speedMult * rule.scoreMult;
      roadOffset = (roadOffset + 340 * speedMult * dt) % 44;

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnWave(sector.hazard, speedMult, rawIndex);
        const sectorBase =
          rawIndex === 0 ? 1.35 : Math.max(0.62, 1.05 - Math.min(rawIndex, 4) * 0.11);
        const hazardAdj = sector.hazard === 'cones' ? -0.06 : isFast ? -0.04 : 0;
        spawnTimer = Math.max(0.42, (sectorBase + hazardAdj) / Math.sqrt(speedMult));
      }

      for (let i = obstacles.length - 1; i >= 0; i--) {
        const o = obstacles[i]!;
        o.y += o.speed * dt;

        const dx = Math.abs(o.x - playerX);
        const dy = Math.abs(o.y - playerY);
        const hitX = (o.w + playerW) * 0.43;
        const hitY = (o.h + playerH) * 0.43;

        if (dx < hitX && dy < hitY) {
          triggerCrashBurst(playerX, playerY);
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
          score += 150 * rule.scoreMult;
          soundRef.current.playNearMiss();
          void telemetry
            .interaction({ action: 'near_miss', actionDetails: String(nearMisses) })
            .catch(() => {});
          floats.push({ x: playerX, y: playerY - 38, text: 'NEAR MISS +150', alpha: 1 });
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

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]!;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) particles.splice(i, 1);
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
      ctx.save();
      if (shakeTimer > 0) {
        const mag = shakeTimer * 28;
        ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
      }

      ctx.fillStyle = isIce ? '#080e1a' : '#090a12';
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      ctx.fillStyle = isIce ? '#152238' : '#141624';
      ctx.fillRect(ROAD_LEFT, 0, ROAD_W, CANVAS_H);

      // High-contrast speed lines during Speed Trap or high endless speeds
      if (isFast || speedMult > 1.35) {
        ctx.strokeStyle = isFast ? 'rgba(254, 202, 202, 0.3)' : 'rgba(255, 255, 255, 0.18)';
        ctx.lineWidth = 2;
        for (let s = 0; s < 10; s++) {
          const sx = ROAD_LEFT + 10 + ((s * 31) % (ROAD_W - 20));
          const sy = (roadOffset * 4 + s * 61) % CANVAS_H;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx, sy + 38);
          ctx.stroke();
        }
      }

      // Drift skid marks
      for (const s of skids) {
        ctx.fillStyle = `rgba(5, 6, 12, ${Math.max(0, s.alpha)})`;
        ctx.fillRect(s.x - 3, s.y, 6, 12);
      }

      // Glowing neon road borders
      const railColor = isFast ? '#ef4444' : isIce ? '#38bdf8' : '#f97316';
      const railCore = isFast ? '#fecaca' : isIce ? '#e0f2fe' : '#ffedd5';
      drawNeonRail(ctx, ROAD_LEFT, railColor, railCore);
      drawNeonRail(ctx, ROAD_LEFT + ROAD_W, railColor, railCore);

      // Lane dashes
      ctx.strokeStyle = isIce ? 'rgba(125, 211, 252, 0.45)' : 'rgba(255, 255, 255, 0.24)';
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

      // Obstacles
      for (const o of obstacles) {
        if (o.kind === 'cone') {
          drawArcadeCone(ctx, o);
        } else if (o.kind === 'truck') {
          drawSemiTruck(ctx, o);
        } else {
          drawTrafficCar(ctx, o);
        }
      }

      // Glowing drift & crash spark particles
      for (const p of particles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 8;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size * 1.6);
        ctx.restore();
      }

      // Player drift car
      const tilt = (vx / maxSpeed) * (isIce ? 0.3 : 0.16);
      drawPlayerCar(ctx, playerX, playerY, playerW, playerH, tilt);

      // Midnight Fog overlay
      if (sector.hazard === 'fog') {
        const grad = ctx.createRadialGradient(
          playerX,
          playerY - 60,
          52,
          playerX,
          playerY - 60,
          240
        );
        grad.addColorStop(0, 'rgba(9, 10, 18, 0)');
        grad.addColorStop(0.65, 'rgba(9, 10, 18, 0.72)');
        grad.addColorStop(1, 'rgba(9, 10, 18, 0.95)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      }

      // Sector Transition Banner
      if (bannerAlpha > 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, bannerAlpha);
        const boxH = bannerCredit ? 46 : 36;
        ctx.fillStyle = 'rgba(9, 10, 18, 0.86)';
        ctx.fillRect(ROAD_LEFT + 6, 78, ROAD_W - 12, boxH);
        ctx.strokeStyle = railColor;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(ROAD_LEFT + 6, 78, ROAD_W - 12, boxH);
        ctx.font = 'italic 900 13px system-ui, sans-serif';
        ctx.fillStyle = '#ffedd5';
        ctx.textAlign = 'center';
        ctx.fillText(bannerText, CANVAS_W / 2, bannerCredit ? 98 : 101);
        if (bannerCredit) {
          ctx.font = '11px ui-monospace, monospace';
          ctx.fillStyle = '#fdba74';
          ctx.fillText(bannerCredit, CANVAS_W / 2, 114);
        }
        ctx.restore();
      }

      // Floating Near-Miss text
      ctx.font = 'italic 900 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (const f of floats) {
        ctx.fillStyle = `rgba(253, 224, 71, ${Math.max(0, f.alpha)})`;
        ctx.fillText(f.text, f.x, f.y);
      }

      ctx.restore();
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      sound.stopMusic();
    };
  }, [phase, mode, runKey, finishRun]);

  const startRun = (nextMode: 'daily' | 'endless') => {
    soundRef.current.unlock();
    void telemetry.startJourney().catch(() => {});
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

  const toggleMute = () => {
    const next = !muted;
    soundRef.current.muted = next;
    if (next) soundRef.current.stopMusic();
    else if (phase === 'playing') soundRef.current.startMusic();
    setMuted(next);
  };

  const handleShareScore = async () => {
    if (!summary || shareStatus === 'sharing' || shareStatus === 'shared') return;
    setShareStatus('sharing');
    const journeyId = telemetry.getActiveJourneyId?.() ?? '';
    void telemetry
      .interaction({ action: 'share_score', actionDetails: summary.mode })
      .catch(() => {});

    try {
      const res = await fetch('/api/share', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(journeyId ? { 'x-devvit-journey-id': journeyId } : {}),
        },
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
    void telemetry.interaction({ action: 'subscribe_daily' }).catch(() => {});
    try {
      const res = await fetch('/api/subscribe', { method: 'POST' });
      if (res.ok) setSubStatus('done');
    } catch {
      setSubStatus('idle');
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-[#07080f] text-zinc-100 p-2 select-none">
      {/* Sleek Arcade Top HUD */}
      <div className="w-full max-w-[360px] flex items-center justify-between text-xs font-mono mb-1.5 px-2 py-1.5 rounded-lg bg-[#111322]/90 border border-orange-500/20 shadow-[0_0_15px_rgba(249,115,22,0.08)]">
        <div className="flex items-baseline gap-1">
          <span className="text-[10px] text-zinc-400">PTS</span>
          <span className="text-white font-black text-sm tracking-tight">{hud.score}</span>
        </div>
        <div className="text-center truncate px-2">
          <span className="text-orange-400 font-bold tracking-wide">{hud.sectorLabel}</span>
          {hud.addedBy && <span className="text-zinc-400 ml-1 text-[10px]">u/{hud.addedBy}</span>}
        </div>
        <div className="flex items-center gap-2">
          <span className="px-1.5 py-0.5 rounded bg-zinc-800/90 text-orange-300 font-bold text-[10px]">
            {mode === 'daily' ? `S${hud.sectorIndex + 1}/5` : '∞'}
          </span>
          <button
            type="button"
            onClick={toggleMute}
            className="text-zinc-300 hover:text-white cursor-pointer"
            title={muted ? 'Unmute SFX' : 'Mute SFX'}
          >
            {muted ? '🔇' : '🔊'}
          </button>
        </div>
      </div>

      {/* Glowing Daily Progress Bar */}
      <div className="w-full max-w-[360px] h-1.5 bg-zinc-900 rounded-full overflow-hidden mb-2 border border-zinc-800">
        <div
          className="h-full bg-gradient-to-r from-orange-600 via-orange-400 to-yellow-300 shadow-[0_0_10px_rgba(249,115,22,0.8)] transition-all duration-100"
          style={{ width: `${hud.progressPct}%` }}
        />
      </div>

      {/* Canvas Container */}
      <div className="relative w-full max-w-[360px] rounded-xl overflow-hidden border border-orange-500/35 shadow-[0_0_30px_rgba(249,115,22,0.16)]">
        <canvas
          ref={canvasRef}
          tabIndex={0}
          width={CANVAS_W}
          height={CANVAS_H}
          className="block w-full h-auto touch-none outline-none"
          onPointerDown={(e) => {
            soundRef.current.unlock();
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

        {/* Arcade Start-Line Launch Overlay */}
        {phase === 'ready' && (
          <div
            onClick={() => {
              soundRef.current.unlock();
              window.focus();
              canvasRef.current?.focus({ preventScroll: true });
              startRun('daily');
            }}
            className="absolute inset-0 flex flex-col items-center justify-center pb-24 cursor-pointer"
          >
            <div className="text-4xl font-black italic tracking-tight text-white drop-shadow-[0_0_14px_rgba(249,115,22,0.95)] mb-4">
              DAILY <span className="text-orange-400">DR1FT</span>
            </div>
            <div className="px-5 py-2.5 rounded-xl bg-[#090a12]/90 border border-orange-500/75 shadow-[0_0_24px_rgba(249,115,22,0.35)] text-center">
              <div className="text-sm font-black tracking-wider text-white">
                CLICK ANYWHERE TO LAUNCH
              </div>
              <div className="text-[11px] font-mono text-orange-200/80 mt-0.5">
                ← / → or A / D • Hold Left / Right on mobile
              </div>
            </div>
          </div>
        )}

        {/* Glassmorphic Arcade End Screen */}
        {phase === 'ended' && summary && (
          <div className="absolute inset-0 bg-[#07080f]/92 backdrop-blur-md flex flex-col items-center justify-center p-4 text-center">
            <div className="text-xs font-mono font-bold uppercase tracking-widest text-orange-400 mb-0.5">
              {summary.survived ? '🏁 CHECKERED FLAG!' : '💥 WRECKED'}
            </div>
            <h2 className="text-4xl font-black italic text-white drop-shadow-[0_0_12px_rgba(249,115,22,0.5)] mb-0.5">
              {summary.score} <span className="text-lg text-orange-400 not-italic">PTS</span>
            </h2>
            <div className="text-base tracking-widest mb-3">{summary.sectorIcons}</div>

            <div className="grid grid-cols-3 gap-2 w-full mb-3 text-xs font-mono">
              <div className="bg-[#121424]/90 border border-zinc-800 rounded-lg p-1.5">
                <div className="text-zinc-400 text-[10px]">SECTORS</div>
                <div className="text-white font-bold text-sm">
                  {summary.mode === 'daily' ? `${summary.sectorsCleared}/5` : summary.sectorsCleared}
                </div>
              </div>
              <div className="bg-[#121424]/90 border border-zinc-800 rounded-lg p-1.5">
                <div className="text-zinc-400 text-[10px]">NEAR MISS</div>
                <div className="text-yellow-400 font-bold text-sm">{summary.nearMisses}</div>
              </div>
              <div className="bg-[#121424]/90 border border-zinc-800 rounded-lg p-1.5">
                <div className="text-zinc-400 text-[10px]">STREAK</div>
                <div className="text-orange-400 font-bold text-sm">
                  🔥 {dailyState?.userStreak ?? 1}d
                </div>
              </div>
            </div>

            {/* Live Daily Top-5 Leaderboard */}
            {leaderboard.length > 0 && (
              <div className="w-full bg-[#121424]/90 border border-orange-500/20 rounded-lg p-2.5 mb-3 text-left font-mono text-[11px]">
                <div className="flex items-center justify-between text-zinc-400 mb-1.5">
                  <span className="font-bold text-zinc-300">TODAY'S TOP DRIVERS</span>
                  {userRank && <span className="text-orange-400 font-bold">YOU #{userRank}</span>}
                </div>
                {leaderboard.slice(0, 5).map((entry, idx) => (
                  <div
                    key={`${entry.username}-${idx}`}
                    className="flex items-center justify-between py-0.5 text-zinc-200"
                  >
                    <span className="truncate">
                      <span className="mr-1.5">
                        {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`}
                      </span>
                      u/{entry.username}
                    </span>
                    <span className="font-bold text-white ml-2">{entry.score}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-2 w-full">
              {summary.mode === 'daily' && (
                <button
                  onClick={handleShareScore}
                  disabled={shareStatus === 'sharing' || shareStatus === 'shared'}
                  className="w-full py-2.5 rounded-lg bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-500 hover:to-amber-400 disabled:from-emerald-700 disabled:to-emerald-600 text-white font-black tracking-wide text-sm cursor-pointer shadow-[0_0_16px_rgba(249,115,22,0.35)] transition-all"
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
                  className="py-2 rounded-lg bg-zinc-800/90 hover:bg-zinc-700 text-white font-semibold text-xs cursor-pointer border border-zinc-700"
                >
                  Retry Daily
                </button>
                <button
                  onClick={() => startRun('endless')}
                  className="py-2 rounded-lg bg-zinc-800/90 hover:bg-zinc-700 text-orange-300 font-semibold text-xs cursor-pointer border border-zinc-700"
                >
                  Endless Mode ∞
                </button>
              </div>

              <button
                onClick={handleSubscribe}
                disabled={subStatus === 'done'}
                className="w-full py-2 rounded-lg border border-zinc-700 hover:border-orange-500/50 text-zinc-300 text-xs cursor-pointer"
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