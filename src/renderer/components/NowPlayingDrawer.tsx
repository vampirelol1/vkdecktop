import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { VkLyricsResult, VkTrack } from '../../shared/types';
import { findActiveLyricIndex, isInstrumentalGap } from '../utils/lyricsHelper';
import { usePlaybackTime, type TimeSubscribeFn } from '../player/useAudioEngine';
import { toCachedCoverUrl } from '../utils/coverCache';
import { ArtistLinks, splitTrackArtists } from './ArtistLinks';
import { SmoothCover } from './SmoothCover';
import {
  IconArrowDown,
  IconArrowUp,
  IconClose,
  IconCopy,
  IconHeart,
  IconHeartFilled,
  IconTrackNote,
  IconTrash,
  IconUser,
} from './Icons';

export type DrawerTab = 'now' | 'lyrics' | 'queue' | null;

const artistPhotoCache = new Map<string, string>();
const TAB_ORDER: Record<Exclude<DrawerTab, null>, number> = { now: 0, lyrics: 1, queue: 2 };

interface Props {
  openTab: DrawerTab;
  currentTrack: VkTrack | null;
  subscribeTime: TimeSubscribeFn;
  getPlaybackTime: () => { currentTime: number; duration: number };
  lyrics: VkLyricsResult | null;
  lyricsLoading: boolean;
  lyricOffsetMs?: number;
  onCopyLyrics: () => void;
  queue: VkTrack[];
  currentIndex: number;
  onSeek: (ratio: number) => void;
  duration: number;
  isInLibrary: boolean;
  onToggleLike: () => void;
  autoplaySimilar: boolean;
  onToggleAutoplaySimilar: () => void;
  onArtistClick: (name: string, id?: string) => void;
  onOpenAlbum: (track: VkTrack) => void;
  onPlayFromQueue: (tracks: VkTrack[], idx: number) => void;
  onRemoveFromQueue: (idx: number) => void;
  onMoveQueueItem: (from: number, to: number) => void;
  onClearQueue: () => void;
  onTabChange: (tab: Exclude<DrawerTab, null>) => void;
  onClose: () => void;
}

export function NowPlayingDrawer({
  openTab,
  currentTrack,
  subscribeTime,
  getPlaybackTime,
  lyrics,
  lyricsLoading,
  lyricOffsetMs = 0,
  onCopyLyrics,
  queue,
  currentIndex,
  duration,
  onSeek,
  isInLibrary,
  onToggleLike,
  autoplaySimilar,
  onToggleAutoplaySimilar,
  onArtistClick,
  onOpenAlbum,
  onPlayFromQueue,
  onRemoveFromQueue,
  onMoveQueueItem,
  onClearQueue,
  onTabChange,
  onClose,
}: Props) {
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const activeQueueItemRef = useRef<HTMLDivElement | null>(null);
  const queueToolbarRef = useRef<HTMLDivElement | null>(null);
  const wasQueueTabRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const autoScrollPausedRef = useRef(false);
  const pauseTimerRef = useRef<number | null>(null);
  const [showJumpBtn, setShowJumpBtn] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [artistPhoto, setArtistPhoto] = useState<string>('');
  const [mounted, setMounted] = useState(Boolean(openTab));
  const [visible, setVisible] = useState(Boolean(openTab));
  const [tabDir, setTabDir] = useState<'none' | 'forward' | 'back'>('none');
  const [pillStyle, setPillStyle] = useState<{ left: number; width: number } | null>(null);
  const lastTabRef = useRef<Exclude<DrawerTab, null>>(openTab ?? 'now');
  const prevTabRef = useRef<Exclude<DrawerTab, null>>(openTab ?? 'now');
  const closeTimerRef = useRef<number | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const tabBtnRefs = useRef<Record<Exclude<DrawerTab, null>, HTMLButtonElement | null>>({
    now: null,
    lyrics: null,
    queue: null,
  });

  const activeTab: Exclude<DrawerTab, null> = openTab ?? lastTabRef.current;

  useEffect(() => {
    const cancelPending = () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (raf1Ref.current !== null) {
        window.cancelAnimationFrame(raf1Ref.current);
        raf1Ref.current = null;
      }
      if (raf2Ref.current !== null) {
        window.cancelAnimationFrame(raf2Ref.current);
        raf2Ref.current = null;
      }
    };

    cancelPending();
    if (openTab) {
      if (mounted && visible && openTab !== prevTabRef.current) {
        setTabDir(TAB_ORDER[openTab] >= TAB_ORDER[prevTabRef.current] ? 'forward' : 'back');
      } else {
        setTabDir('none');
      }
      prevTabRef.current = openTab;
      lastTabRef.current = openTab;
      setMounted(true);
      raf1Ref.current = window.requestAnimationFrame(() => {
        raf1Ref.current = null;
        raf2Ref.current = window.requestAnimationFrame(() => {
          raf2Ref.current = null;
          setVisible(true);
        });
      });
    } else if (mounted) {
      setVisible(false);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setMounted(false);
      }, 270);
    }

    return cancelPending;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTab]);

  useLayoutEffect(() => {
    if (!mounted) return;
    const btn = tabBtnRefs.current[activeTab];
    if (btn) {
      setPillStyle({ left: btn.offsetLeft, width: btn.offsetWidth });
    }
  }, [mounted, activeTab, queue.length]);

  const isSynced = Boolean(lyrics && lyrics.timestamps.length >= 2);
  const currentTime = usePlaybackTime(subscribeTime, getPlaybackTime, openTab === 'lyrics', 100);
  const currentMs = currentTime * 1000;
  const activeLine = isSynced && lyrics ? findActiveLyricIndex(lyrics.timestamps, currentMs, lyricOffsetMs) : -1;
  const showGap = isSynced && lyrics ? isInstrumentalGap(lyrics.timestamps, activeLine, currentMs, lyricOffsetMs) : false;

  const primaryArtist = currentTrack ? (splitTrackArtists(currentTrack)[0] ?? { name: currentTrack.artist }) : null;

  useEffect(() => {
    if (!openTab) return;
    if (openTab !== 'now' || !primaryArtist?.name) {
      setArtistPhoto('');
      return;
    }
    const key = primaryArtist.name.toLowerCase();
    const cached = artistPhotoCache.get(key);
    if (cached !== undefined) {
      setArtistPhoto(cached);
      return;
    }
    let cancelled = false;
    setArtistPhoto('');
    void window.vkDesktop
      .searchArtists(primaryArtist.name)
      .then((list) => {
        if (cancelled) return;
        const hit =
          list.find((a) => a.name.toLowerCase() === key) ??
          list[0];
        const url = hit?.photoUrl || '';
        artistPhotoCache.set(key, url);
        setArtistPhoto(url);
      })
      .catch(() => {
        if (!cancelled) setArtistPhoto('');
      });
    return () => {
      cancelled = true;
    };
  }, [openTab, primaryArtist?.name]);

  const scrollActiveLine = (behavior: ScrollBehavior = 'smooth') => {
    const box = scrollContainerRef.current;
    const line = activeLineRef.current;
    if (!box || !line) return;
    const boxRect = box.getBoundingClientRect();
    const lineRect = line.getBoundingClientRect();
    const target = box.scrollTop + (lineRect.top - boxRect.top) - box.clientHeight / 2 + lineRect.height / 2;
    box.scrollTo({ top: Math.max(0, target), behavior });
  };

  useEffect(() => {
    if (openTab === 'lyrics' && activeLine >= 0 && !autoScrollPausedRef.current) {
      scrollActiveLine('smooth');
    }
  }, [openTab, activeLine]);

  useEffect(() => {
    const inQueue = openTab === 'queue' && mounted;
    if (!inQueue) {
      wasQueueTabRef.current = false;
      return;
    }
    const justOpened = !wasQueueTabRef.current;
    wasQueueTabRef.current = true;
    const raf = window.requestAnimationFrame(() => {
      const box = scrollContainerRef.current;
      const item = activeQueueItemRef.current;
      if (!box || !item) return;
      const toolbarOffset = queueToolbarRef.current ? queueToolbarRef.current.offsetHeight + 8 : 0;
      const targetTop = Math.max(
        0,
        box.scrollTop + (item.getBoundingClientRect().top - box.getBoundingClientRect().top) - toolbarOffset
      );
      box.scrollTo({ top: targetTop, behavior: justOpened ? 'auto' : 'smooth' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [openTab, mounted, currentIndex, queue.length]);

  useEffect(() => {
    autoScrollPausedRef.current = false;
    setShowJumpBtn(false);
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
  }, [currentTrack?.key]);

  useEffect(() => {
    return () => {
      if (pauseTimerRef.current !== null) window.clearTimeout(pauseTimerRef.current);
    };
  }, []);

  const handleManualScroll = () => {
    if (openTab !== 'lyrics' || !isSynced) return;
    autoScrollPausedRef.current = true;
    setShowJumpBtn(true);
    if (pauseTimerRef.current !== null) window.clearTimeout(pauseTimerRef.current);
    pauseTimerRef.current = window.setTimeout(() => {
      autoScrollPausedRef.current = false;
      setShowJumpBtn(false);
    }, 4500);
  };

  const jumpToCurrent = () => {
    autoScrollPausedRef.current = false;
    setShowJumpBtn(false);
    if (pauseTimerRef.current !== null) window.clearTimeout(pauseTimerRef.current);
    scrollActiveLine('smooth');
  };

  if (!mounted) return null;

  const nextTrack =
    currentIndex >= 0 && currentIndex + 1 < queue.length ? queue[currentIndex + 1] : null;

  return (
    <div className={`np-drawer-slot ${visible ? 'open' : 'closing'}`}>
      <aside className="np-drawer">
        <div className="np-drawer-head">
          <div className={`np-tabs ${pillStyle ? 'has-indicator' : ''}`}>
            {pillStyle && (
              <span
                className="np-tab-indicator"
                style={{
                  transform: `translateX(${pillStyle.left}px)`,
                  width: `${pillStyle.width}px`,
                }}
                aria-hidden="true"
              />
            )}
            <button
              ref={(el) => { tabBtnRefs.current.now = el; }}
              className={`np-tab ${activeTab === 'now' ? 'active' : ''}`}
              onClick={() => onTabChange('now')}
            >
              Сейчас
            </button>
            <button
              ref={(el) => { tabBtnRefs.current.lyrics = el; }}
              className={`np-tab ${activeTab === 'lyrics' ? 'active' : ''}`}
              onClick={() => onTabChange('lyrics')}
            >
              Текст
            </button>
            <button
              ref={(el) => { tabBtnRefs.current.queue = el; }}
              className={`np-tab ${activeTab === 'queue' ? 'active' : ''}`}
              onClick={() => onTabChange('queue')}
            >
              Очередь
            </button>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <IconClose size={14} />
          </button>
        </div>

        <div className="np-drawer-body" ref={scrollContainerRef} onWheel={handleManualScroll} onTouchMove={handleManualScroll}>
          {showJumpBtn && activeTab === 'lyrics' && isSynced && (
            <button className="lyric-jump-btn" onClick={jumpToCurrent}>
              ↓ К текущей строке
            </button>
          )}

          <div key={activeTab} className={`np-tab-pane dir-${tabDir}`}>
          {activeTab === 'now' ? (
            !currentTrack ? (
              <div className="empty-state">Включите трек, чтобы увидеть детали</div>
            ) : (
              <div className="np-now-view">
                <div className="np-now-cover-wrap">
                  <SmoothCover
                    src={currentTrack.coverUrl}
                    placeholderSrc={currentTrack.thumbUrl}
                    className="np-now-cover"
                    keepPrevious
                    fallback={<div className="np-now-cover tr-cover-empty"><IconTrackNote size={52} /></div>}
                  />
                </div>

              <div className="np-now-meta-row">
                <div className="np-now-meta">
                  <div className="np-now-title">
                    {currentTrack.title}
                    {currentTrack.isReplaced && <span className="replaced-pill" title="FckCensor">⇄</span>}
                  </div>
                  <div className="np-now-artist">
                    <ArtistLinks
                      track={currentTrack}
                      onArtistClick={onArtistClick}
                    />
                  </div>
                </div>
                {!currentTrack.isRadio && !currentTrack.localPath && (
                  <button
                    type="button"
                    className={`pb-heart-btn ${isInLibrary ? 'liked' : ''}`}
                    title={isInLibrary ? 'В «Моей музыке»' : 'Добавить в «Мою музыку»'}
                    onClick={onToggleLike}
                  >
                    {isInLibrary ? <IconHeartFilled size={17} /> : <IconHeart size={17} />}
                  </button>
                )}
              </div>

              {primaryArtist && !currentTrack.isRadio && (
                <div className="np-card">
                  <div className="np-card-label">Об артисте</div>
                  <button
                    type="button"
                    className="np-artist-card-btn"
                    onClick={() => onArtistClick(primaryArtist.name, primaryArtist.id)}
                  >
                    {artistPhoto ? (
                      <img className="np-artist-photo" src={toCachedCoverUrl(artistPhoto)} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <div className="np-artist-photo fallback"><IconUser size={18} /></div>
                    )}
                    <div className="np-artist-info">
                      <div className="np-artist-name">{primaryArtist.name}</div>
                      <div className="np-artist-sub">Открыть профиль артиста →</div>
                    </div>
                  </button>
                </div>
              )}

              {currentTrack.album && (
                <div className="np-card">
                  <div className="np-card-label">Из альбома</div>
                  <button
                    type="button"
                    className="np-album-card-btn"
                    onClick={() => onOpenAlbum(currentTrack)}
                  >
                    {currentTrack.album.coverUrl ? (
                      <img className="np-album-cover" src={toCachedCoverUrl(currentTrack.album.coverUrl)} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <div className="np-album-cover fallback"><IconTrackNote size={18} /></div>
                    )}
                    <div className="np-artist-info">
                      <div className="np-artist-name">{currentTrack.album.title}</div>
                      <div className="np-artist-sub">Открыть альбом →</div>
                    </div>
                  </button>
                </div>
              )}

              {nextTrack && (
                <div className="np-card">
                  <div className="np-card-head">
                    <span className="np-card-label">Далее в очереди</span>
                    <button type="button" className="link-btn" onClick={() => onTabChange('queue')}>
                      Вся очередь →
                    </button>
                  </div>
                  <button
                    type="button"
                    className="np-album-card-btn"
                    onClick={() => onPlayFromQueue(queue, currentIndex + 1)}
                  >
                    {nextTrack.coverUrl ? (
                      <img className="np-album-cover" src={toCachedCoverUrl(nextTrack.thumbUrl || nextTrack.coverUrl)} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <div className="np-album-cover fallback"><IconTrackNote size={18} /></div>
                    )}
                    <div className="np-artist-info">
                      <div className="np-artist-name">{nextTrack.title}</div>
                      <div className="np-artist-sub">{nextTrack.artist}</div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          )
        ) : activeTab === 'lyrics' ? (
          !currentTrack ? (
            <div className="empty-state">Включите трек, чтобы увидеть текст</div>
          ) : lyricsLoading ? (
            <div className="empty-state">Ищем текст песни...</div>
          ) : !lyrics || (!isSynced && (!lyrics.lines || lyrics.lines.length === 0)) ? (
            <div className="empty-state">
              <div>{currentTrack.isRadio ? 'Для онлайн-радио текст недоступен' : 'Текст песни не найден'}</div>
            </div>
          ) : (
            <div className="lyrics-box">
              <div className="lyrics-toolbar">
                <div style={{ display: 'flex', gap: 2 }}>
                  <button className="icon-btn" title="Копировать текст" onClick={onCopyLyrics}>
                    <IconCopy size={13} />
                  </button>
                </div>
              </div>

              {isSynced && lyrics ? (
                <>
                  {activeLine === -1 && showGap && (
                    <div className="interlude-dots"><span /><span /><span /></div>
                  )}
                  {lyrics.timestamps.map((item, idx) => {
                    const isActive = idx === activeLine;
                    const isPast = activeLine >= 0 && idx < activeLine;
                    return (
                      <div key={`${item.begin}-${idx}`}>
                        <p
                          ref={isActive ? activeLineRef : undefined}
                          className={`lyric-line clickable ${isActive ? 'active' : ''} ${isPast ? 'past' : ''}`}
                          onClick={() => {
                            if (duration > 0) {
                              onSeek(Math.max(0, (item.begin - lyricOffsetMs) / 1000) / duration);
                            }
                          }}
                        >
                          {item.line}
                        </p>
                        {isActive && showGap && (
                          <div className="interlude-dots"><span /><span /><span /></div>
                        )}
                      </div>
                    );
                  })}
                </>
              ) : (
                lyrics?.lines?.map((line, idx) => (
                  <p key={idx} className="lyric-line">
                    {line || '•'}
                  </p>
                ))
              )}
            </div>
          )
        ) : queue.length === 0 ? (
          <div className="empty-state">Очередь пуста</div>
        ) : (
          <div className="queue-list">
            <div className="queue-toolbar" ref={queueToolbarRef}>
              <button
                type="button"
                className={`autoplay-pill ${autoplaySimilar ? 'active' : ''}`}
                title="Когда очередь закончится — автоматически добавлять похожие треки"
                onClick={onToggleAutoplaySimilar}
              >
                ∞ Автопродолжение
              </button>
              {queue.length > 1 && (
                <button className="link-btn" onClick={onClearQueue}>
                  <IconTrash size={12} /> Очистить
                </button>
              )}
            </div>
            {queue.map((t, i) => (
              <div
                key={`${t.key}-q-${i}`}
                ref={i === currentIndex ? activeQueueItemRef : undefined}
                draggable
                onDragStart={() => setDragIdx(i)}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverIdx !== i) setDragOverIdx(i);
                }}
                onDragLeave={() => {
                  if (dragOverIdx === i) setDragOverIdx(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (dragIdx !== null && dragIdx !== i) {
                    onMoveQueueItem(dragIdx, i);
                  }
                  setDragIdx(null);
                  setDragOverIdx(null);
                }}
                onDragEnd={() => {
                  setDragIdx(null);
                  setDragOverIdx(null);
                }}
                className={`queue-item ${i === currentIndex ? 'active' : ''} ${dragOverIdx === i && dragIdx !== i ? 'drag-over' : ''} ${dragIdx === i ? 'dragging' : ''}`}
                onClick={() => onPlayFromQueue(queue, i)}
              >
                {t.coverUrl ? (
                  <img className="queue-cover" src={toCachedCoverUrl(t.thumbUrl || t.coverUrl)} alt="" loading="lazy" decoding="async" />
                ) : (
                  <div className="queue-cover tr-cover-empty"><IconTrackNote size={18} /></div>
                )}
                <div className="tr-meta">
                  <div className="tr-title">{t.title}</div>
                  <div className="tr-artist">{t.artist}</div>
                </div>
                <div className="queue-actions" onClick={(e) => e.stopPropagation()}>
                  {i > 0 && (
                    <button className="queue-act-btn" title="Выше" onClick={() => onMoveQueueItem(i, i - 1)}>
                      <IconArrowUp size={12} />
                    </button>
                  )}
                  {i < queue.length - 1 && (
                    <button className="queue-act-btn" title="Ниже" onClick={() => onMoveQueueItem(i, i + 1)}>
                      <IconArrowDown size={12} />
                    </button>
                  )}
                  <button className="queue-act-btn danger" title="Убрать из очереди" onClick={() => onRemoveFromQueue(i)}>
                    <IconClose size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
          </div>
      </div>
    </aside>
    </div>
  );
}
