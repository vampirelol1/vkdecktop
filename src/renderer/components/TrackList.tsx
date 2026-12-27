import { useState, type CSSProperties } from 'react';
import type { VkTrack } from '../../shared/types';
import {
  IconCheck,
  IconDownload,
  IconMinus,
  IconMusic,
  IconPause,
  IconPlay,
  IconPlus,
  IconSwap,
  IconTrash,
} from './Icons';

interface Props {
  tracks: VkTrack[];
  currentKey: string | null;
  isPlaying: boolean;
  onPlay: (tracks: VkTrack[], index: number) => void;
  onOverride: (track: VkTrack) => void;
  onDownload?: (track: VkTrack) => void;
  onAddOrDelete?: (track: VkTrack) => void;
  onContextMenu?: (track: VkTrack, x: number, y: number) => void;
  onArtistClick?: (artistName: string, artistId?: string) => void;
  markReplaced?: boolean;
  libraryKeys?: Set<string>;
  downloadingKeys?: Set<string>;
  mode?: 'library' | 'external' | 'offline';
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function TrackList({
  tracks,
  currentKey,
  isPlaying,
  onPlay,
  onOverride,
  onDownload,
  onAddOrDelete,
  onContextMenu,
  onArtistClick,
  markReplaced = true,
  libraryKeys,
  downloadingKeys,
  mode = 'external',
}: Props) {
  const [brokenCovers, setBrokenCovers] = useState<Set<string>>(() => new Set());

  if (tracks.length === 0) {
    return <div className="empty-state">Список треков пуст</div>;
  }

  return (
    <div className="track-list">
      {tracks.map((track, idx) => {
        const isCurrent = track.key === currentKey;
        const inLib = mode === 'library' || Boolean(libraryKeys?.has(track.key));
        const isDownloading = Boolean(downloadingKeys?.has(track.key));
        const showCover = Boolean(track.coverUrl && !brokenCovers.has(track.coverUrl));
        const rowStyle = idx < 18 ? ({ '--row-i': idx } as CSSProperties) : undefined;
        return (
          <div
            key={`${track.key}-${idx}`}
            style={rowStyle}
            className={`track-row ${idx < 18 ? 'row-anim' : ''} ${isCurrent ? 'active' : ''} ${track.isRestricted ? 'restricted' : ''}`}
            onClick={() => onPlay(tracks, idx)}
            onContextMenu={(e) => {
              if (!onContextMenu) return;
              e.preventDefault();
              onContextMenu(track, e.clientX, e.clientY);
            }}
          >
            <div className="tr-index">
              {isCurrent && isPlaying ? (
                <div className="eq-bars" aria-hidden="true">
                  <span /><span /><span />
                </div>
              ) : (
                <span className="tr-num">{idx + 1}</span>
              )}
            </div>

            <div className="tr-cover-wrap">
              {showCover ? (
                <img
                  className="tr-cover"
                  src={track.coverUrl}
                  alt=""
                  loading="lazy"
                  onError={() =>
                    setBrokenCovers((prev) => {
                      const next = new Set(prev);
                      next.add(track.coverUrl);
                      return next;
                    })
                  }
                />
              ) : (
                <div className="tr-cover tr-cover-empty"><IconMusic size={17} /></div>
              )}
              <div className="tr-cover-overlay">
                {isCurrent && isPlaying ? <IconPause size={15} /> : <IconPlay size={15} />}
              </div>
            </div>

            <div className="tr-meta">
              <div className="tr-title-line">
                <span className="tr-title">
                  {track.title}
                  {track.subtitle ? <span className="tr-subtitle"> ({track.subtitle})</span> : null}
                </span>
                {markReplaced && track.isReplaced && (
                  <span className="replaced-pill" title="Подменён FckCensor VK">⇄</span>
                )}
                {track.isRestricted && (
                  <span className="restricted-pill" title="Недоступен в VK — можно подменить через ⇄">!</span>
                )}
              </div>
              <div className="tr-artist">
                {onArtistClick ? (
                  track.artists && track.artists.length > 0 ? (
                    track.artists.map((a, ai) => (
                      <span key={`${a.name}-${ai}`}>
                        {ai > 0 && <span className="tr-artist-sep">, </span>}
                        <button
                          className="tr-artist-link"
                          onClick={(e) => {
                            e.stopPropagation();
                            onArtistClick(a.name, a.id);
                          }}
                        >
                          {a.name}
                        </button>
                      </span>
                    ))
                  ) : (
                    track.artist.split(/\s*,\s*/).map((name, ai) => (
                      <span key={`${name}-${ai}`}>
                        {ai > 0 && <span className="tr-artist-sep">, </span>}
                        <button
                          className="tr-artist-link"
                          onClick={(e) => {
                            e.stopPropagation();
                            onArtistClick(name.trim());
                          }}
                        >
                          {name.trim()}
                        </button>
                      </span>
                    ))
                  )
                ) : (
                  track.artist
                )}
              </div>
            </div>

            <div className="tr-actions" onClick={(e) => e.stopPropagation()}>
              {mode !== 'offline' && (
                <button
                  className="tr-action-btn"
                  title="Подменить трек / обложку (FckCensor)"
                  onClick={() => onOverride(track)}
                >
                  <IconSwap size={14} />
                </button>
              )}
              {onDownload && mode !== 'offline' && (
                <button
                  className="tr-action-btn"
                  disabled={isDownloading}
                  title={isDownloading ? 'Скачивание...' : 'Скачать на ПК (офлайн)'}
                  onClick={() => onDownload(track)}
                >
                  {isDownloading ? <div className="spinner spinner-xs" /> : <IconDownload size={14} />}
                </button>
              )}
              {onAddOrDelete && (
                <button
                  className="tr-action-btn"
                  title={
                    mode === 'offline'
                      ? 'Удалить файл с ПК'
                      : mode === 'library'
                      ? 'Удалить из моей музыки'
                      : inLib
                      ? 'Уже в вашей музыке'
                      : 'Добавить в мою музыку'
                  }
                  onClick={() => onAddOrDelete(track)}
                >
                  {mode === 'offline' ? (
                    <IconTrash size={14} />
                  ) : mode === 'library' ? (
                    <IconMinus size={14} />
                  ) : inLib ? (
                    <IconCheck size={14} />
                  ) : (
                    <IconPlus size={14} />
                  )}
                </button>
              )}
            </div>

            <div className="tr-duration">{formatDuration(track.duration)}</div>
          </div>
        );
      })}
    </div>
  );
}
