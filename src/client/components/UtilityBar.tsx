import type { ReactNode } from 'react';
import { CalendarIcon, HelpIcon, TrophyIcon } from './Icons';
import { IconButton } from './IconButton';

type UtilityBarProps = {
  onScores: () => void;
  onArchive?: () => void;
  onGuide?: () => void;
  /** Sound control (icon and handler), shown at the right end of the strip. */
  sound?: { label: string; icon: ReactNode; onClick: () => void };
};

type LabelButtonProps = {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  ariaLabel: string;
};

const LabelButton = ({ label, icon, onClick, ariaLabel }: LabelButtonProps) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={ariaLabel}
    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#141720] border border-[#2a3142] text-xs font-bold text-zinc-100 hover:text-white hover:border-orange-400 active:scale-95 transition cursor-pointer"
  >
    {icon}
    {label}
  </button>
);

/** Utility strip shown over the launch and end overlays only, never while driving. */
export const UtilityBar = ({
  onScores,
  onArchive,
  onGuide,
  sound,
}: UtilityBarProps) => (
  <div className="absolute top-0 inset-x-0 z-20 flex items-center gap-1.5 px-2 py-1.5 bg-[#0d0f14]/85 border-b border-[#2a3142]">
    <LabelButton
      label="Scores"
      icon={<TrophyIcon size={15} />}
      ariaLabel="Open scores"
      onClick={onScores}
    />
    {onArchive && (
      <LabelButton
        label="Archive"
        icon={<CalendarIcon size={15} />}
        ariaLabel="Open archive"
        onClick={onArchive}
      />
    )}
    <span className="flex-1" />
    {onGuide && (
      <IconButton label="How to play" onClick={onGuide} inStage>
        <HelpIcon size={17} />
      </IconButton>
    )}
    {sound && (
      <IconButton label={sound.label} onClick={sound.onClick} inStage>
        {sound.icon}
      </IconButton>
    )}
  </div>
);
