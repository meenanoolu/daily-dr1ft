import type { ReactNode } from 'react';

type IconProps = { size?: number };

type SvgProps = IconProps & { children: ReactNode };

const Svg = ({ size = 16, children }: SvgProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {children}
  </svg>
);

export const PauseIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
    <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
  </Svg>
);

const Speaker = () => (
  <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
);

export const VolumeFullIcon = (p: IconProps) => (
  <Svg {...p}>
    <Speaker />
    <path d="M15.5 9a4 4 0 0 1 0 6" />
    <path d="M18.5 6.5a7.5 7.5 0 0 1 0 11" />
  </Svg>
);

export const VolumeLowIcon = (p: IconProps) => (
  <Svg {...p}>
    <Speaker />
    <path d="M15.5 9a4 4 0 0 1 0 6" />
  </Svg>
);

export const VolumeMutedIcon = (p: IconProps) => (
  <Svg {...p}>
    <Speaker />
    <path d="M16 9.5l5 5M21 9.5l-5 5" />
  </Svg>
);

export const HelpIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.2 9.2a2.9 2.9 0 1 1 4.1 2.6c-.9.4-1.3 1-1.3 1.9v.6" />
    <circle cx="12" cy="18" r="0.6" fill="currentColor" />
  </Svg>
);

export const TrophyIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 4h8v5a4 4 0 0 1-8 0z" />
    <path d="M8 6H5v1.5A3 3 0 0 0 8 10.5M16 6h3v1.5a3 3 0 0 1-3 3" />
    <path d="M12 13v4M9 20h6M10 17h4" />
  </Svg>
);

export const CalendarIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4" y="5.5" width="16" height="14" rx="2" />
    <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
  </Svg>
);

export const CloseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Svg>
);
