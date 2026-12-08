import type { ReactNode } from 'react';

type ModalProps = {
  title: string;
  onClose: () => void;
  children: ReactNode;
};

/** Matte full-stage sheet. It lives inside the scaled 360x560 stage, so it always fits the viewport. */
export const Modal = ({ title, onClose, children }: ModalProps) => (
  <div
    className="absolute inset-0 z-30 flex flex-col bg-[#0d0f14] text-left"
    role="dialog"
    aria-modal="true"
    aria-label={title}
  >
    <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-700 border-l-4 border-l-orange-500 bg-[#141720]">
      <h3 className="text-sm font-black tracking-wider uppercase text-white">
        {title}
      </h3>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="w-7 h-7 rounded-sm border border-zinc-700 text-zinc-200 hover:text-white hover:border-orange-400 cursor-pointer"
      >
        ✕
      </button>
    </div>
    <div className="flex-1 min-h-0 overflow-hidden p-3">{children}</div>
  </div>
);
