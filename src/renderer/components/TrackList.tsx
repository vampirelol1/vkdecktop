import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { CustomPlaylist, VkPlaylist, VkTrack } from '../../shared/types';
import { isCoverDecoded, toCachedCoverUrl } from '../utils/coverCache';
import { ArtistLinks } from './ArtistLinks';
import {
  IconCheck,
  IconClose,
  IconDownload,
  IconMinus,
  IconMore,
  IconPause,
  IconPlay,
  IconPlaylistAdd,
  IconPlus,
  IconQueue,
  IconSnippet,
  IconSwap,
  IconTrackNote,
  IconTrash,
} from './Icons';

interface Props {
  tracks: VkTrack[];
  currentKey: string | null;
  isPlaying: boolean;
  onPlay: (tracks: VkTrack[], index: number) => void;
  onOverride: (track: VkTrack) => void;
  onOpenSnippet?: (track: VkTrack) => void;
  onDownload?: (track: VkTrack) => void;
  onAddOrDelete?: (track: VkTrack) => void;
  onContextMenu?: (track: VkTrack, x: number, y: number) => void;
  onArtistClick?: (artistName: string, artistId?: string) => void;
  markReplaced?: boolean;
  libraryKeys?: Set<string>;
  isTrackInLibrary?: (track: VkTrack) => boolean;
  downloadingKeys?: Set<string>;
  mode?: 'library' | 'external' | 'offline';
  customPlaylists?: CustomPlaylist[];
  editableVkPlaylists?: VkPlaylist[];
  onBulkAddToQueue?: (tracks: VkTrack[]) => void;
  onBulkDownload?: (tracks: VkTrack[]) => void;
  onBulkAddOrDelete?: (tracks: VkTrack[], mode: 'library' | 'external' | 'offline') => void;
  onBulkAddToCustomPlaylist?: (plId: string, tracks: VkTrack[]) => void;
  onBulkAddToVkPlaylist?: (pl: VkPlaylist, tracks: VkTrack[]) => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

const VIRTUALIZE_THRESHOLD = 100;
const VIRTUALIZE_OVERSCAN = 14;

export const TrackList = memo(function TrackList({
  tracks,
  currentKey,
  isPlaying,
  onPlay,
  onOverride,
  onOpenSnippet,
  onDownload,
  onAddOrDelete,
  onContextMenu,
  onArtistClick,
  markReplaced = true,
  libraryKeys,
  isTrackInLibrary,
  downloadingKeys,
  mode = 'external',
  customPlaylists = [],
  editableVkPlaylists = [],
  onBulkAddToQueue,
  onBulkDownload,
  onBulkAddOrDelete,
  onBulkAddToCustomPlaylist,
  onBulkAddToVkPlaylist,
}: Props) {
  const [brokenCovers, setBrokenCovers] = useState<Set<string>>(() => new Set());
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [bulkPlMenuOpen, setBulkPlMenuOpen] = useState(false);
  const lastClickedIdxRef = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowStrideRef = useRef<number>(60);
  const hasScrolledRef = useRef(false);
  const shouldVirtualize = tracks.length > VIRTUALIZE_THRESHOLD;
  const [visibleRange, setVisibleRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 60,
  });

  useEffect(() => {
    if (!shouldVirtualize) {
      hasScrolledRef.current = false;
      return;
    }
    const listEl = listRef.current;
    if (!listEl) return;

    let scroller: HTMLElement | null = listEl.closest('.stage') as HTMLElement | null;
    if (!scroller) {
      let cur: HTMLElement | null = listEl.parentElement;
      while (cur) {
        const oy = getComputedStyle(cur).overflowY;
        if (oy === 'auto' || oy === 'scroll') {
          scroller = cur;
          break;
        }
        cur = cur.parentElement;
      }
    }

    const measureAndUpdate = () => {
      const el = listRef.current;
      if (!el) return;
      const firstRow = el.querySelector('.track-row') as HTMLElement | null;
      const gap = parseFloat(getComputedStyle(el).rowGap) || 3;
      const measuredH = firstRow ? firstRow.getBoundingClientRect().height : 0;
      if (measuredH >= 28) {
        rowStrideRef.current = measuredH + gap;
      } else {
        rowStrideRef.current = el.closest('.vkx-app[data-compact="true"]') ? 44 : 60;
      }

      const stride = rowStrideRef.current;
      const listRect = el.getBoundingClientRect();
      const scrollerRect = scroller
        ? scroller.getBoundingClientRect()
        : { top: 0, height: window.innerHeight };
      const offsetAbove = scrollerRect.top - listRect.top;
      const viewportH = scrollerRect.height || window.innerHeight;
      if (offsetAbove > 40) hasScrolledRef.current = true;

      const start = Math.max(
        0,
        Math.min(tracks.length, Math.floor(offsetAbove / stride) - VIRTUALIZE_OVERSCAN)
      );
      const end = Math.max(
        start,
        Math.min(
          tracks.length,
          Math.ceil((offsetAbove + viewportH) / stride) + VIRTUALIZE_OVERSCAN
        )
      );

      setVisibleRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };

    let rafId = 0;
    const scheduleUpdate = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        measureAndUpdate();
      });
    };

    measureAndUpdate();
    const scrollTarget: EventTarget = scroller ?? window;
    scrollTarget.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && scroller) {
      ro = new ResizeObserver(scheduleUpdate);
      ro.observe(scroller);
    }

    const appRoot = listEl.closest('.vkx-app');
    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && appRoot) {
      mo = new MutationObserver(scheduleUpdate);
      mo.observe(appRoot, { attributes: true, attributeFilter: ['data-compact'] });
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      scrollTarget.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [shouldVirtualize, tracks.length]);

  // Clear selection when Escape pressed
  useEffect(() => {
    if (selectedKeys.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedKeys(new Set());
        setBulkPlMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedKeys.size]);

  // Prune selection keys that no longer exist in list
  useEffect(() => {
    if (selectedKeys.size === 0) return;
    const valid = new Set(tracks.map((t) => t.key));
    let changed = false;
    for (const k of selectedKeys) {
      if (!valid.has(k)) {
        changed = true;
        break;
      }
    }
    if (changed) {
      setSelectedKeys((prev) => {
        const next = new Set<string>();
        for (const k of prev) {
          if (valid.has(k)) next.add(k);
        }
        return next;
      });
    }
  }, [tracks, selectedKeys]);

  const selectedTracks = useMemo(
    () => tracks.filter((t) => selectedKeys.has(t.key)),
    [tracks, selectedKeys]
  );

  if (tracks.length === 0) {
    return <div className="empty-state">Список треков пуст</div>;
  }

  const clearSelection = () => {
    setSelectedKeys(new Set());
    setBulkPlMenuOpen(false);
  };

  const startIdx = shouldVirtualize ? Math.min(visibleRange.start, tracks.length) : 0;
  const endIdx = shouldVirtualize ? Math.min(visibleRange.end, tracks.length) : tracks.length;
  const renderedTracks = shouldVirtualize ? tracks.slice(startIdx, endIdx) : tracks;
  const listStyle: CSSProperties | undefined = shouldVirtualize
    ? {
        paddingTop: startIdx * rowStrideRef.current,
        paddingBottom: Math.max(0, (tracks.length - endIdx) * rowStrideRef.current),
      }
    : undefined;

  return (
    <div className="track-list" ref={listRef} style={listStyle}>
      {renderedTracks.map((track, localIdx) => {
        const idx = startIdx + localIdx;
        const animateRow = idx < 18 && (!shouldVirtualize || !hasScrolledRef.current);
        const isCurrent = track.key === currentKey;
        const isSelected = selectedKeys.has(track.key);
        const inLib =
          mode === 'library' ||
          Boolean(isTrackInLibrary ? isTrackInLibrary(track) : libraryKeys?.has(track.key));
        const isDownloading = Boolean(downloadingKeys?.has(track.key));
        const rawImgUrl = track.thumbUrl || track.coverUrl;
        const imgUrl = toCachedCoverUrl(rawImgUrl);
        const showCover = Boolean(imgUrl && !brokenCovers.has(imgUrl));
        const rowStyle = animateRow ? ({ '--row-i': idx } as CSSProperties) : undefined;
        return (
          <div
            key={`${track.key}-${idx}`}
            style={rowStyle}
            draggable={!track.isRadio && !track.localPath}
            onDragStart={(e) => {
              if (track.isRadio || track.localPath) return;
              try {
                e.dataTransfer.setData('application/x-vexa-track', JSON.stringify(track));
                e.dataTransfer.effectAllowed = 'copy';
                setDraggingKey(track.key);
              } catch {
                // Ignore drag errors
              }
            }}
            onDragEnd={() => setDraggingKey(null)}
            className={`track-row ${animateRow ? 'row-anim' : ''} ${isCurrent ? 'active' : ''} ${isSelected ? 'selected' : ''} ${track.isRestricted ? 'restricted' : ''} ${draggingKey === track.key ? 'dragging-track' : ''}`}
            onClick={(e) => {
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                setSelectedKeys((prev) => {
                  const next = new Set(prev);
                  if (next.has(track.key)) next.delete(track.key);
                  else next.add(track.key);
                  return next;
                });
                lastClickedIdxRef.current = idx;
                return;
              }
              if (e.shiftKey && lastClickedIdxRef.current !== null) {
                e.preventDefault();
                const start = Math.min(lastClickedIdxRef.current, idx);
                const end = Math.max(lastClickedIdxRef.current, idx);
                setSelectedKeys((prev) => {
                  const next = new Set(prev);
                  for (let i = start; i <= end; i++) {
                    if (tracks[i]) next.add(tracks[i].key);
                  }
                  return next;
                });
                return;
              }
              lastClickedIdxRef.current = idx;
              if (selectedKeys.size > 0) {
                clearSelection();
              }
              onPlay(tracks, idx);
            }}
            onContextMenu={(e) => {
              if (!onContextMenu) return;
              e.preventDefault();
              onContextMenu(track, e.clientX, e.clientY);
            }}
          >
            <div className="tr-index">
              {isSelected ? (
                <span className="tr-select-check" aria-hidden="true"><IconCheck size={13} /></span>
              ) : isCurrent && isPlaying ? (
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
                  className={`tr-cover ${isCoverDecoded(imgUrl) ? 'tr-cover-ready' : ''}`}
                  src={imgUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  onLoad={(e) => e.currentTarget.classList.add('tr-cover-ready')}
                  onError={() =>
                    setBrokenCovers((prev) => {
                      const next = new Set(prev);
                      next.add(imgUrl);
                      return next;
                    })
                  }
                />
              ) : (
                <div className="tr-cover tr-cover-empty"><IconTrackNote size={21} /></div>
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
                {track.isExplicit && (
                  <span className="explicit-badge" title="Ненормативная лексика">E</span>
                )}
                {markReplaced && track.isReplaced && (
                  <span className="replaced-pill" title="Подменён FckCensor VK">⇄</span>
                )}
                {track.isRestricted && (
                  <span className="restricted-pill" title="Недоступен в VK — можно подменить через ⇄">!</span>
                )}
              </div>
              <div className="tr-artist">
                {onArtistClick ? (
                  <ArtistLinks
                    track={track}
                    linkClassName="tr-artist-link"
                    sepClassName="tr-artist-sep"
                    onArtistClick={onArtistClick}
                  />
                ) : (
                  track.artist
                )}
              </div>
            </div>

            <div className="tr-actions" onClick={(e) => e.stopPropagation()}>
              {onOpenSnippet && !track.isRadio && (
                <button
                  className="tr-action-btn"
                  title="Открыть сниппет"
                  onClick={() => onOpenSnippet(track)}
                >
                  <IconSnippet size={15} />
                </button>
              )}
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
              {onContextMenu && (
                <button
                  className="tr-action-btn tr-more-btn"
                  title="Ещё"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    onContextMenu(track, rect.right, rect.bottom + 6);
                  }}
                >
                  <IconMore size={15} />
                </button>
              )}
            </div>

            <div className="tr-duration">{formatDuration(track.duration)}</div>
          </div>
        );
      })}

      {/* #7 Floating Bulk Action Bar */}
      {selectedTracks.length > 0 && (
        <div className="bulk-action-bar" role="toolbar" aria-label="Действия с выбранными треками">
          <span className="bulk-count">Выбрано: {selectedTracks.length}</span>

          {onBulkAddToQueue && (
            <button
              type="button"
              className="bulk-btn"
              onClick={() => {
                onBulkAddToQueue(selectedTracks);
                clearSelection();
              }}
            >
              <IconQueue size={14} /> В очередь
            </button>
          )}

          {(customPlaylists.length > 0 || editableVkPlaylists.length > 0) &&
            (onBulkAddToCustomPlaylist || onBulkAddToVkPlaylist) && (
              <div className="bulk-pl-wrap">
                <button
                  type="button"
                  className="bulk-btn"
                  onClick={() => setBulkPlMenuOpen((v) => !v)}
                >
                  <IconPlaylistAdd size={14} /> В плейлист ▾
                </button>
                {bulkPlMenuOpen && (
                  <div className="bulk-pl-pop">
                    {editableVkPlaylists.map((pl) => (
                      <button
                        key={`vk-${pl.key}`}
                        type="button"
                        className="bulk-pl-item"
                        onClick={() => {
                          onBulkAddToVkPlaylist?.(pl, selectedTracks);
                          clearSelection();
                        }}
                      >
                        <span className="vk-ctx-badge">VK</span>
                        <span>{pl.title}</span>
                      </button>
                    ))}
                    {customPlaylists.map((cp) => (
                      <button
                        key={`cp-${cp.id}`}
                        type="button"
                        className="bulk-pl-item"
                        onClick={() => {
                          onBulkAddToCustomPlaylist?.(cp.id, selectedTracks);
                          clearSelection();
                        }}
                      >
                        <span>{cp.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

          {onBulkDownload && mode !== 'offline' && (
            <button
              type="button"
              className="bulk-btn"
              onClick={() => {
                onBulkDownload(selectedTracks);
                clearSelection();
              }}
            >
              <IconDownload size={14} /> Скачать
            </button>
          )}

          {onBulkAddOrDelete && (
            <button
              type="button"
              className={`bulk-btn ${mode === 'library' || mode === 'offline' ? 'danger' : ''}`}
              onClick={() => {
                onBulkAddOrDelete(selectedTracks, mode);
                clearSelection();
              }}
            >
              {mode === 'offline'
                ? 'Удалить файлы'
                : mode === 'library'
                ? 'Удалить из Моей'
                : 'В Мою музыку'}
            </button>
          )}

          <button type="button" className="bulk-close" title="Сбросить выделение (Esc)" onClick={clearSelection}>
            <IconClose size={14} />
          </button>
        </div>
      )}
    </div>
  );
});
