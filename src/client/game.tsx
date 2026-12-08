import './index.css';

import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { telemetry } from '@devvit/analytics/client/reddit';
import type {
  DailyStateResponse,
  GhostRun,
  HazardType,
  SectorConfig,
} from '../shared/types/game';
import { GHOST_HZ, GHOST_MAX_SAMPLES } from '../shared/ghost';
import { getMedalLadder, getMedalProgress, medalHint } from '../shared/medals';
import type { MedalProgress } from '../shared/medals';
import { MedalBadge } from './components/MedalBadge';
import { getDailyRule } from '../shared/dailyRule';
import type { DailyRule } from '../shared/dailyRule';
import { HAZARD_ICON } from '../shared/hazards';
import { createRng } from '../shared/rng';
import type { Rng } from '../shared/rng';
import { dailySeedString } from '../shared/sectors';
import {
  DAILY_DURATION,
  FINISH_BONUS,
  BASE_POINTS_PER_SECOND,
  MAX_COMBO,
  sectorSpeedMult,
  NEAR_MISS_BASE,
  SECTOR_DURATION,
} from '../shared/scoring';
import type {
  LeaderboardResponse,
  LeaderboardRow,
} from '../shared/types/profile';
import { LeaderRow } from './components/LeaderRow';
import { ArchiveModal } from './components/ArchiveModal';
import { GuideModal } from './components/GuideModal';
import { ScoresModal } from './components/ScoresModal';
import { UtilityBar } from './components/UtilityBar';
import { IconButton } from './components/IconButton';
import {
  PauseIcon,
  VolumeFullIcon,
  VolumeLowIcon,
  VolumeMutedIcon,
} from './components/Icons';

const CANVAS_W = 360;
const CANVAS_H = 560;
const ROAD_LEFT = 34;
const ROAD_W = CANVAS_W - ROAD_LEFT * 2;
const LANE_COUNT = 4; // 4 tighter lanes (~73px each) to eliminate lane-camping dead space
const LANE_W = ROAD_W / LANE_COUNT;
const FIXED_STEP = 1 / 60; // fixed simulation step keeps the daily road identical on every device
/** Vertical space (px) reserved for the HUD, progress bar and page padding. */
const CHROME_H = 96;
const MAX_SCALE = 1.25;
const FOG_FADE = 0.45; // seconds to fade Midnight Fog in and out
const WARN_LEAD = 1.5; // seconds of notice before the next sector starts
const COUNT_STEP = 0.7; // seconds per number of the 3-2-1 resume countdown
const COUNT_TOTAL = 3 * COUNT_STEP;

/** Shortens text with an ellipsis so it fits a pixel width. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  if (ctx.measureText(text).width <= maxW) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

type ObstacleKind =
  'car' | 'truck' | 'cone' | 'police' | 'barrier' | 'bike' | 'van';

interface Obstacle {
  x: number;
  y: number;
  w: number;
  h: number;
  lane: number;
  speed: number;
  kind: ObstacleKind;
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
  /** Trail width in px. */
  w: number;
  /** 0 for plain drifting, up to 1 during DRIFT x2-x5 combos. */
  heat: number;
}

interface RunSummary {
  mode: 'daily' | 'endless';
  score: number;
  sectorsCleared: number;
  nearMisses: number;
  survived: boolean;
  sectorIcons: string;
  elapsedSec: number;
  /** 10 Hz x-position line of a real Daily run, sent so it can become today's #1 ghost. */
  ghost?: number[];
  /** Medal earned and what the next one needs. Daily runs only. */
  medal?: MedalProgress;
}

const FALLBACK_SECTORS: SectorConfig[] = [
  { index: 0, hazard: 'normal', label: 'Open Highway' },
  { index: 1, hazard: 'cones', label: 'Roadwork Chicane' },
  { index: 2, hazard: 'trucks', label: 'Big Rig Convoy' },
  { index: 3, hazard: 'fog', label: 'Midnight Fog' },
  { index: 4, hazard: 'fast', label: 'Speed Trap' },
];

const TRAFFIC_PALETTES: Array<{ light: string; dark: string }> = [
  { light: '#38bdf8', dark: '#1d4ed8' }, // Electric blue
  { light: '#4ade80', dark: '#15803d' }, // Neon green
  { light: '#c084fc', dark: '#7e22ce' }, // Violet
  { light: '#fb7185', dark: '#be123c' }, // Coral red
  { light: '#facc15', dark: '#ca8a04' }, // Amber gold
];

// 32-step (2-bar) synthwave bass & softer lead groove in A minor
const BASS_NOTES = [
  110, 110, 110, 110, 87.31, 87.31, 87.31, 87.31, 98, 98, 98, 98, 130.81,
  130.81, 123.47, 110, 110, 110, 110, 110, 87.31, 87.31, 87.31, 87.31, 73.42,
  73.42, 82.41, 82.41, 98, 98, 110, 110,
];
const LEAD_NOTES = [
  440, 0, 523.25, 0, 659.25, 0, 523.25, 0, 392, 0, 493.88, 0, 587.33, 0, 523.25,
  0, 440, 0, 0, 523.25, 659.25, 0, 783.99, 0, 659.25, 0, 587.33, 0, 523.25,
  493.88, 440, 0,
];

type VolumeLevel = 'full' | 'low' | 'muted';

/** Master gain per volume level. The compressor after it keeps peaks from clipping. */
const VOLUME_GAIN: Record<VolumeLevel, number> = {
  full: 2.6,
  low: 1.1,
  muted: 0,
};

function volumeIcon(level: VolumeLevel, size = 17) {
  if (level === 'muted') return <VolumeMutedIcon size={size} />;
  if (level === 'low') return <VolumeLowIcon size={size} />;
  return <VolumeFullIcon size={size} />;
}
const VOLUME_LABEL: Record<VolumeLevel, string> = {
  full: 'Full',
  low: 'Low',
  muted: 'Muted',
};

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicTimer: number | null = null;
  private musicStep = 0;
  private musicPlaying = false;
  private level: VolumeLevel = 'full';

  public get muted(): boolean {
    return this.level === 'muted';
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        // Every sound goes: voice gain -> master gain -> compressor -> speakers.
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-18, ctx.currentTime);
        compressor.knee.setValueAtTime(20, ctx.currentTime);
        compressor.ratio.setValueAtTime(8, ctx.currentTime);
        compressor.attack.setValueAtTime(0.003, ctx.currentTime);
        compressor.release.setValueAtTime(0.2, ctx.currentTime);
        const master = ctx.createGain();
        master.gain.setValueAtTime(VOLUME_GAIN[this.level], ctx.currentTime);
        master.connect(compressor);
        compressor.connect(ctx.destination);
        this.ctx = ctx;
        this.masterGain = master;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  /** Where voices connect. Falls back to the speakers if the master bus is missing. */
  private out(ctx: AudioContext): AudioNode {
    return this.masterGain ?? ctx.destination;
  }

  public unlock() {
    this.ensureContext();
  }

  /** Freezes the music and every scheduled sound while the game is paused. */
  public pause() {
    this.pauseMusicTimer();
    if (this.ctx) void this.ctx.suspend();
  }

  /** Undoes pause(): wakes the audio clock and restarts the music loop. */
  public resume() {
    if (this.muted) return;
    if (this.ctx) void this.ctx.resume();
    if (this.musicPlaying) this.resumeMusicTimer();
  }

  public setVolume(next: VolumeLevel) {
    this.level = next;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        VOLUME_GAIN[next],
        this.ctx.currentTime,
        0.015
      );
    }
    if (next === 'muted') {
      this.pauseMusicTimer();
    } else if (this.musicPlaying) {
      this.resumeMusicTimer();
    }
  }

  public startMusic() {
    this.musicPlaying = true;
    this.musicStep = 0;
    if (!this.muted) {
      this.resumeMusicTimer();
    }
  }

  public stopMusic() {
    this.musicPlaying = false;
    this.pauseMusicTimer();
  }

  private pauseMusicTimer() {
    if (this.musicTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private resumeMusicTimer() {
    if (this.musicTimer !== null || typeof window === 'undefined') return;
    const stepMs = 115; // ~130 BPM 16th-note driving pulse
    this.musicTimer = window.setInterval(() => {
      this.playMusicStep();
    }, stepMs);
  }

  private playMusicStep() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const idx = this.musicStep % 32;
    this.musicStep += 1;

    const bassFreq = BASS_NOTES[idx] ?? 110;
    const bassOsc = ctx.createOscillator();
    const bassFilter = ctx.createBiquadFilter();
    const bassGain = ctx.createGain();
    bassOsc.type = 'sawtooth';
    bassOsc.frequency.setValueAtTime(bassFreq, now);
    bassFilter.type = 'lowpass';
    bassFilter.frequency.setValueAtTime(480, now);
    bassGain.gain.setValueAtTime(0.05, now);
    bassGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    bassOsc.connect(bassFilter);
    bassFilter.connect(bassGain);
    bassGain.connect(this.out(ctx));
    bassOsc.start(now);
    bassOsc.stop(now + 0.11);

    if (idx % 4 === 0) {
      const kickOsc = ctx.createOscillator();
      const kickGain = ctx.createGain();
      kickOsc.type = 'sine';
      kickOsc.frequency.setValueAtTime(125, now);
      kickOsc.frequency.exponentialRampToValueAtTime(42, now + 0.08);
      kickGain.gain.setValueAtTime(0.085, now);
      kickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      kickOsc.connect(kickGain);
      kickGain.connect(this.out(ctx));
      kickOsc.start(now);
      kickOsc.stop(now + 0.095);
    }

    const leadFreq = LEAD_NOTES[idx] ?? 0;
    if (leadFreq > 0) {
      const leadOsc = ctx.createOscillator();
      const leadGain = ctx.createGain();
      leadOsc.type = 'triangle';
      leadOsc.frequency.setValueAtTime(leadFreq, now);
      leadGain.gain.setValueAtTime(0.018, now);
      leadGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      leadOsc.connect(leadGain);
      leadGain.connect(this.out(ctx));
      leadOsc.start(now);
      leadOsc.stop(now + 0.115);
    }
  }

  public playNearMiss(combo = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const mult = Math.min(1.6, 1 + (combo - 1) * 0.14);
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520 * mult, now);
    osc.frequency.exponentialRampToValueAtTime(880 * mult, now + 0.11);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(this.out(ctx));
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
    gain.connect(this.out(ctx));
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
    gain.connect(this.out(ctx));
    osc.start(now);
    osc.stop(now + 0.3);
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

function drawNeonRail(
  ctx: CanvasRenderingContext2D,
  x: number,
  color: string,
  coreColor: string
) {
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

function drawPlayerCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  tilt: number,
  rim = 0
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);

  for (const hx of [-w / 2 + 7, w / 2 - 7]) {
    const beam = ctx.createLinearGradient(hx, -h / 2, hx, -h / 2 - 58);
    beam.addColorStop(0, 'rgba(254, 240, 138, 0.55)');
    beam.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(hx - 4, -h / 2 + 2);
    ctx.lineTo(hx + 4, -h / 2 + 2);
    ctx.lineTo(hx + 15, -h / 2 - 58);
    ctx.lineTo(hx - 15, -h / 2 - 58);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  drawRoundedRect(ctx, -w / 2 + 3, -h / 2 + 5, w, h, 10);
  ctx.fill();

  ctx.fillStyle = '#ea580c';
  drawRoundedRect(ctx, -w / 2 - 3, -8, 4, 8, 2);
  ctx.fill();
  drawRoundedRect(ctx, w / 2 - 1, -8, 4, 8, 2);
  ctx.fill();

  const bodyGrad = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  bodyGrad.addColorStop(0, '#ff7b00');
  bodyGrad.addColorStop(0.45, '#ff4500');
  bodyGrad.addColorStop(1, '#b91c1c');
  ctx.fillStyle = bodyGrad;
  drawRoundedRect(ctx, -w / 2, -h / 2, w, h, 10);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 237, 213, 0.35)';
  ctx.lineWidth = 1.2;
  drawRoundedRect(ctx, -w / 2 + 1, -h / 2 + 1, w - 2, h - 2, 9);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  drawRoundedRect(ctx, -w / 2 + 5, -h / 2 + 13, w - 10, 12, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(-w / 2 + 7, -h / 2 + 15, w - 14, 3);

  ctx.fillStyle = '#ea580c';
  drawRoundedRect(ctx, -w / 2 + 6, -h / 2 + 26, w - 12, 13, 3);
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  drawRoundedRect(ctx, -w / 2 + 6, h / 2 - 15, w - 12, 8, 3);
  ctx.fill();

  ctx.fillStyle = '#fef9c3';
  drawRoundedRect(ctx, -w / 2 + 4, -h / 2 + 1, 7, 4, 2);
  ctx.fill();
  drawRoundedRect(ctx, w / 2 - 11, -h / 2 + 1, 7, 4, 2);
  ctx.fill();

  ctx.save();
  ctx.shadowColor = '#ef4444';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#fca5a5';
  ctx.fillRect(-w / 2 + 4, h / 2 - 3, 7, 3);
  ctx.fillRect(w / 2 - 11, h / 2 - 3, 7, 3);
  ctx.restore();

  if (rim > 0) {
    ctx.strokeStyle = `rgba(253, 224, 71, ${Math.min(1, rim)})`;
    ctx.lineWidth = 3;
    drawRoundedRect(ctx, -w / 2 - 1.5, -h / 2 - 1.5, w + 3, h + 3, 11);
    ctx.stroke();
  }

  ctx.restore();
}

/** Translucent cyan hologram of today's #1 driver, with a crown label below the car. */
function drawGhostCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  tilt: number,
  alpha: number,
  name: string
) {
  ctx.save();
  ctx.globalAlpha = 0.6 * alpha;
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.fillStyle = 'rgba(34, 211, 238, 0.28)';
  drawRoundedRect(ctx, -w / 2, -h / 2, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = 'rgba(207, 250, 254, 0.45)';
  drawRoundedRect(ctx, -w / 2 + 5, -h / 2 + 13, w - 10, 12, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(207, 250, 254, 0.18)';
  for (let ly = -h / 2 + 4; ly < h / 2 - 2; ly += 6) {
    ctx.fillRect(-w / 2 + 3, ly, w - 6, 1);
  }
  ctx.restore();

  // Label sits below the car so it never covers the DRIFT floating text above the player.
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = '800 10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = fitText(ctx, `👑 ${name}`, 120);
  const labelW = ctx.measureText(text).width + 12;
  const labelX = Math.max(
    ROAD_LEFT + labelW / 2 + 2,
    Math.min(ROAD_LEFT + ROAD_W - labelW / 2 - 2, x)
  );
  const labelY = y + h / 2 + 12;
  ctx.fillStyle = 'rgba(13, 15, 20, 0.85)';
  ctx.fillRect(labelX - labelW / 2, labelY - 8, labelW, 16);
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.7)';
  ctx.lineWidth = 1;
  ctx.strokeRect(labelX - labelW / 2 + 0.5, labelY - 7.5, labelW - 1, 15);
  ctx.fillStyle = '#a5f3fc';
  ctx.fillText(text, labelX, labelY + 0.5);
  ctx.restore();
}

function drawTrafficCar(ctx: CanvasRenderingContext2D, o: Obstacle) {
  const x = o.x - o.w / 2;
  const y = o.y - o.h / 2;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  drawRoundedRect(ctx, x + 2, y + 4, o.w, o.h, 9);
  ctx.fill();

  const grad = ctx.createLinearGradient(x, y, x + o.w, y + o.h);
  grad.addColorStop(0, o.color);
  grad.addColorStop(1, o.colorDark);
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, x, y, o.w, o.h, 9);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, x + 0.5, y + 0.5, o.w - 1, o.h - 1, 9);
  ctx.stroke();

  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  drawRoundedRect(ctx, x + 5, y + 11, o.w - 10, 11, 3);
  ctx.fill();
  drawRoundedRect(ctx, x + 6, y + o.h - 17, o.w - 12, 8, 3);
  ctx.fill();

  ctx.fillStyle = '#fef08a';
  ctx.fillRect(x + 4, y + 1, 6, 3);
  ctx.fillRect(x + o.w - 10, y + 1, 6, 3);

  ctx.save();
  ctx.shadowColor = '#ef4444';
  ctx.shadowBlur = 6;
  ctx.fillStyle = '#f87171';
  ctx.fillRect(x + 4, y + o.h - 4, 7, 3);
  ctx.fillRect(x + o.w - 11, y + o.h - 4, 7, 3);
  ctx.restore();
}

function drawPoliceInterceptor(
  ctx: CanvasRenderingContext2D,
  o: Obstacle,
  elapsed: number
) {
  const x = o.x - o.w / 2;
  const y = o.y - o.h / 2;
  const flash = Math.floor(elapsed * 10) % 2 === 0;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  drawRoundedRect(ctx, x + 2, y + 4, o.w, o.h, 9);
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  drawRoundedRect(ctx, x, y, o.w, o.h, 9);
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(x + 1, y + 18, o.w - 2, 22);

  ctx.fillStyle = '#1e293b';
  drawRoundedRect(ctx, x + 5, y + 10, o.w - 10, 10, 3);
  ctx.fill();
  drawRoundedRect(ctx, x + 6, y + o.h - 15, o.w - 12, 7, 2);
  ctx.fill();

  ctx.save();
  ctx.shadowBlur = 14;
  ctx.shadowColor = flash ? '#ef4444' : '#3b82f6';
  ctx.fillStyle = flash ? '#ef4444' : '#60a5fa';
  ctx.fillRect(x + 6, y + 25, (o.w - 12) / 2, 5);

  ctx.shadowColor = flash ? '#3b82f6' : '#ef4444';
  ctx.fillStyle = flash ? '#60a5fa' : '#ef4444';
  ctx.fillRect(o.x, y + 25, (o.w - 12) / 2, 5);
  ctx.restore();

  ctx.fillStyle = '#fef08a';
  ctx.fillRect(x + 4, y + 1, 6, 3);
  ctx.fillRect(x + o.w - 10, y + 1, 6, 3);
  ctx.fillStyle = '#f87171';
  ctx.fillRect(x + 4, y + o.h - 4, 7, 3);
  ctx.fillRect(x + o.w - 11, y + o.h - 4, 7, 3);
}

function drawDeliveryVan(ctx: CanvasRenderingContext2D, o: Obstacle) {
  const x = o.x - o.w / 2;
  const y = o.y - o.h / 2;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
  drawRoundedRect(ctx, x + 2, y + 4, o.w, o.h, 6);
  ctx.fill();

  const grad = ctx.createLinearGradient(x, y, x + o.w, y);
  grad.addColorStop(0, '#cbd5e1');
  grad.addColorStop(0.5, '#f1f5f9');
  grad.addColorStop(1, '#94a3b8');
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, x, y, o.w, o.h, 6);
  ctx.fill();

  ctx.fillStyle = o.color;
  ctx.fillRect(x + 2, y + 16, o.w - 4, 4);

  ctx.fillStyle = '#0f172a';
  drawRoundedRect(ctx, x + 5, y + 6, o.w - 10, 9, 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.3)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(o.x - 7, o.y + 4, 14, 14);

  ctx.fillStyle = '#fef08a';
  ctx.fillRect(x + 4, y + 1, 6, 3);
  ctx.fillRect(x + o.w - 10, y + 1, 6, 3);
  ctx.fillStyle = '#f87171';
  ctx.fillRect(x + 4, y + o.h - 4, 7, 3);
  ctx.fillRect(x + o.w - 11, y + o.h - 4, 7, 3);
}

/** Redesigned Neon Cyber-Superbike with wide handlebars, aerodynamic cowling & exhaust glow. */
function drawStreetBike(ctx: CanvasRenderingContext2D, o: Obstacle) {
  const x = o.x - o.w / 2;
  const y = o.y - o.h / 2;

  // Ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  drawRoundedRect(ctx, x + 4, y + 4, o.w - 4, o.h, 7);
  ctx.fill();

  // Wide front & rear racing slicks
  ctx.fillStyle = '#090a12';
  drawRoundedRect(ctx, o.x - 4.5, y, 9, 12, 4);
  ctx.fill();
  drawRoundedRect(ctx, o.x - 5.5, y + o.h - 12, 11, 12, 4);
  ctx.fill();

  // Wide handlebars with glowing bar-end grips
  ctx.fillStyle = '#334155';
  drawRoundedRect(ctx, x, y + 12, o.w, 3.5, 1.5);
  ctx.fill();
  ctx.fillStyle = o.color;
  ctx.fillRect(x, y + 12, 3.5, 3.5);
  ctx.fillRect(x + o.w - 3.5, y + 12, 3.5, 3.5);

  // Aerodynamic sports fairing body
  const bodyGrad = ctx.createLinearGradient(
    o.x - 8,
    y + 6,
    o.x + 8,
    y + o.h - 6
  );
  bodyGrad.addColorStop(0, o.color);
  bodyGrad.addColorStop(1, o.colorDark);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(o.x, y + 5);
  ctx.lineTo(o.x + 8.5, y + 15);
  ctx.lineTo(o.x + 7, y + o.h - 11);
  ctx.lineTo(o.x + 4, y + o.h - 5);
  ctx.lineTo(o.x - 4, y + o.h - 5);
  ctx.lineTo(o.x - 7, y + o.h - 11);
  ctx.lineTo(o.x - 8.5, y + 15);
  ctx.closePath();
  ctx.fill();

  // Tinted front windscreen
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.moveTo(o.x, y + 7);
  ctx.lineTo(o.x + 5, y + 14);
  ctx.lineTo(o.x - 5, y + 14);
  ctx.closePath();
  ctx.fill();

  // Dark racing seat + dual chrome exhaust tips
  ctx.fillStyle = '#0f172a';
  drawRoundedRect(ctx, o.x - 4, y + 23, 8, 12, 3);
  ctx.fill();

  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(o.x - 6.5, y + o.h - 11, 2.5, 7);
  ctx.fillRect(o.x + 4, y + o.h - 11, 2.5, 7);

  // Bright headlight + glowing red LED tail strip
  ctx.fillStyle = '#fef9c3';
  ctx.fillRect(o.x - 3, y + 2, 6, 3);

  ctx.save();
  ctx.shadowColor = '#ef4444';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#fca5a5';
  ctx.fillRect(o.x - 4, y + o.h - 5, 8, 2.5);
  ctx.restore();
}

function drawRoadBarrier(
  ctx: CanvasRenderingContext2D,
  o: Obstacle,
  elapsed: number
) {
  const x = o.x - o.w / 2;
  const y = o.y - o.h / 2;
  const blink = Math.floor(elapsed * 6) % 2 === 0;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  drawRoundedRect(ctx, x + 2, y + 4, o.w, o.h, 4);
  ctx.fill();

  ctx.fillStyle = '#facc15';
  drawRoundedRect(ctx, x, y, o.w, o.h, 4);
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  for (let sx = x + 4; sx < x + o.w - 6; sx += 11) {
    ctx.beginPath();
    ctx.moveTo(sx, y + o.h);
    ctx.lineTo(sx + 5, y + o.h);
    ctx.lineTo(sx + 9, y);
    ctx.lineTo(sx + 4, y);
    ctx.closePath();
    ctx.fill();
  }

  ctx.save();
  ctx.shadowColor = '#f97316';
  ctx.shadowBlur = blink ? 10 : 2;
  ctx.fillStyle = blink ? '#ffedd5' : '#ea580c';
  ctx.beginPath();
  ctx.arc(x + 5, y + o.h / 2, 3, 0, Math.PI * 2);
  ctx.arc(x + o.w - 5, y + o.h / 2, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSemiTruck(ctx: CanvasRenderingContext2D, o: Obstacle) {
  const x = o.x - o.w / 2;
  const y = o.y - o.h / 2;
  const cabH = o.h * 0.32;
  const trailerY = y + cabH + 2;
  const trailerH = o.h - cabH - 2;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  drawRoundedRect(ctx, x + 3, y + 5, o.w, o.h, 6);
  ctx.fill();

  const cabGrad = ctx.createLinearGradient(x, y, x + o.w, y + cabH);
  cabGrad.addColorStop(0, '#d97706');
  cabGrad.addColorStop(1, '#92400e');
  ctx.fillStyle = cabGrad;
  drawRoundedRect(ctx, x + 3, y, o.w - 6, cabH, 6);
  ctx.fill();

  ctx.fillStyle = '#fef08a';
  ctx.fillRect(x + 6, y + 1, 6, 3);
  ctx.fillRect(x + o.w - 12, y + 1, 6, 3);

  ctx.fillStyle = '#0f172a';
  drawRoundedRect(ctx, x + 6, y + 7, o.w - 12, 9, 2);
  ctx.fill();

  ctx.fillStyle = '#fde047';
  for (const mx of [-7, 0, 7]) {
    ctx.fillRect(o.x + mx - 1.5, y + cabH - 7, 3, 2.5);
  }

  const trailerGrad = ctx.createLinearGradient(x, trailerY, x + o.w, trailerY);
  trailerGrad.addColorStop(0, '#94a3b8');
  trailerGrad.addColorStop(0.5, '#cbd5e1');
  trailerGrad.addColorStop(1, '#64748b');
  ctx.fillStyle = trailerGrad;
  drawRoundedRect(ctx, x, trailerY, o.w, trailerH, 4);
  ctx.fill();

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.lineWidth = 1;
  for (let rx = x + 6; rx < x + o.w - 4; rx += 6) {
    ctx.beginPath();
    ctx.moveTo(rx, trailerY + 3);
    ctx.lineTo(rx, trailerY + trailerH - 4);
    ctx.stroke();
  }

  ctx.save();
  ctx.shadowColor = '#ef4444';
  ctx.shadowBlur = 7;
  ctx.fillStyle = '#f87171';
  ctx.fillRect(x + 4, y + o.h - 4, 8, 3);
  ctx.fillRect(x + o.w - 12, y + o.h - 4, 8, 3);
  ctx.restore();
}

function drawArcadeCone(ctx: CanvasRenderingContext2D, o: Obstacle) {
  const half = o.w / 2;
  ctx.save();
  ctx.translate(o.x, o.y);

  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  drawRoundedRect(ctx, -half + 2, -half + 3, o.w, o.w, 5);
  ctx.fill();

  ctx.fillStyle = '#ea580c';
  drawRoundedRect(ctx, -half, -half, o.w, o.w, 5);
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(0, 0, half * 0.62, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fb923c';
  ctx.beginPath();
  ctx.arc(0, 0, half * 0.36, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

type RollUpProps = { value: number; durationMs?: number };

/** Counts from 0 up to `value` with an ease-out curve when it first appears. */
const RollUp = ({ value, durationMs = 450 }: RollUpProps) => {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(value * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs]);
  return <>{shown}</>;
};

/** Full username, with a clean ellipsis only when it is longer than 20 characters. */
function attributionName(name: string): string {
  return name.length > 20 ? `${name.slice(0, 19)}…` : name;
}

function pickPalette(rng: Rng) {
  return TRAFFIC_PALETTES[rng.int(TRAFFIC_PALETTES.length)]!;
}

function todayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export const Game = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const soundRef = useRef<SoundEngine>(new SoundEngine());

  const [dailyState, setDailyState] = useState<DailyStateResponse | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [userRank, setUserRank] = useState<number | null>(null);
  const [myRow, setMyRow] = useState<LeaderboardRow | null>(null);
  const [modal, setModal] = useState<'scores' | 'archive' | 'guide' | null>(
    null
  );
  const sectorsRef = useRef<SectorConfig[]>(FALLBACK_SECTORS);
  const ruleRef = useRef<DailyRule>(getDailyRule(todayUtcKey()));
  const seedRef = useRef<string>(
    dailySeedString(todayUtcKey(), FALLBACK_SECTORS)
  );
  const startingRef = useRef(false);
  const ghostRef = useRef<GhostRun | null>(null);
  const bestRef = useRef<number | null>(null);
  const [newBest, setNewBest] = useState(false);
  const practiceRef = useRef(false);
  const meRef = useRef('');
  const noticeTimerRef = useRef<number | null>(null);

  const [roadReady, setRoadReady] = useState(false);
  const [isPractice, setIsPractice] = useState(false);
  const [roadNotice, setRoadNotice] = useState<string | null>(null);
  const [scale, setScale] = useState(1);

  const [mode, setMode] = useState<'daily' | 'endless'>('daily');
  const [phase, setPhase] = useState<'ready' | 'playing' | 'ended'>('ready');
  const [runKey, setRunKey] = useState(0);
  const [volume, setVolume] = useState<VolumeLevel>('full');
  const [steer, setSteer] = useState<'left' | 'right' | null>(null);
  // Pause: refs drive the loop, React state only drives the overlay.
  const pauseRef = useRef<'running' | 'paused' | 'counting'>('running');
  const countdownRef = useRef(0);
  const [pauseUi, setPauseUi] = useState<'none' | 'paused' | 'counting'>(
    'none'
  );
  const [countNum, setCountNum] = useState(3);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [hud, setHud] = useState({
    score: 0,
    sectorIndex: 0,
    sectorLabel: 'Open Highway',
    addedBy: undefined as string | undefined,
    nearMisses: 0,
    combo: 0,
    progressPct: 0,
  });
  const [shareStatus, setShareStatus] = useState<
    'idle' | 'sharing' | 'shared' | 'error'
  >('idle');
  const [subStatus, setSubStatus] = useState<'idle' | 'done'>('idle');

  const keysRef = useRef({ left: false, right: false });

  useEffect(() => {
    const engine = soundRef.current;
    return () => {
      engine.stopMusic();
      if (noticeTimerRef.current !== null)
        window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // Fit the 360x560 stage inside the available viewport without scrolling.
  useEffect(() => {
    const update = () => {
      const fitW = (window.innerWidth - 16) / CANVAS_W;
      const fitH = (window.innerHeight - CHROME_H) / CANVAS_H;
      setScale(Math.max(0.45, Math.min(fitW, fitH, MAX_SCALE)));
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  const applyStanding = useCallback((data: LeaderboardResponse) => {
    if (Array.isArray(data.top)) setLeaderboard(data.top);
    setUserRank(typeof data.rank === 'number' ? data.rank : null);
    setMyRow(data.me ?? null);
  }, []);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const res = await fetch('/api/leaderboard');
      if (res.ok) {
        const data: LeaderboardResponse = await res.json();
        applyStanding(data);
      }
    } catch {
      // Non-blocking
    }
  }, [applyStanding]);

  /** Applies a state response: practice flag, weekday rule and the seeded road. */
  const applyRoad = useCallback((data: DailyStateResponse) => {
    setDailyState(data);
    bestRef.current = data.bestDailyScore ?? null;
    setIsPractice(Boolean(data.isPractice));
    ruleRef.current = getDailyRule(data.dateKey);
    ghostRef.current = data.ghost ?? null;
    practiceRef.current = Boolean(data.isPractice);
    meRef.current = data.username;
    if (data.sectors?.length === FALLBACK_SECTORS.length) {
      sectorsRef.current = data.sectors;
      // Seed = date + hazard signature, so every player gets the identical road.
      seedRef.current = dailySeedString(data.dateKey, data.sectors);
    }
  }, []);

  const fetchRoad =
    useCallback(async (): Promise<DailyStateResponse | null> => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 3000);
      try {
        const res = await fetch('/api/state', { signal: controller.signal });
        return res.ok ? ((await res.json()) as DailyStateResponse) : null;
      } catch {
        return null;
      } finally {
        window.clearTimeout(timer);
      }
    }, []);

  useEffect(() => {
    let active = true;
    void telemetry.appReady().catch(() => {});

    void fetchRoad().then((data) => {
      if (!active) return;
      if (data) applyRoad(data);
      const first = sectorsRef.current[0];
      setHud((prev) => ({
        ...prev,
        sectorLabel: first?.label ?? prev.sectorLabel,
        addedBy: first?.addedBy,
      }));
      setRoadReady(true);
    });

    fetch('/api/leaderboard')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: LeaderboardResponse | null) => {
        if (!active || !data) return;
        applyStanding(data);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [fetchRoad, applyRoad, applyStanding]);

  const startRun = useCallback(
    async (nextMode: 'daily' | 'endless', refreshRoad: boolean) => {
      if (startingRef.current) return;
      startingRef.current = true;
      try {
        // Audio must be unlocked inside the user gesture, before any await.
        soundRef.current.unlock();
        soundRef.current.startMusic();
        pauseRef.current = 'running';
        setPauseUi('none');

        if (refreshRoad && nextMode === 'daily') {
          const before = sectorsRef.current;
          const data = await fetchRoad();
          if (data) {
            applyRoad(data);
            const after = sectorsRef.current;
            const added = after.find(
              (s) =>
                s.addedBy &&
                !before.some(
                  (b) => b.addedBy === s.addedBy && b.hazard === s.hazard
                )
            );
            if (added) {
              setRoadNotice(
                `${HAZARD_ICON[added.hazard]} New road: u/${added.addedBy} added ${added.label}`
              );
              if (noticeTimerRef.current !== null)
                window.clearTimeout(noticeTimerRef.current);
              noticeTimerRef.current = window.setTimeout(
                () => setRoadNotice(null),
                5000
              );
            }
          }
        }

        void telemetry.startJourney().catch(() => {});
        keysRef.current = { left: false, right: false };
        setSteer(null);
        setHud({
          score: 0,
          sectorIndex: 0,
          sectorLabel: sectorsRef.current[0]?.label ?? 'Open Highway',
          addedBy: sectorsRef.current[0]?.addedBy,
          nearMisses: 0,
          combo: 0,
          progressPct: nextMode === 'endless' ? 100 : 0,
        });
        setMode(nextMode);
        setSummary(null);
        setPhase('playing');
        setRunKey((k) => k + 1);
      } finally {
        startingRef.current = false;
      }
    },
    [fetchRoad, applyRoad]
  );

  const pauseGame = useCallback(() => {
    if (phase !== 'playing' || pauseRef.current !== 'running') return;
    pauseRef.current = 'paused';
    keysRef.current = { left: false, right: false };
    setSteer(null);
    soundRef.current.pause();
    setPauseUi('paused');
  }, [phase]);

  const resumeGame = useCallback(() => {
    if (pauseRef.current !== 'paused') return;
    pauseRef.current = 'counting';
    countdownRef.current = COUNT_TOTAL;
    setCountNum(3);
    setPauseUi('counting');
  }, []);

  /** Abandons the current run without submitting a score and starts a fresh one. */
  const restartGame = useCallback(() => {
    pauseRef.current = 'running';
    setPauseUi('none');
    void startRun(mode, mode === 'daily');
  }, [startRun, mode]);

  // Auto-pause when the tab or app goes to the background.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) pauseGame();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [pauseGame]);

  // Keyboard steering + Space/Enter instant retry on end screen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (modal) {
        if (e.key === 'Escape') setModal(null);
        return;
      }
      if (
        phase === 'ready' &&
        roadReady &&
        (e.key === ' ' || e.key === 'Enter')
      ) {
        e.preventDefault();
        soundRef.current.unlock();
        void startRun('daily', false);
        return;
      }
      if (
        phase === 'playing' &&
        (e.key === 'p' || e.key === 'P' || e.key === 'Escape')
      ) {
        e.preventDefault();
        if (pauseRef.current === 'paused') resumeGame();
        else pauseGame();
        return;
      }
      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === ' '
      ) {
        e.preventDefault();
      }
      if ((e.key === ' ' || e.key === 'Enter') && phase === 'ended') {
        void startRun(mode, true);
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A')
        keysRef.current.left = true;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D')
        keysRef.current.right = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A')
        keysRef.current.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D')
        keysRef.current.right = false;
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
  }, [phase, mode, startRun, modal, pauseGame, resumeGame, roadReady]);

  /** Saves the run right away, so closing the tab during the end beat never loses a score. */
  const submitRun = useCallback(
    async (result: RunSummary) => {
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
            elapsedSec: result.elapsedSec,
            ...(result.ghost ? { ghost: result.ghost } : {}),
          }),
        });
        if (res.ok) {
          const updated = (await res.json()) as {
            userStreak?: number;
            bestDailyScore?: number | null;
            bestEndlessScore?: number;
            communityRuns?: number;
            hasCompletedToday?: boolean;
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
                  bestEndlessScore:
                    updated.bestEndlessScore ?? prev.bestEndlessScore,
                  communityRuns: updated.communityRuns ?? prev.communityRuns,
                  hasCompletedToday:
                    updated.hasCompletedToday ?? prev.hasCompletedToday,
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

  /** Shows the end card once the crash or finish beat has played. */
  const showEndCard = useCallback((result: RunSummary) => {
    // NEW BEST: a real Daily run that beats today's previous personal best.
    const prevBest = bestRef.current;
    const counts = result.mode === 'daily' && !practiceRef.current;
    setNewBest(counts && prevBest !== null && result.score > prevBest);
    if (counts) {
      bestRef.current =
        prevBest === null ? result.score : Math.max(prevBest, result.score);
    }
    setSummary(result);
    setPhase('ended');
    setShareStatus('idle');
    setSteer(null);
  }, []);

  // Start-line grid preview
  useEffect(() => {
    if (phase !== 'ready') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const playerX = ROAD_LEFT + LANE_W * 1.5;
    const playerY = CANVAS_H - 96;

    ctx.fillStyle = '#090a12';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = '#141624';
    ctx.fillRect(ROAD_LEFT, 0, ROAD_W, CANVAS_H);

    drawNeonRail(ctx, ROAD_LEFT, '#f97316', '#ffedd5');
    drawNeonRail(ctx, ROAD_LEFT + ROAD_W, '#f97316', '#ffedd5');

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([22, 22]);
    for (let lane = 1; lane < LANE_COUNT; lane++) {
      const lx = ROAD_LEFT + lane * LANE_W;
      ctx.beginPath();
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx, CANVAS_H);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    const lineY = playerY - 58;
    const sq = 12;
    const cols = Math.floor(ROAD_W / sq);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < cols; col++) {
        ctx.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#0f172a';
        ctx.fillRect(ROAD_LEFT + col * sq, lineY + row * sq, sq, sq);
      }
    }

    drawPlayerCar(ctx, playerX, playerY, 36, 60, 0);
  }, [phase]);

  // Main 60fps Canvas driving loop (fixed 60Hz simulation, so the seeded road is identical everywhere)
  useEffect(() => {
    if (phase !== 'playing') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    window.focus();
    canvas.focus({ preventScroll: true });

    let cancelled = false;
    let ended = false;
    // Crash / finish beat: the sim is stopped but the loop keeps drawing until the end card shows.
    type Outro = {
      result: RunSummary;
      kind: 'crash' | 'finish';
      t: number;
      dur: number;
    };
    const fx: { outro: Outro | null } = { outro: null };
    const CRASH_BEAT = 0.55;
    const FINISH_BEAT = 0.5;
    const HIT_STOP = 0.08;
    const sectors = sectorsRef.current;
    const scoreMult = ruleRef.current.scoreMult;
    const pace = ruleRef.current.pace;

    // Ghost: race today's #1 driver (Daily and Practice), and record this run's line (real Daily runs only).
    const ghost = mode === 'daily' ? ghostRef.current : null;
    const ghostName =
      ghost && ghost.username === meRef.current
        ? 'You'
        : (ghost?.username ?? '');
    const recording = mode === 'daily' && !practiceRef.current;
    const ladder = getMedalLadder(sectors, ruleRef.current);
    const ghostSamples: number[] = [];
    let nextGhostSampleAt = 0;

    // Daily traffic comes only from these seeded streams. Math.random is kept for visual effects.
    // Endless mode gets a fresh seed each run.
    const seed = mode === 'daily' ? seedRef.current : `endless#${Date.now()}`;
    const laneRng = createRng(`${seed}:lane`);
    const typeRng = createRng(`${seed}:type`);
    const sizeRng = createRng(`${seed}:size`);
    const speedRng = createRng(`${seed}:speed`);
    const laneEmptyStreak: number[] = new Array<number>(LANE_COUNT).fill(0);

    let playerX = ROAD_LEFT + LANE_W * 1.5;
    const playerY = CANVAS_H - 96;
    const playerW = 36;
    const playerH = 60;
    let vx = 0;

    let elapsed = 0;
    let accumulator = 0;
    let score = 0;
    let nearMisses = 0;
    let nearMissCombo = 0;
    let comboTimer = 0;
    let roadOffset = 0;
    let spawnTimer = 0.8; // 0.8s grace window on launch/retry
    let hudTimer = 0;
    let lastSectorIndex = -1;
    let bannerText = '';
    let bannerSub = '';
    let bannerAlpha = 0;
    let shakeTimer = 0;
    let rimFlash = 0; // golden rim on the car after a DRIFT combo near-miss

    const obstacles: Obstacle[] = [];
    const floats: FloatingText[] = [];
    const particles: Particle[] = [];
    const skids: SkidMark[] = [];
    let rafId = 0;
    let lastTime = performance.now();

    const getSectorAt = (
      t: number
    ): { sector: SectorConfig; rawIndex: number } => {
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

    // Per-sector values used by both the simulation and the renderer.
    let sector = getSectorAt(0).sector;
    let rawIndex = 0;
    let isIce = false;
    let isFast = false;
    let speedMult = 1;
    let maxSpeed = 310;

    const refreshSectorState = () => {
      const found = getSectorAt(elapsed);
      sector = found.sector;
      rawIndex = found.rawIndex;
      isIce = sector.hazard === 'ice';
      isFast = sector.hazard === 'fast';
      const endlessBoost =
        mode === 'endless' ? Math.min(elapsed * 0.014, 0.85) : 0;
      speedMult = sectorSpeedMult(rawIndex, sector.hazard, pace, endlessBoost);
      maxSpeed = isIce ? 355 : 310;
    };
    refreshSectorState();

    const spawnSingle = (
      lane: number,
      hazard: HazardType,
      speedMult: number,
      yOffset = 0,
      syncedSpeed?: number
    ) => {
      const x =
        ROAD_LEFT + lane * LANE_W + LANE_W / 2 + (sizeRng.next() - 0.5) * 10;
      const roll = typeRng.next();
      const speedRoll = speedRng.next();
      const baseSpeed = syncedSpeed ?? (260 + speedRoll * 45) * speedMult;

      if (hazard === 'cones') {
        if (roll < 0.48) {
          obstacles.push({
            x,
            y: -30 - yOffset,
            w: 26,
            h: 26,
            lane,
            speed: baseSpeed,
            kind: 'cone',
            color: '#f97316',
            colorDark: '#c2410c',
            nearMissed: false,
          });
          return;
        }
        if (roll < 0.82) {
          obstacles.push({
            x,
            y: -26 - yOffset,
            w: 50,
            h: 18,
            lane,
            speed: baseSpeed,
            kind: 'barrier',
            color: '#facc15',
            colorDark: '#ca8a04',
            nearMissed: false,
          });
          return;
        }
      }

      if (hazard === 'trucks') {
        if (roll < 0.62) {
          obstacles.push({
            x,
            y: -95 - yOffset,
            w: 44,
            h: 102,
            lane,
            speed: syncedSpeed ?? 235 * speedMult,
            kind: 'truck',
            color: '#d97706',
            colorDark: '#92400e',
            nearMissed: false,
          });
          return;
        }
        if (roll < 0.84) {
          const pal = pickPalette(typeRng);
          obstacles.push({
            x,
            y: -70 - yOffset,
            w: 40,
            h: 72,
            lane,
            speed: baseSpeed,
            kind: 'van',
            color: pal.light,
            colorDark: pal.dark,
            nearMissed: false,
          });
          return;
        }
      }

      if (hazard === 'fast') {
        if (roll < 0.38) {
          obstacles.push({
            x,
            y: -60 - yOffset,
            w: 38,
            h: 62,
            lane,
            speed: baseSpeed,
            kind: 'police',
            color: '#0f172a',
            colorDark: '#020617',
            nearMissed: false,
          });
          return;
        }
        if (roll < 0.64) {
          const pal = pickPalette(typeRng);
          obstacles.push({
            x,
            y: -48 - yOffset,
            w: 24,
            h: 48,
            lane,
            speed: baseSpeed,
            kind: 'bike',
            color: pal.light,
            colorDark: pal.dark,
            nearMissed: false,
          });
          return;
        }
      }

      const pal = pickPalette(typeRng);
      if (roll < 0.16) {
        obstacles.push({
          x,
          y: -48 - yOffset,
          w: 24,
          h: 48,
          lane,
          speed: baseSpeed,
          kind: 'bike',
          color: pal.light,
          colorDark: pal.dark,
          nearMissed: false,
        });
        return;
      }
      if (roll < 0.36) {
        obstacles.push({
          x,
          y: -70 - yOffset,
          w: 40,
          h: 72,
          lane,
          speed: baseSpeed,
          kind: 'van',
          color: pal.light,
          colorDark: pal.dark,
          nearMissed: false,
        });
        return;
      }
      if (roll < 0.46) {
        obstacles.push({
          x,
          y: -60 - yOffset,
          w: 38,
          h: 62,
          lane,
          speed: baseSpeed,
          kind: 'police',
          color: '#0f172a',
          colorDark: '#020617',
          nearMissed: false,
        });
        return;
      }

      obstacles.push({
        x,
        y: -60 - yOffset,
        w: 36,
        h: 58,
        lane,
        speed: baseSpeed,
        kind: 'car',
        color: pal.light,
        colorDark: pal.dark,
        nearMissed: false,
      });
    };

    const spawnWave = (
      hazard: HazardType,
      speedMult: number,
      sectorIdx: number
    ) => {
      // Anti-wall solver: lanes with traffic near the top of the screen are not safe escapes.
      const blockedNearTop = new Set<number>();
      for (const o of obstacles) {
        if (o.y < 145) blockedNearTop.add(o.lane);
      }

      const allLanes = Array.from({ length: LANE_COUNT }, (_, i) => i);
      const openCandidates = allLanes.filter((l) => !blockedNearTop.has(l));
      // Prefer an escape lane that is not already overdue for traffic.
      const freshOpen = openCandidates.filter((l) => laneEmptyStreak[l]! < 2);
      const escapePool =
        freshOpen.length > 0
          ? freshOpen
          : openCandidates.length > 0
            ? openCandidates
            : allLanes;
      const escapeLane = laneRng.pick(escapePool);
      const availableLanes = allLanes.filter((l) => l !== escapeLane);

      const maxForHazard = hazard === 'trucks' ? 2 : 3;
      const bigRoll = sizeRng.next();
      const pairRoll = sizeRng.next();
      const wantCount = Math.min(
        maxForHazard,
        availableLanes.length,
        sectorIdx >= 2 && bigRoll < 0.42
          ? 3
          : pairRoll < 0.55 + sectorIdx * 0.08
            ? 2
            : 1
      );

      // Anti-camping without reading the player: any lane left empty for 2 waves in a row is hit next.
      const chosen = new Set<number>();
      const overdue = availableLanes
        .filter((l) => laneEmptyStreak[l]! >= 2)
        .sort((a, b) => laneEmptyStreak[b]! - laneEmptyStreak[a]! || a - b);
      for (const lane of overdue) {
        if (chosen.size >= maxForHazard) break;
        chosen.add(lane);
      }
      while (chosen.size < wantCount) {
        chosen.add(laneRng.pick(availableLanes));
      }

      for (const lane of allLanes) {
        laneEmptyStreak[lane] = chosen.has(lane)
          ? 0
          : laneEmptyStreak[lane]! + 1;
      }

      const waveSpeed =
        hazard === 'trucks'
          ? 235 * speedMult
          : (255 + speedRng.next() * 35) * speedMult;

      let idx = 0;
      for (const lane of chosen) {
        spawnSingle(
          lane,
          hazard,
          speedMult,
          idx * (28 + sizeRng.next() * 28),
          waveSpeed
        );
        idx += 1;
      }
    };

    const endRun = (result: RunSummary, kind: Outro['kind']) => {
      ended = true;
      soundRef.current.stopMusic();
      keysRef.current = { left: false, right: false };
      fx.outro = {
        result,
        kind,
        t: 0,
        dur: kind === 'crash' ? CRASH_BEAT : FINISH_BEAT,
      };
      void submitRun(result);
    };

    /** Advances visual-only effects (shake, floating text, sparks). */
    const advanceFx = (dt: number) => {
      if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);
      if (rimFlash > 0) rimFlash = Math.max(0, rimFlash - dt * 4);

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
    };

    const triggerCrashBurst = (cx: number, cy: number) => {
      soundRef.current.playCrash();
      shakeTimer = 0.4;
      const sparkColors = ['#ff4500', '#facc15', '#fb923c', '#ffffff'];
      for (let i = 0; i < 34; i++) {
        const angle = (Math.PI * 2 * i) / 34 + Math.random() * 0.3;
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

    const simulate = (dt: number) => {
      elapsed += dt;
      if (comboTimer > 0) {
        comboTimer = Math.max(0, comboTimer - dt);
        if (comboTimer === 0) nearMissCombo = 0;
      }

      if (mode === 'daily' && elapsed >= DAILY_DURATION) {
        soundRef.current.playSectorUp();
        void telemetry.progress({ progress: 1 }).catch(() => {});
        const icons = sectors.map((s) => HAZARD_ICON[s.hazard]).join('') + '🏁';
        const finalScore = Math.round(score + FINISH_BONUS * scoreMult);
        endRun(
          {
            mode: 'daily',
            score: finalScore,
            sectorsCleared: sectors.length,
            nearMisses,
            survived: true,
            sectorIcons: icons,
            elapsedSec: Math.round(elapsed),
            ...(recording ? { ghost: [...ghostSamples] } : {}),
            medal: getMedalProgress(
              { score: finalScore, sectorsCleared: sectors.length },
              ladder
            ),
          },
          'finish'
        );
        return;
      }

      refreshSectorState();
      if (rawIndex !== lastSectorIndex) {
        if (lastSectorIndex !== -1) {
          soundRef.current.playSectorUp();
          const pct = Math.min(0.95, rawIndex / sectors.length);
          void telemetry.progress({ progress: pct }).catch(() => {});
        }
        lastSectorIndex = rawIndex;
        bannerText = `${HAZARD_ICON[sector.hazard]} ${sector.label.toUpperCase()}`;
        bannerSub = sector.addedBy
          ? `Sabotaged by u/${attributionName(sector.addedBy)}`
          : '';
        bannerAlpha = 1.4;
      }
      if (bannerAlpha > 0) {
        bannerAlpha = Math.max(0, bannerAlpha - dt * 0.7);
      }

      const accel = isIce ? 640 : 2050;
      const friction = isIce ? 0.96 : 0.82;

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

      if (recording) {
        while (
          elapsed >= nextGhostSampleAt &&
          ghostSamples.length < GHOST_MAX_SAMPLES
        ) {
          ghostSamples.push(Math.round(playerX));
          nextGhostSampleAt += 1 / GHOST_HZ;
        }
      }

      // Rubber trails behind the rear tyres: sharp steering, and lighter steering while a DRIFT combo is live.
      const comboHeat =
        nearMissCombo >= 2 ? Math.min(1, 0.4 + 0.15 * nearMissCombo) : 0;
      if (
        Math.abs(vx) > (isIce ? 45 : 85) ||
        (comboHeat > 0 && Math.abs(vx) > 40)
      ) {
        for (const side of [-11, 11]) {
          skids.push({
            x: playerX + side,
            y: playerY + 25,
            alpha: 0.6 + comboHeat * 0.3,
            w: 5 + comboHeat * 3,
            heat: comboHeat,
          });
        }
      }

      if (Math.abs(vx) > (isIce ? 45 : 85)) {
        if (Math.random() < 0.85) {
          const sparkDir = vx > 0 ? -1 : 1;
          particles.push({
            x: playerX + sparkDir * 11 + (Math.random() - 0.5) * 6,
            y: playerY + 26,
            vx: sparkDir * (40 + Math.random() * 70),
            vy: 145 + Math.random() * 110,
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
        s.alpha -= 0.35 * dt;
        if (s.alpha <= 0 || s.y > CANVAS_H) skids.splice(i, 1);
      }

      score += dt * BASE_POINTS_PER_SECOND * speedMult * scoreMult;
      roadOffset = (roadOffset + 340 * speedMult * dt) % 44;

      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnWave(sector.hazard, speedMult, rawIndex);
        const sectorBase = Math.max(0.64, 1.04 - Math.min(rawIndex, 4) * 0.1);
        const hazardAdj =
          sector.hazard === 'cones' ? -0.05 : isFast ? -0.04 : 0;
        spawnTimer = Math.max(
          0.45,
          (sectorBase + hazardAdj) / Math.sqrt(speedMult)
        );
      }

      for (let i = obstacles.length - 1; i >= 0; i--) {
        const o = obstacles[i]!;
        o.y += o.speed * dt;

        const dx = Math.abs(o.x - playerX);
        const dy = Math.abs(o.y - playerY);
        const hitX = (o.w + playerW) * 0.43;
        const hitY = (o.h + playerH) * 0.43;

        if (dx < hitX && dy < hitY) {
          // A near-miss popup created earlier in this same step must not flash on impact.
          for (let f = floats.length - 1; f >= 0; f--) {
            if (floats[f]!.alpha >= 1) floats.splice(f, 1);
          }
          triggerCrashBurst(playerX, playerY);
          const cleared = Math.min(
            Math.floor(elapsed / SECTOR_DURATION),
            sectors.length
          );
          const icons =
            sectors
              .slice(0, Math.max(1, cleared + 1))
              .map((s) => HAZARD_ICON[s.hazard])
              .join('') + '💥';
          endRun(
            {
              mode,
              score: Math.round(score),
              sectorsCleared: cleared,
              nearMisses,
              survived: false,
              sectorIcons: icons,
              elapsedSec: Math.round(elapsed),
              ...(recording ? { ghost: [...ghostSamples] } : {}),
              ...(mode === 'daily'
                ? {
                    medal: getMedalProgress(
                      { score: Math.round(score), sectorsCleared: cleared },
                      ladder
                    ),
                  }
                : {}),
            },
            'crash'
          );
          return;
        }

        // Tuned +14px near-miss zone: rewards tight 4-lane weaves reliably without passive lane-camping
        if (
          !o.nearMissed &&
          o.y > playerY &&
          dx < hitX + 14 &&
          dy < hitY + 14
        ) {
          o.nearMissed = true;
          nearMisses += 1;
          nearMissCombo = Math.min(MAX_COMBO, nearMissCombo + 1);
          comboTimer = 3.5;
          if (nearMissCombo >= 2) rimFlash = 1;
          const bonus = Math.round(NEAR_MISS_BASE * nearMissCombo * scoreMult);
          score += bonus;
          soundRef.current.playNearMiss(nearMissCombo);
          void telemetry
            .interaction({
              action: 'near_miss',
              actionDetails: String(nearMisses),
            })
            .catch(() => {});
          const label =
            nearMissCombo > 1
              ? `DRIFT x${nearMissCombo} +${bonus}`
              : `NEAR MISS +${bonus}`;
          floats.push({ x: playerX, y: playerY - 38, text: label, alpha: 1 });
        }

        if (o.y > CANVAS_H + 120) {
          obstacles.splice(i, 1);
        }
      }

      advanceFx(dt);
    };

    const step = (now: number) => {
      if (cancelled) return;
      const frameDt = Math.max(0, Math.min((now - lastTime) / 1000, 0.1));
      lastTime = now;

      // Pausing is ignored once the crash or finish beat has started.
      if (fx.outro) {
        if (pauseRef.current !== 'running') {
          pauseRef.current = 'running';
          setPauseUi('none');
          soundRef.current.resume();
        }
      } else if (pauseRef.current === 'paused') {
        rafId = requestAnimationFrame(step);
        return;
      } else if (pauseRef.current === 'counting') {
        countdownRef.current -= frameDt;
        const n = Math.ceil(countdownRef.current / COUNT_STEP);
        if (n <= 0) {
          pauseRef.current = 'running';
          setPauseUi('none');
          soundRef.current.resume();
        } else {
          setCountNum(Math.min(3, n));
        }
        rafId = requestAnimationFrame(step);
        return;
      }

      accumulator += frameDt;
      while (accumulator >= FIXED_STEP && !ended) {
        simulate(FIXED_STEP);
        accumulator -= FIXED_STEP;
      }
      const outro = fx.outro;
      if (outro) {
        outro.t += frameDt;
        // Crash: freeze the world briefly (hit-stop), then ease from slow-mo back toward speed.
        const worldScale =
          outro.kind === 'finish'
            ? 1
            : outro.t < HIT_STOP
              ? 0
              : 0.15 +
                0.5 *
                  Math.min(1, (outro.t - HIT_STOP) / (outro.dur - HIT_STOP));
        advanceFx(frameDt * (outro.kind === 'crash' ? 0.6 : 1));
        for (const o of obstacles) o.y += o.speed * frameDt * worldScale;
        roadOffset = (roadOffset + 340 * speedMult * frameDt * worldScale) % 44;
        if (outro.kind === 'finish') elapsed += frameDt;
        if (outro.t >= outro.dur) {
          showEndCard(outro.result);
          return;
        }
      } else if (ended) {
        return;
      }

      hudTimer += frameDt;
      if (!outro && hudTimer >= 0.1) {
        hudTimer = 0;
        setHud({
          score: Math.round(score),
          sectorIndex: sector.index,
          sectorLabel: sector.label,
          addedBy: sector.addedBy,
          nearMisses,
          combo: nearMissCombo,
          progressPct:
            mode === 'daily'
              ? Math.min(100, (elapsed / DAILY_DURATION) * 100)
              : 100,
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

      if (isFast) {
        // Speed Trap: streaks hug the outer edges and the strip beside the rails, never the traffic lanes.
        const scroll = elapsed * 560;
        ctx.lineWidth = 2;
        for (let k = 0; k < 9; k++) {
          const ly =
            ((k * 71 + scroll * (0.8 + (k % 3) * 0.25)) % (CANVAS_H + 60)) - 60;
          const len = 34 + (k % 4) * 14;
          const outerX = 6 + ((k * 11) % 22);
          ctx.strokeStyle = 'rgba(254, 202, 202, 0.32)';
          for (const x of [outerX, CANVAS_W - outerX]) {
            ctx.beginPath();
            ctx.moveTo(x, ly);
            ctx.lineTo(x, ly + len);
            ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(254, 202, 202, 0.14)';
          const innerOffset = 5 + (k % 3) * 4;
          for (const x of [
            ROAD_LEFT + innerOffset,
            ROAD_LEFT + ROAD_W - innerOffset,
          ]) {
            ctx.beginPath();
            ctx.moveTo(x, ly);
            ctx.lineTo(x, ly + len * 0.7);
            ctx.stroke();
          }
        }
      } else if (speedMult > 1.35) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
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

      if (isIce) {
        // Black Ice: a slow cool sheen and twinkling frost glints on the asphalt, under all traffic.
        const scroll = elapsed * 300;
        ctx.fillStyle = 'rgba(186, 230, 253, 0.05)';
        ctx.fillRect(
          ROAD_LEFT,
          ((scroll * 0.7) % (CANVAS_H + 140)) - 140,
          ROAD_W,
          90
        );
        ctx.lineWidth = 1;
        for (let k = 0; k < 16; k++) {
          const gx = ROAD_LEFT + 8 + ((k * 53) % (ROAD_W - 16));
          const gy = (k * 47 + scroll * 0.9) % CANVAS_H;
          const twinkle = 0.5 + 0.5 * Math.sin(elapsed * 4 + k * 1.7);
          const r = 2 + twinkle * 2;
          ctx.strokeStyle = `rgba(207, 250, 254, ${0.1 + 0.25 * twinkle})`;
          ctx.beginPath();
          ctx.moveTo(gx - r, gy);
          ctx.lineTo(gx + r, gy);
          ctx.moveTo(gx, gy - r);
          ctx.lineTo(gx, gy + r);
          ctx.stroke();
        }
      }

      for (const s of skids) {
        const a = Math.max(0, s.alpha);
        // Faint edge (warm during combos) so the trail is visible on dark asphalt.
        ctx.fillStyle =
          s.heat > 0
            ? `rgba(251, 146, 60, ${a * 0.35 * s.heat})`
            : `rgba(148, 163, 184, ${a * 0.22})`;
        ctx.fillRect(s.x - s.w / 2 - 1, s.y, s.w + 2, 12);
        ctx.fillStyle = `rgba(2, 3, 8, ${a})`;
        ctx.fillRect(s.x - s.w / 2, s.y, s.w, 12);
      }

      const railColor = isFast ? '#ef4444' : isIce ? '#38bdf8' : '#f97316';
      const railCore = isFast ? '#fecaca' : isIce ? '#e0f2fe' : '#ffedd5';
      drawNeonRail(ctx, ROAD_LEFT, railColor, railCore);
      drawNeonRail(ctx, ROAD_LEFT + ROAD_W, railColor, railCore);

      ctx.strokeStyle = isIce
        ? 'rgba(125, 211, 252, 0.45)'
        : 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 2.5;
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

      // Checkered finish line scrolls down the road through the last 1.2s of Sector 5.
      if (mode === 'daily') {
        const toFinish = DAILY_DURATION - elapsed;
        if (toFinish < 1.25) {
          const lineY = playerY - toFinish * 340 * speedMult;
          if (lineY > -30 && lineY < CANVAS_H + 30) {
            const sq = 12;
            const cols = Math.floor(ROAD_W / sq);
            for (let row = 0; row < 2; row++) {
              for (let col = 0; col < cols; col++) {
                ctx.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#0f172a';
                ctx.fillRect(
                  ROAD_LEFT + col * sq,
                  lineY - sq + row * sq,
                  sq,
                  sq
                );
              }
            }
          }
        }
      }

      for (const o of obstacles) {
        switch (o.kind) {
          case 'cone':
            drawArcadeCone(ctx, o);
            break;
          case 'barrier':
            drawRoadBarrier(ctx, o, elapsed);
            break;
          case 'truck':
            drawSemiTruck(ctx, o);
            break;
          case 'van':
            drawDeliveryVan(ctx, o);
            break;
          case 'police':
            drawPoliceInterceptor(ctx, o, elapsed);
            break;
          case 'bike':
            drawStreetBike(ctx, o);
            break;
          default:
            drawTrafficCar(ctx, o);
            break;
        }
      }

      for (const p of particles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 8;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size * 1.6);
        ctx.restore();
      }

      if (ghost) {
        const idx = elapsed * GHOST_HZ;
        const last = ghost.samples.length - 1;
        // Fade out over 0.4s once the ghost's recorded run is over (it crashed or finished).
        const fade = idx <= last ? 1 : Math.max(0, 1 - (idx - last) / 4);
        if (fade > 0) {
          const i0 = Math.min(last, Math.max(0, Math.floor(idx)));
          const i1 = Math.min(last, i0 + 1);
          const frac = idx >= last ? 0 : idx - i0;
          const x0 = ghost.samples[i0] ?? playerX;
          const x1 = ghost.samples[i1] ?? x0;
          const ghostX = x0 + (x1 - x0) * frac;
          const ghostVx = Math.max(
            -1,
            Math.min(1, ((x1 - x0) * GHOST_HZ) / maxSpeed)
          );
          drawGhostCar(
            ctx,
            ghostX,
            playerY,
            playerW,
            playerH,
            ghostVx * (isIce ? 0.3 : 0.18),
            fade,
            ghostName
          );
        }
      }

      const tilt = (vx / maxSpeed) * (isIce ? 0.3 : 0.18);
      drawPlayerCar(ctx, playerX, playerY, playerW, playerH, tilt, rimFlash);
      if (outro?.kind === 'crash' && Math.floor(outro.t * 18) % 2 === 0) {
        ctx.save();
        ctx.translate(playerX, playerY);
        ctx.rotate(tilt);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
        drawRoundedRect(ctx, -playerW / 2, -playerH / 2, playerW, playerH, 10);
        ctx.fill();
        ctx.restore();
      }

      // Fog fades in over FOG_FADE after entering a fog sector and out after leaving it.
      const timeInSector = elapsed - rawIndex * SECTOR_DURATION;
      let fogAlpha = 0;
      if (sector.hazard === 'fog') {
        fogAlpha = Math.min(1, timeInSector / FOG_FADE);
      } else if (
        rawIndex > 0 &&
        getSectorAt((rawIndex - 1) * SECTOR_DURATION).sector.hazard === 'fog'
      ) {
        fogAlpha = Math.max(0, 1 - timeInSector / FOG_FADE);
      }
      if (fogAlpha > 0) {
        ctx.save();
        ctx.globalAlpha = fogAlpha;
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
        ctx.restore();
      }

      if (bannerAlpha > 0) {
        const hasSub = bannerSub !== '';
        const boxH = hasSub ? 46 : 36;
        ctx.save();
        ctx.globalAlpha = Math.min(1, bannerAlpha);
        ctx.fillStyle = 'rgba(9, 10, 18, 0.86)';
        ctx.fillRect(ROAD_LEFT + 6, 84, ROAD_W - 12, boxH);
        ctx.strokeStyle = railColor;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(ROAD_LEFT + 6, 84, ROAD_W - 12, boxH);
        ctx.textAlign = 'center';
        ctx.font = 'italic 900 14px system-ui, sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(
          fitText(ctx, bannerText, ROAD_W - 28),
          CANVAS_W / 2,
          hasSub ? 102 : 107
        );
        if (hasSub) {
          ctx.font = '700 11px system-ui, sans-serif';
          ctx.fillStyle = '#fbbf24';
          ctx.fillText(fitText(ctx, bannerSub, ROAD_W - 28), CANVAS_W / 2, 120);
        }
        ctx.restore();
      }

      // Pre-warning: shows what the next sector is (and who added it) for the last WARN_LEAD seconds.
      const toNext = (rawIndex + 1) * SECTOR_DURATION - elapsed;
      const hasNext = mode === 'endless' || rawIndex < sectors.length - 1;
      if (!outro && hasNext && toNext > 0 && toNext <= WARN_LEAD) {
        const next = getSectorAt((rawIndex + 1) * SECTOR_DURATION).sector;
        const warnAlpha = Math.min(
          1,
          (WARN_LEAD - toNext) / 0.2,
          toNext / 0.15
        );
        const bx = ROAD_LEFT + 6;
        const bw = ROAD_W - 12;
        const hasSub = Boolean(next.addedBy);
        const boxH = hasSub ? 40 : 28;
        const top = hasSub ? 136 : 126;
        ctx.save();
        ctx.globalAlpha = Math.max(0, warnAlpha);
        ctx.fillStyle = '#0d0f14';
        ctx.fillRect(bx, top, bw, boxH);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, top + 0.5, bw - 1, boxH - 1);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(bx, top, 4, boxH);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = '800 12px system-ui, sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(
          fitText(
            ctx,
            `NEXT: ${HAZARD_ICON[next.hazard]} ${next.label.toUpperCase()}`,
            bw - 18
          ),
          bx + 11,
          top + (hasSub ? 12 : 15)
        );
        if (next.addedBy) {
          ctx.font = '700 10.5px system-ui, sans-serif';
          ctx.fillStyle = '#fbbf24';
          ctx.fillText(
            fitText(
              ctx,
              `Sabotaged by u/${attributionName(next.addedBy)}`,
              bw - 18
            ),
            bx + 11,
            top + 28
          );
        }
        ctx.restore();
      }

      if (outro?.kind === 'finish') {
        const k = Math.max(0, 1 - outro.t / outro.dur);
        ctx.fillStyle = `rgba(255, 255, 255, ${0.5 * k})`;
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
        ctx.save();
        ctx.globalAlpha = Math.min(1, k * 1.6);
        ctx.font = 'italic 900 22px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffedd5';
        ctx.fillText('CHECKERED FLAG', CANVAS_W / 2, 150);
        ctx.restore();
      }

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
    };
  }, [phase, mode, runKey, submitRun, showEndCard]);

  // Full -> Low -> Muted -> Full
  const cycleVolume = () => {
    const next: VolumeLevel =
      volume === 'full' ? 'low' : volume === 'low' ? 'muted' : 'full';
    soundRef.current.setVolume(next);
    setVolume(next);
  };

  const handleShareScore = async () => {
    if (
      !summary ||
      isPractice ||
      shareStatus === 'sharing' ||
      shareStatus === 'shared'
    )
      return;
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

  const stageW = Math.floor(CANVAS_W * scale);
  const stageH = Math.floor(CANVAS_H * scale);

  // With no medal (an early crash) Retry is the primary action so a first-time player goes
  // straight back in. From Bronze up, sharing the score stays the primary action.
  const retryFirst =
    summary !== null &&
    summary.mode === 'daily' &&
    summary.medal !== undefined &&
    summary.medal.tier === null;
  const retryLabel = isPractice
    ? 'Retry Practice (Space)'
    : 'Retry Daily (Space)';
  const shareLabel =
    shareStatus === 'shared'
      ? '✓ Posted to Score Thread!'
      : shareStatus === 'sharing'
        ? 'Posting...'
        : shareStatus === 'error'
          ? 'Retry Share Score'
          : 'Share Score to Thread';

  return (
    <div className="flex flex-col items-center justify-center h-dvh overflow-hidden bg-[#0d0f14] text-zinc-100 p-2 select-none">
      {/* Top HUD: score left, sector name centre, sector pill + pause + sound right */}
      <div
        className="flex items-center justify-between gap-2 text-xs font-mono mb-1.5 pl-2.5 pr-1 py-1 min-h-[42px] rounded-lg bg-[#141720] border border-[#2a3142] border-l-4 border-l-orange-500"
        style={{ width: stageW }}
      >
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[10px] text-zinc-300">PTS</span>
          <span className="text-white font-black text-sm tracking-tight tabular-nums">
            {hud.score}
          </span>
          {hud.combo > 1 && (
            <span className="px-1.5 py-0.5 rounded-sm bg-[#0d0f14] border border-amber-400 text-amber-300 font-black text-[10px] tabular-nums">
              🔥x{hud.combo}
            </span>
          )}
        </div>
        <div className="flex-1 min-w-0 text-center truncate text-orange-400 font-bold tracking-wide">
          {hud.sectorLabel}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="px-1.5 py-0.5 rounded-md bg-[#0d0f14] border border-[#2a3142] text-orange-300 font-bold text-[10px] tabular-nums">
            {mode === 'daily' ? `S${hud.sectorIndex + 1}/5` : '∞'}
          </span>
          {phase === 'playing' && (
            <IconButton label="Pause" title="Pause (P)" onClick={pauseGame}>
              <PauseIcon size={15} />
            </IconButton>
          )}
          {phase === 'playing' && (
            <IconButton
              label={`Volume ${VOLUME_LABEL[volume]}. Click to change.`}
              title={`Volume: ${VOLUME_LABEL[volume]} (click to change)`}
              onClick={cycleVolume}
            >
              {volumeIcon(volume)}
            </IconButton>
          )}
        </div>
      </div>

      {/* Sector progress: one segment per sector */}
      <div className="flex gap-0.5 mb-2" style={{ width: stageW }} aria-hidden>
        {Array.from({ length: 5 }, (_, i) => {
          const fill = Math.max(
            0,
            Math.min(1, (hud.progressPct / 100) * 5 - i)
          );
          return (
            <div
              key={i}
              className={`h-1.5 flex-1 bg-[#141720] border border-zinc-700 overflow-hidden ${
                fill >= 1 && phase === 'playing' ? 'seg-cleared' : ''
              }`}
            >
              <div
                className="h-full bg-orange-500"
                style={{ width: `${fill * 100}%` }}
              />
            </div>
          );
        })}
      </div>

      {/* Stage: the 360x560 game is scaled as a unit so overlays always fit */}
      <div
        className="relative rounded-md overflow-hidden border border-zinc-700"
        style={{ width: stageW, height: stageH }}
      >
        <div
          className="absolute top-0 left-0"
          style={{
            width: CANVAS_W,
            height: CANVAS_H,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        >
          <canvas
            ref={canvasRef}
            tabIndex={0}
            width={CANVAS_W}
            height={CANVAS_H}
            className="block touch-none outline-none"
            style={{ width: CANVAS_W, height: CANVAS_H }}
            onPointerDown={(e) => {
              soundRef.current.unlock();
              window.focus();
              e.currentTarget.focus({ preventScroll: true });
              const rect = e.currentTarget.getBoundingClientRect();
              const isLeft = e.clientX - rect.left < rect.width / 2;
              keysRef.current.left = isLeft;
              keysRef.current.right = !isLeft;
              setSteer(isLeft ? 'left' : 'right');
            }}
            onPointerUp={() => {
              keysRef.current = { left: false, right: false };
              setSteer(null);
            }}
            onPointerLeave={() => {
              keysRef.current = { left: false, right: false };
              setSteer(null);
            }}
            onPointerCancel={() => {
              keysRef.current = { left: false, right: false };
              setSteer(null);
            }}
          />

          {steer && phase === 'playing' && (
            <div
              className={`absolute top-0 bottom-0 w-16 pointer-events-none flex items-center ${
                steer === 'left'
                  ? 'left-0 justify-start pl-2 bg-gradient-to-r from-white/15 to-transparent'
                  : 'right-0 justify-end pr-2 bg-gradient-to-l from-white/15 to-transparent'
              }`}
              aria-hidden
            >
              <svg
                width="28"
                height="56"
                viewBox="0 0 28 56"
                fill="none"
                stroke="currentColor"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-white/60"
              >
                <polyline
                  points={
                    steer === 'left' ? '20,8 8,28 20,48' : '8,8 20,28 8,48'
                  }
                />
              </svg>
            </div>
          )}

          {isPractice && (
            <div
              className={`absolute ${phase === 'playing' ? 'top-1.5' : 'top-[56px]'} left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded bg-amber-400 text-[10px] font-black tracking-widest text-black whitespace-nowrap pointer-events-none`}
            >
              PRACTICE · SCORES NOT SAVED
            </div>
          )}

          {roadNotice && phase === 'playing' && (
            <div className="absolute top-8 left-1/2 -translate-x-1/2 max-w-[330px] px-2.5 py-1 rounded bg-cyan-950/90 border border-cyan-400/60 text-[11px] font-bold text-cyan-100 truncate pointer-events-none">
              {roadNotice}
            </div>
          )}

          {/* Arcade Start-Line Launch Overlay */}
          {phase === 'ready' && (
            <div
              onClick={() => {
                if (!roadReady) return;
                soundRef.current.unlock();
                window.focus();
                canvasRef.current?.focus({ preventScroll: true });
                void startRun('daily', false);
              }}
              className={`absolute inset-0 flex flex-col items-center justify-center pb-24 ${roadReady ? 'cursor-pointer' : 'cursor-wait'}`}
            >
              <div className="text-4xl font-black italic tracking-tight text-white mb-4">
                DAILY <span className="text-orange-400">DR1FT</span>
              </div>
              <div className="px-5 py-2.5 rounded-md bg-[#0d0f14] border border-orange-500 text-center">
                <div className="text-sm font-black tracking-wider text-white">
                  {roadReady
                    ? 'CLICK OR PRESS SPACE TO LAUNCH'
                    : 'LOADING TODAY’S ROAD…'}
                </div>
                <div className="text-[11px] font-mono text-orange-200 mt-0.5">
                  ← / → or A / D • Hold Left / Right on mobile
                </div>
              </div>
            </div>
          )}

          {/* End screen: matte timing-board card */}
          {phase === 'ended' && summary && (
            <div className="absolute inset-0 bg-[#0d0f14]/95 flex flex-col items-center justify-center p-4 pt-14 text-center">
              <div className="absolute top-0 inset-x-0 flex h-1" aria-hidden>
                <span className="flex-1 bg-orange-500" />
                <span className="w-10 bg-amber-400" />
              </div>
              <div className="text-xs font-mono font-bold uppercase tracking-widest text-orange-400 mb-0.5">
                {summary.survived ? '🏁 CHECKERED FLAG!' : '💥 WRECKED'}
              </div>
              <h2 className="text-4xl font-black italic text-white tabular-nums mb-0.5">
                <RollUp value={summary.score} />{' '}
                <span className="text-lg text-orange-400 not-italic">PTS</span>
              </h2>
              <div className="text-base tracking-widest mb-1.5">
                {summary.sectorIcons}
              </div>

              {summary.medal && (
                <div className="flex items-center justify-center gap-2 mb-2.5 text-[11px] font-mono">
                  <span className="medal-pop inline-flex">
                    <MedalBadge tier={summary.medal.tier} />
                  </span>
                  {newBest && (
                    <span className="new-best px-2 py-0.5 rounded-sm text-[10px] font-black tracking-wider text-black">
                      NEW BEST
                    </span>
                  )}
                  <span className="text-zinc-300 tabular-nums">
                    {medalHint(summary.medal)}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 w-full mb-3 text-xs font-mono">
                <div className="bg-[#141720] border border-zinc-700 rounded-sm p-1.5">
                  <div className="text-zinc-300 text-[10px]">SECTORS</div>
                  <div className="text-white font-bold text-sm tabular-nums">
                    {summary.mode === 'daily'
                      ? `${summary.sectorsCleared}/5`
                      : summary.sectorsCleared}
                  </div>
                </div>
                <div className="bg-[#141720] border border-zinc-700 rounded-sm p-1.5">
                  <div className="text-zinc-300 text-[10px]">NEAR MISS</div>
                  <div className="text-amber-300 font-bold text-sm tabular-nums">
                    {summary.nearMisses}
                  </div>
                </div>
                <div className="bg-[#141720] border border-zinc-700 rounded-sm p-1.5">
                  <div className="text-zinc-300 text-[10px]">STREAK</div>
                  <div className="text-orange-400 font-bold text-sm tabular-nums">
                    {isPractice ? '—' : `🔥 ${dailyState?.userStreak ?? 1}d`}
                  </div>
                </div>
              </div>

              {leaderboard.length > 0 && (
                <div className="w-full bg-[#141720] border border-zinc-700 rounded-sm p-2 mb-3 text-left font-mono text-[11px]">
                  <div className="flex items-center justify-between text-zinc-300 mb-1">
                    <span className="font-bold">
                      {isPractice
                        ? 'THAT DAY’S TOP DRIVERS'
                        : 'TODAY’S TOP DRIVERS'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setModal('scores')}
                      className="text-orange-400 font-bold hover:text-orange-300 cursor-pointer"
                    >
                      All scores →
                    </button>
                  </div>
                  {leaderboard.slice(0, 3).map((row, idx) => (
                    <LeaderRow
                      key={`${row.username}-${idx}`}
                      rank={idx + 1}
                      row={row}
                      isMe={row.username === dailyState?.username}
                    />
                  ))}
                  {myRow && userRank !== null && userRank > 3 && (
                    <>
                      <div className="text-center text-zinc-500 leading-none">
                        ⋮
                      </div>
                      <LeaderRow rank={userRank} row={myRow} isMe />
                    </>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-2 w-full">
                {retryFirst && (
                  <button
                    onClick={() => void startRun('daily', true)}
                    className="w-full py-3 rounded-lg bg-[#ff6b00] text-black font-black tracking-wide text-sm cursor-pointer shadow-[0_3px_0_#b34700] hover:brightness-110 active:translate-y-[1px] transition"
                  >
                    {retryLabel}
                  </button>
                )}
                {!retryFirst && summary.mode === 'daily' && !isPractice && (
                  <button
                    onClick={handleShareScore}
                    disabled={
                      shareStatus === 'sharing' || shareStatus === 'shared'
                    }
                    className="w-full py-3 rounded-lg bg-[#ff6b00] disabled:bg-emerald-700 disabled:shadow-none disabled:text-white text-black font-black tracking-wide text-sm cursor-pointer shadow-[0_3px_0_#b34700] hover:brightness-110 active:translate-y-[1px] transition"
                  >
                    {shareLabel}
                  </button>
                )}

                <div
                  className={`grid gap-2 ${
                    retryFirst && isPractice ? 'grid-cols-1' : 'grid-cols-2'
                  }`}
                >
                  {retryFirst ? (
                    !isPractice && (
                      <button
                        onClick={handleShareScore}
                        disabled={
                          shareStatus === 'sharing' || shareStatus === 'shared'
                        }
                        className="py-2 rounded-lg bg-[#141720] hover:border-orange-400 disabled:bg-emerald-700 disabled:border-emerald-600 text-white font-semibold text-xs cursor-pointer border border-[#2a3142] active:scale-[0.98] transition"
                      >
                        {shareLabel}
                      </button>
                    )
                  ) : (
                    <button
                      onClick={() => void startRun('daily', true)}
                      className="py-2 rounded-lg bg-[#141720] hover:border-orange-400 text-white font-semibold text-xs cursor-pointer border border-[#2a3142] active:scale-[0.98] transition"
                    >
                      {retryLabel}
                    </button>
                  )}
                  <button
                    onClick={() => void startRun('endless', false)}
                    className="py-2 rounded-lg bg-[#141720] hover:border-orange-400 text-orange-300 font-semibold text-xs cursor-pointer border border-[#2a3142] active:scale-[0.98] transition"
                  >
                    Endless Mode ∞
                  </button>
                </div>

                <button
                  onClick={handleSubscribe}
                  disabled={subStatus === 'done'}
                  className="w-full pt-2 mt-0.5 border-t border-zinc-800 text-zinc-300 hover:text-white text-[11px] cursor-pointer"
                >
                  {subStatus === 'done'
                    ? '✓ Subscribed for Daily Runs'
                    : '+ Subscribe for Tomorrow’s Road'}
                </button>
              </div>
            </div>
          )}

          {phase === 'playing' && pauseUi === 'paused' && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0d0f14]/90">
              <div className="w-56 bg-[#141720] border border-zinc-700 border-l-4 border-l-orange-500 rounded-sm p-4 text-center">
                <div className="text-3xl font-black italic text-white tracking-tight">
                  PAUSED
                </div>
                <div className="text-[11px] font-mono text-zinc-300 mt-0.5 mb-3">
                  Press P or Esc to resume
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={resumeGame}
                    className="w-full py-2.5 rounded-sm bg-orange-500 hover:bg-orange-400 text-black font-black text-sm cursor-pointer transition-colors"
                  >
                    Resume
                  </button>
                  <button
                    type="button"
                    onClick={restartGame}
                    className="w-full py-2 rounded-sm bg-[#0d0f14] border border-zinc-600 hover:border-orange-400 text-white font-semibold text-xs cursor-pointer"
                  >
                    Restart
                  </button>
                </div>
              </div>
            </div>
          )}

          {phase === 'playing' && pauseUi === 'counting' && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0d0f14]/60 pointer-events-none">
              <div className="text-[11px] font-mono uppercase tracking-widest text-amber-300 mb-1">
                Get ready
              </div>
              <div className="text-7xl font-black italic text-white tabular-nums">
                {countNum}
              </div>
            </div>
          )}

          {(phase === 'ready' || phase === 'ended') && modal === null && (
            <UtilityBar
              onScores={() => setModal('scores')}
              onArchive={() => setModal('archive')}
              onGuide={() => setModal('guide')}
              sound={{
                label: `Volume ${VOLUME_LABEL[volume]}. Click to change.`,
                icon: volumeIcon(volume),
                onClick: cycleVolume,
              }}
            />
          )}

          {modal === 'guide' && <GuideModal onClose={() => setModal(null)} />}

          {modal === 'archive' && (
            <ArchiveModal onClose={() => setModal(null)} />
          )}

          {modal === 'scores' && (
            <ScoresModal
              username={dailyState?.username ?? ''}
              isPractice={isPractice}
              onClose={() => setModal(null)}
            />
          )}
        </div>
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Game />
  </StrictMode>
);
