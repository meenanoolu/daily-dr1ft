import { MEDAL_LABEL } from '../../shared/medals';
import type { MedalTier } from '../../shared/medals';

type MedalBadgeProps = {
  tier: MedalTier | null;
};

const TIER_STYLE: Record<MedalTier, string> = {
  bronze: 'border-[#cd7f32] text-[#e0a15a] bg-[#cd7f32]/10',
  silver: 'border-slate-300 text-slate-100 bg-slate-300/10',
  gold: 'border-yellow-400 text-yellow-300 bg-yellow-400/10',
  apex: 'border-orange-500 text-black bg-orange-500',
};

/** Flat matte medal chip: a coloured square and the tier name. */
export const MedalBadge = ({ tier }: MedalBadgeProps) => (
  <span
    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm border text-[11px] font-black uppercase tracking-wider ${
      tier ? TIER_STYLE[tier] : 'border-zinc-700 text-zinc-300 bg-[#141720]'
    }`}
  >
    <span
      aria-hidden
      className={`w-2 h-2 rounded-[1px] ${
        tier === 'bronze'
          ? 'bg-[#cd7f32]'
          : tier === 'silver'
            ? 'bg-slate-300'
            : tier === 'gold'
              ? 'bg-yellow-400'
              : tier === 'apex'
                ? 'bg-black'
                : 'bg-zinc-600'
      }`}
    />
    {tier ? MEDAL_LABEL[tier] : 'No medal'}
  </span>
);
