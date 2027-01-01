interface IconProps {
  size?: number;
  className?: string;
}

const p = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
});

export const IconMusic = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </svg>
);

export const IconTrackNote = ({ size = 20, className }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M9.5 17.5V6.2c0-.7.5-1.3 1.2-1.4l7.8-1.4c.8-.15 1.5.45 1.5 1.25V15.5" />
    <path d="M9.5 9.6 20 7.7" />
    <ellipse cx="6.75" cy="17.75" rx="2.75" ry="2.15" transform="rotate(-14 6.75 17.75)" />
    <ellipse cx="17.25" cy="15.75" rx="2.75" ry="2.15" transform="rotate(-14 17.25 15.75)" />
  </svg>
);

export const IconPlaylists = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M4 6h16M4 12h10M4 18h7" />
    <circle cx="17" cy="16" r="3" />
  </svg>
);

export const IconSearch = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);

export const IconSparkles = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M12 3l1.9 4.8L19 9.5l-4.2 3.2L16.2 18 12 15.2 7.8 18l1.4-5.3L5 9.5l5.1-1.7L12 3z" />
  </svg>
);

export const IconFlame = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M12 3c.5 3-2 4.5-2 7a2 2 0 0 0 4 0c0-1.2-.5-2-1-3 3 1.5 5 4.5 5 7.5a6 6 0 1 1-12 0c0-3.5 3-7 6-11.5z" />
  </svg>
);

export const IconDownload = ({ size = 17 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 21h14" />
  </svg>
);

export const IconShield = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M12 3l8 3.5v6c0 4.8-3.4 8-8 9.5-4.6-1.5-8-4.7-8-9.5v-6L12 3z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

export const IconPalette = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="9" cy="9.5" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="14.5" cy="9" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="8.5" cy="14.5" r="1.1" fill="currentColor" stroke="none" />
  </svg>
);

export const IconDiscord = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </svg>
);

export const IconSettings = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export const IconPlay = ({ size = 18 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M8 5v14l11-7z" />
  </svg>
);

export const IconPause = ({ size = 18 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <rect x="6" y="5" width="4.5" height="14" rx="1.2" />
    <rect x="13.5" y="5" width="4.5" height="14" rx="1.2" />
  </svg>
);

export const IconPrev = ({ size = 18 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" />
  </svg>
);

export const IconNext = ({ size = 18 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" />
  </svg>
);

export const IconShuffle = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <polyline points="16 3 21 3 21 8" />
    <line x1="4" y1="20" x2="21" y2="3" />
    <polyline points="21 16 21 21 16 21" />
    <line x1="15" y1="15" x2="21" y2="21" />
    <line x1="4" y1="4" x2="9" y2="9" />
  </svg>
);

export const IconRepeat = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <polyline points="17 1 21 5 17 9" />
    <path d="M3 11V9a4 4 0 0 1 4-4h14" />
    <polyline points="7 23 3 19 7 15" />
    <path d="M21 13v2a4 4 0 0 1-4 4H3" />
  </svg>
);

export const IconVolume = ({ size = 17 }: IconProps) => (
  <svg {...p(size)}>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
  </svg>
);

export const IconMute = ({ size = 17 }: IconProps) => (
  <svg {...p(size)}>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <line x1="23" y1="9" x2="17" y2="15" />
    <line x1="17" y1="9" x2="23" y2="15" />
  </svg>
);

export const IconSliders = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <line x1="4" y1="21" x2="4" y2="14" />
    <line x1="4" y1="10" x2="4" y2="3" />
    <line x1="12" y1="21" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12" y2="3" />
    <line x1="20" y1="21" x2="20" y2="16" />
    <line x1="20" y1="12" x2="20" y2="3" />
    <line x1="1" y1="14" x2="7" y2="14" />
    <line x1="9" y1="8" x2="15" y2="8" />
    <line x1="17" y1="16" x2="23" y2="16" />
  </svg>
);

export const IconMoon = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
  </svg>
);

export const IconMaximize = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <polyline points="15 3 21 3 21 9" />
    <polyline points="9 21 3 21 3 15" />
    <line x1="21" y1="3" x2="14" y2="10" />
    <line x1="3" y1="21" x2="10" y2="14" />
  </svg>
);

export const IconLyrics = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M4 6h16M4 12h12M4 18h8" />
  </svg>
);

export const IconQueue = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <line x1="8" y1="6" x2="21" y2="6" />
    <line x1="8" y1="12" x2="21" y2="12" />
    <line x1="8" y1="18" x2="21" y2="18" />
    <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
    <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
  </svg>
);

export const IconSwap = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <path d="m16 3 4 4-4 4" />
    <path d="M20 7H4" />
    <path d="m8 21-4-4 4-4" />
    <path d="M4 17h16" />
  </svg>
);

export const IconTrash = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14H6L5 6" />
    <path d="M10 11v6M14 11v6" />
  </svg>
);

export const IconRefresh = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
    <path d="M21 3v5h-5" />
  </svg>
);

export const IconPlus = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const IconMinus = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M5 12h14" />
  </svg>
);

export const IconChevronLeft = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <path d="m15 18-6-6 6-6" />
  </svg>
);

export const IconChevronRight = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <path d="m9 18 6-6-6-6" />
  </svg>
);

export const IconClose = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
);

export const IconQr = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <rect x="3" y="3" width="7" height="7" rx="1" />
    <rect x="14" y="3" width="7" height="7" rx="1" />
    <rect x="3" y="14" width="7" height="7" rx="1" />
    <path d="M14 14h3v3h-3zM20 14v3M14 20h7" />
  </svg>
);

export const IconFolder = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);

export const IconLogOut = ({ size = 14 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" y1="12" x2="9" y2="12" />
  </svg>
);

export const IconHistory = ({ size = 17 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
    <path d="M12 7v5l3 2" />
  </svg>
);

export const IconPin = ({ size = 14 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M12 17v5" />
    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
  </svg>
);

export const IconCopy = ({ size = 14 }: IconProps) => (
  <svg {...p(size)}>
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const IconArrowUp = ({ size = 13 }: IconProps) => (
  <svg {...p(size)}>
    <path d="m18 15-6-6-6 6" />
  </svg>
);

export const IconArrowDown = ({ size = 13 }: IconProps) => (
  <svg {...p(size)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const IconCheck = ({ size = 14 }: IconProps) => (
  <svg {...p(size)}>
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

export const IconQueueNext = ({ size = 14 }: IconProps) => (
  <svg {...p(size)}>
    <line x1="8" y1="6" x2="21" y2="6" />
    <line x1="8" y1="12" x2="17" y2="12" />
    <line x1="8" y1="18" x2="14" y2="18" />
    <polyline points="16 14 20 18 16 22" />
  </svg>
);

export const IconBarChart = ({ size = 17 }: IconProps) => (
  <svg {...p(size)}>
    <line x1="6" y1="20" x2="6" y2="14" />
    <line x1="12" y1="20" x2="12" y2="4" />
    <line x1="18" y1="20" x2="18" y2="10" />
  </svg>
);

export const IconMiniPlayer = ({ size = 14 }: IconProps) => (
  <svg {...p(size)}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <rect x="11" y="11" width="8" height="7" rx="1" fill="currentColor" stroke="none" opacity="0.85" />
  </svg>
);

export const IconHome = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.5" />
  </svg>
);

export const IconWave = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M3 12h2l2.5-6 3 12 3-9 2.5 5 2-2h3" />
  </svg>
);

export const IconMore = ({ size = 16 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <circle cx="12" cy="5" r="2" />
    <circle cx="12" cy="12" r="2" />
    <circle cx="12" cy="19" r="2" />
  </svg>
);

export const IconWand = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <path d="m15 4-1 1 5 5 1-1-5-5Z" />
    <path d="m14 5-10 10 5 5 10-10-5-5Z" />
    <path d="M6 3v2M5 4h2M20 14v2M19 15h2" />
  </svg>
);

export const IconHeart = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
  </svg>
);

export const IconHeartFilled = ({ size = 15 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
  </svg>
);

export const IconRadio = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <circle cx="12" cy="12" r="2" />
    <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
  </svg>
);

export const IconDisc = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="2.5" />
  </svg>
);

export const IconUpload = ({ size = 28 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);

export const IconUser = ({ size = 18 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
);

export const IconFolderPlus = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <path d="M12 11v6M9 14h6" />
  </svg>
);

export const IconShare = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" opacity="0" />
    <path d="M14 5l6 6-6 6" />
    <path d="M4 19v-2a6 6 0 0 1 6-6h10" />
  </svg>
);

export const IconThumbDown = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3z" />
    <path d="M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17" />
  </svg>
);

export const IconLink = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const IconPlaylistAdd = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M3 6h12" />
    <path d="M3 12h12" />
    <path d="M3 18h8" />
    <path d="M18 14v6M15 17h6" />
  </svg>
);

export const IconChevronDown = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const IconFilm = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <rect x="2" y="4" width="20" height="16" rx="2.5" />
    <line x1="7" y1="4" x2="7" y2="20" />
    <line x1="17" y1="4" x2="17" y2="20" />
    <line x1="2" y1="12" x2="22" y2="12" />
  </svg>
);

export const IconStar = ({ size = 16 }: IconProps) => (
  <svg {...p(size)}>
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
);

export const IconStarFilled = ({ size = 16 }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
);

export const IconExternalLink = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    <polyline points="15 3 21 3 21 9" />
    <line x1="10" y1="14" x2="21" y2="3" />
  </svg>
);

export const IconSnippet = ({ size = 15 }: IconProps) => (
  <svg {...p(size)}>
    <rect x="3" y="5" width="11" height="14" rx="3" />
    <path d="M14 6.5l5.2 1.4a2.5 2.5 0 0 1 1.7 3.1l-2.3 7.8a2.5 2.5 0 0 1-3.1 1.7l-1.5-.4" />
  </svg>
);

export const IconHeadphones = ({ size = 14 }: IconProps) => (
  <svg {...p(size)}>
    <path d="M3 14v-2a9 9 0 0 1 18 0v2" />
    <path d="M21 15a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3v5z" />
    <path d="M3 15a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3v5z" />
  </svg>
);

export const IconTracksCount = ({ size = 14 }: IconProps) => (
  <svg {...p(size)}>
    <line x1="4" y1="6" x2="20" y2="6" />
    <line x1="4" y1="12" x2="15" y2="12" />
    <line x1="4" y1="18" x2="11" y2="18" />
  </svg>
);
