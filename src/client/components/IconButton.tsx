import type { ReactNode } from 'react';

type IconButtonProps = {
  label: string;
  onClick: () => void;
  children: ReactNode;
  title?: string;
  /** Drawn inside the scaled stage: 36px so it stays at least 32px on screen. */
  inStage?: boolean;
};

/** Uniform 32x32 rounded control with a clear hover and press state. */
export const IconButton = ({
  label,
  onClick,
  children,
  title,
  inStage = false,
}: IconButtonProps) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={title ?? label}
    className={`inline-flex items-center justify-center ${inStage ? 'w-9 h-9' : 'w-8 h-8'} shrink-0 rounded-lg bg-[#141720] border border-[#2a3142] text-zinc-100 hover:text-white hover:border-orange-400 active:scale-95 transition cursor-pointer`}
  >
    {children}
  </button>
);
