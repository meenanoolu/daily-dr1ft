import type { ReactNode } from 'react';
import { HAZARD_ICON } from '../../shared/hazards';
import type { HazardType } from '../../shared/types/game';
import { Modal } from './Modal';

type GuideModalProps = {
  onClose: () => void;
};

type CommandInfo = { command: string; hazard: HazardType; effect: string };

const COMMANDS: CommandInfo[] = [
  {
    command: '!trucks',
    hazard: 'trucks',
    effect: 'Big Rig Convoy: semi-trucks, tighter gaps',
  },
  {
    command: '!fog',
    hazard: 'fog',
    effect: 'Midnight Fog: you only see your headlight cone',
  },
  {
    command: '!ice',
    hazard: 'ice',
    effect: 'Black Ice Drift: slippery steering',
  },
  {
    command: '!cones',
    hazard: 'cones',
    effect: 'Roadwork Chicane: cones and barricades',
  },
  {
    command: '!fast',
    hazard: 'fast',
    effect: 'Speed Trap: faster traffic, police and bikes',
  },
];

type KeyProps = { label: string };

const Key = ({ label }: KeyProps) => (
  <span className="inline-block px-1.5 py-0.5 rounded-sm bg-[#0d0f14] border border-zinc-600 text-[11px] font-mono font-bold text-white tabular-nums">
    {label}
  </span>
);

type SectionProps = { title: string; children: ReactNode };

const Section = ({ title, children }: SectionProps) => (
  <section className="mb-3">
    <h4 className="text-[10px] font-mono uppercase tracking-widest text-orange-400 mb-1.5">
      {title}
    </h4>
    {children}
  </section>
);

export const GuideModal = ({ onClose }: GuideModalProps) => (
  <Modal title="How to play" onClose={onClose}>
    <Section title="Goal">
      <p className="text-xs text-zinc-200 leading-snug">
        Survive 40 seconds across 5 sectors. Slip close to traffic without
        touching it to chain <span className="text-amber-300">DRIFT x2–x5</span>{' '}
        combos. Everyone drives the same road today.
      </p>
    </Section>

    <Section title="Controls">
      <ul className="flex flex-col gap-1.5 text-xs text-zinc-200">
        <li className="flex items-center justify-between gap-2 bg-[#141720] border border-zinc-700 rounded-sm px-2 py-1.5">
          <span>Keyboard</span>
          <span className="flex items-center gap-1">
            <Key label="←" />
            <Key label="→" />
            <span className="text-zinc-400">or</span>
            <Key label="A" />
            <Key label="D" />
          </span>
        </li>
        <li className="flex items-center justify-between gap-2 bg-[#141720] border border-zinc-700 rounded-sm px-2 py-1.5">
          <span>Touch</span>
          <span className="text-zinc-100">Hold left or right side</span>
        </li>
        <li className="flex items-center justify-between gap-2 bg-[#141720] border border-zinc-700 rounded-sm px-2 py-1.5">
          <span>Pause</span>
          <span className="flex items-center gap-1">
            <Key label="P" />
            <span className="text-zinc-400">or</span>
            <Key label="Esc" />
          </span>
        </li>
      </ul>
    </Section>

    <Section title="Sabotage the road: comment on today’s post">
      <ul className="flex flex-col gap-1">
        {COMMANDS.map((item) => (
          <li
            key={item.command}
            className="flex items-center gap-2 bg-[#141720] border border-zinc-700 rounded-sm px-2 py-1"
          >
            <span className="text-base leading-none w-5 text-center">
              {HAZARD_ICON[item.hazard]}
            </span>
            <span className="font-mono text-xs font-bold text-amber-300 w-[58px] shrink-0">
              {item.command}
            </span>
            <span className="text-[11px] text-zinc-200 leading-tight">
              {item.effect}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-zinc-300 mt-1.5 leading-snug">
        The newest three commands become Sectors 3–5 for everyone, with your
        u/name on the HUD.
      </p>
    </Section>
  </Modal>
);
