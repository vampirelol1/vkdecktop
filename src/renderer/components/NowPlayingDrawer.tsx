import { useEffect, useRef, useState } from 'react';
import type { VkLyricsResult, VkTrack } from '../../shared/types';
import { findActiveLyricIndex, isInstrumentalGap } from '../utils/lyricsHelper';
import { usePlaybackTime, type TimeSubscribeFn } from '../player/useAudioEngine';
import { ArtistLinks, splitTrackArtists } from './ArtistLinks';
import {
  IconArrowDown,
  IconArrowUp,
  IconClose,
  IconCopy,
  IconHeart,
  IconHeartFilled,
  IconMusic,
  IconTrash,
  IconUser,
} from './Icons';

export type DrawerTab = 'now' | 'lyrics' | 'queue' | null;

const artistPhotoCache = new Map<string, string>();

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
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const autoScrollPausedRef = useRef(false);
  const pauseTimerRef = useRef<number | null>(null);
  const [showJumpBtn, setShowJumpBtn] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [artistPhoto, setArtistPhoto] = useState<string>('');

  const isSynced = Boolean(lyrics && lyrics.timestamps.length >= 2);
  const currentTime = usePlaybackTime(subscribeTime, getPlaybackTime, openTab === 'lyrics', 100);
  const currentMs = currentTime * 1000;
  const activeLine = isSynced && lyrics ? findActiveLyricIndex(lyrics.timestamps, currentMs, lyricOffsetMs) : -1;
  const showGap = isSynced && lyrics ? isInstrumentalGap(lyrics.timestamps, activeLine, currentMs, lyricOffsetMs) : false;

  const primaryArtist = currentTrack ? (splitTrackArtists(currentTrack)[0] ?? { name: currentTrack.artist }) : null;

  useEffect(() => {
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

  if (!openTab) return null;

  const nextTrack =
    currentIndex >= 0 && currentIndex + 1 < queue.length ? queue[currentIndex + 1] : null;

  return (
    <aside className="np-drawer">
      <div className="np-drawer-head">
        <div className="np-tabs">
          <button
            className={`np-tab ${openTab === 'now' ? 'active' : ''}`}
            onClick={() => onTabChange('now')}
          >
            Сейчас
          </button>
          <button
            className={`np-tab ${openTab === 'lyrics' ? 'active' : ''}`}
            onClick={() => onTabChange('lyrics')}
          >
            Текст
          </button>
          <button
            className={`np-tab ${openTab === 'queue' ? 'active' : ''}`}
            onClick={() => onTabChange('queue')}
          >
            Очередь ({queue.length})
          </button>
        </div>
        <button className="icon-btn" onClick={onClose}>
          <IconClose size={14} />
        </button>
      </div>

      <div className="np-drawer-body" ref={scrollContainerRef} onWheel={handleManualScroll} onTouchMove={handleManualScroll}>
        {showJumpBtn && openTab === 'lyrics' && isSynced && (
          <button className="lyric-jump-btn" onClick={jumpToCurrent}>
            ↓ К текущей строке
          </button>
        )}

        {openTab === 'now' ? (
          !currentTrack ? (
            <div className="empty-state">Включите трек, чтобы увидеть детали</div>
          ) : (
            <div className="np-now-view">
              <div className="np-now-cover-wrap">
                {currentTrack.coverUrl ? (
                  <img className="np-now-cover" src={currentTrack.coverUrl} alt="" />
                ) : (
                  <div className="np-now-cover tr-cover-empty"><IconMusic size={48} /></div>
                )}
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
                      <img className="np-artist-photo" src={artistPhoto} alt="" />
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
                      <img className="np-album-cover" src={currentTrack.album.coverUrl} alt="" />
                    ) : (
                      <div className="np-album-cover fallback"><IconMusic size={16} /></div>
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
                      <img className="np-album-cover" src={nextTrack.coverUrl} alt="" />
                    ) : (
                      <div className="np-album-cover fallback"><IconMusic size={16} /></div>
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
        ) : openTab === 'lyrics' ? (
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
                <span className={`sync-badge ${isSynced ? 'ok' : ''}`}>
                  {isSynced ? '● Синхронизирован' : 'Без таймингов'}
                  {lyrics.source ? ` · ${lyrics.source}` : ''}
                </span>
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
            <div className="queue-toolbar">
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
                  <img className="queue-cover" src={t.coverUrl} alt="" />
                ) : (
                  <div className="queue-cover tr-cover-empty"><IconMusic size={14} /></div>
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
    </aside>
  );
}
