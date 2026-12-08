type UtilityBarProps = {
  onScores: () => void;
  onArchive?: () => void;
  onGuide?: () => void;
};

type BarButtonProps = { label: string; onClick: () => void; ariaLabel: string };

const BarButton = ({ label, onClick, ariaLabel }: BarButtonProps) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={ariaLabel}
    className="px-2 h-6 rounded-sm bg-[#141720] border border-zinc-700 text-[11px] font-bold text-zinc-100 hover:border-orange-400 hover:text-white cursor-pointer"
  >
    {label}
  </button>
);

/** Compact top bar shown over the launch and end overlays only, never while driving. */
export const UtilityBar = ({
  onScores,
  onArchive,
  onGuide,
}: UtilityBarProps) => (
  <div className="absolute top-2 left-2 right-2 z-20 flex items-center gap-1.5">
    <BarButton label="🏆 Scores" ariaLabel="Open scores" onClick={onScores} />
    {onArchive && (
      <BarButton
        label="📅 Archive"
        ariaLabel="Open archive"
        onClick={onArchive}
      />
    )}
    <span className="flex-1" />
    {onGuide && (
      <BarButton label="?" ariaLabel="How to play" onClick={onGuide} />
    )}
  </div>
);
