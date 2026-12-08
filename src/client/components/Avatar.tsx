import { useState } from 'react';

type AvatarProps = {
  username: string;
  /** Snoovatar image URL, or null when the player has none. */
  url: string | null;
  size?: number;
};

/** Miniature Snoovatar. Falls back to a matte initial-letter badge if there is no image or it fails to load. */
export const Avatar = ({ username, url, size = 18 }: AvatarProps) => {
  const [failed, setFailed] = useState(false);
  const initial = username.charAt(0).toUpperCase() || '?';

  if (url && !failed) {
    return (
      <img
        src={url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`shrink-0 ${size >= 48 ? 'rounded-full' : 'rounded-md'} bg-[#0d0f14] border border-zinc-700 object-cover object-top`}
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <span
      aria-hidden
      className={`shrink-0 inline-flex items-center justify-center ${size >= 48 ? 'rounded-full' : 'rounded-md'} bg-[#0d0f14] border border-zinc-700 text-zinc-200 font-black`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.55)),
      }}
    >
      {initial}
    </span>
  );
};
