import type { VkPlaylist } from '../../shared/types';
import {
  IconCheck,
  IconHeadphones,
  IconPause,
  IconPlay,
  IconPlus,
  IconShare,
  IconTracksCount,
} from './Icons';

interface Props {
  playlist: VkPlaylist;
  isPlaying?: boolean;
  isSaved?: boolean;
  onPlayNow?: (pl: VkPlaylist) => void;
  onToggleSave?: (pl: VkPlaylist) => void;
  onShare?: (pl: VkPlaylist) => void;
}

function formatPlays(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1_000_000) {
    const val = (n / 1_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',');
    return `${val}M`;
  }
  if (n >= 1_000) {
    const val = n >= 100_000 ? String(Math.round(n / 1_000)) : (n / 1_000).toFixed(1).replace(/\.0$/, '').replace('.', ',');
    return `${val}K`;
  }
  return String(n);
}

export function PlaylistCoverOverlay({
  playlist,
  isPlaying = false,
  isSaved = false,
  onPlayNow,
  onToggleSave,
  onShare,
}: Props) {
  const playsText = playlist.plays && playlist.plays > 0 ? formatPlays(playlist.plays) : '';
  const hasCount = playlist.totalCount > 0;
  const hasStats = hasCount || Boolean(playsText);

  return (
    <div className={`vk-pl-overlay ${isPlaying ? 'is-playing' : ''}`}>
      <div className="vk-pl-overlay-actions">
        {onToggleSave && (
          <button
            type="button"
            className={`vk-pl-ov-btn ${isSaved ? 'saved' : ''}`}
            title={isSaved ? 'Удалить из плейлистов' : 'Добавить в плейлисты'}
            aria-label={isSaved ? 'Удалить из плейлистов' : 'Добавить в плейлисты'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSave(playlist);
            }}
          >
            {isSaved ? <IconCheck size={22} /> : <IconPlus size={22} />}
          </button>
        )}

        {onPlayNow && (
          <button
            type="button"
            className="vk-pl-ov-btn play"
            title={isPlaying ? `Пауза «${playlist.title}»` : `Слушать «${playlist.title}»`}
            aria-label={isPlaying ? 'Пауза' : 'Слушать'}
            onClick={(e) => {
              e.stopPropagation();
              onPlayNow(playlist);
            }}
          >
            {isPlaying ? <IconPause size={30} /> : <IconPlay size={34} />}
          </button>
        )}

        {onShare && (
          <button
            type="button"
            className="vk-pl-ov-btn"
            title="Поделиться"
            aria-label="Поделиться"
            onClick={(e) => {
              e.stopPropagation();
              onShare(playlist);
            }}
          >
            <IconShare size={21} />
          </button>
        )}
      </div>

      {hasStats && (
        <div className="vk-pl-overlay-stats">
          {hasCount && (
            <span className="vk-pl-stat">
              <IconTracksCount size={13} />
              <span>{playlist.totalCount}</span>
            </span>
          )}
          {playsText && (
            <span className="vk-pl-stat">
              <IconHeadphones size={13} />
              <span>{playsText}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
