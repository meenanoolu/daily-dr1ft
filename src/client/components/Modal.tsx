import type { ReactNode } from 'react';
import { CloseIcon } from './Icons';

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
    <div className="flex items-center justify-between pl-3 pr-2 py-2 border-b border-[#2a3142] border-l-4 border-l-orange-500 bg-[#141720]">
      <h3 className="text-sm font-black tracking-wider uppercase text-white">
        {title}
      </h3>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#0d0f14] border border-[#2a3142] text-zinc-200 hover:text-white hover:border-orange-400 active:scale-95 transition cursor-pointer"
      >
        <CloseIcon size={18} />
      </button>
    </div>
    <div className="flex-1 min-h-0 overflow-hidden p-3">{children}</div>
  </div>
);
