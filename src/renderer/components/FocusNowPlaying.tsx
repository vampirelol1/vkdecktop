import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import type { FocusLayout, LyricsAlign, LyricsSize, RepeatMode, VisualizerMode, VkLyricsResult, VkTrack } from '../../shared/types';
import { findActiveLyricIndex, isInstrumentalGap } from '../utils/lyricsHelper';
import { usePlaybackTime, type TimeSubscribeFn } from '../player/useAudioEngine';
import { ArtistLinks } from './ArtistLinks';
import { AudioVisualizer } from './AudioVisualizer';
import { CinemaMode } from './CinemaMode';
import { SmoothCover } from './SmoothCover';
import { toCachedCoverUrl } from '../utils/coverCache';
import {
  IconClose,
  IconCopy,
  IconDownload,
  IconHeart,
  IconHeartFilled,
  IconMute,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconShuffle,
  IconSwap,
  IconThumbDown,
  IconTrackNote,
  IconVolume,
} from './Icons';

interface Props {
  open: boolean;
  track: VkTrack | null;
  isPlaying: boolean;
  subscribeTime: TimeSubscribeFn;
  getPlaybackTime: () => { currentTime: number; duration: number };
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  queue: VkTrack[];
  currentIndex: number;
  lyrics: VkLyricsResult | null;
  lyricsLoading: boolean;
  lyricOffsetMs?: number;
  onCopyLyrics: () => void;
  visualizerEnabled: boolean;
  visualizerMode: VisualizerMode;
  onCycleVisualizerMode: () => void;
  markReplaced?: boolean;
  isInLibrary: boolean;
  onToggleLike: () => void;
  onDislike?: (track: VkTrack) => void;
  volume: number;
  muted: boolean;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
  palette: [string, string, string, string] | null;
  lyricsSize: LyricsSize;
  lyricsAlign: LyricsAlign;
  focusLayout: FocusLayout;
  cinemaBeatGlow: boolean;
  onFocusLayoutChange: (layout: FocusLayout) => void;
  getAnalyser: () => AnalyserNode | null;
  onClose: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onShuffle: () => void;
  onRepeat: () => void;
  onSeek: (ratio: number) => void;
  onDownload: (track: VkTrack) => void;
  onOverride: (track: VkTrack) => void;
  onArtistClick: (name: string, id?: string) => void;
  onPlayFromQueue: (tracks: VkTrack[], idx: number) => void;
  onMoveQueueItem: (from: number, to: number) => void;
  autoplaySimilar: boolean;
  onToggleAutoplaySimilar: () => void;
}

const translationCache = new Map<string, string[]>();

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function FocusNowPlaying({
  open,
  track,
  isPlaying,
  subscribeTime,
  getPlaybackTime,
  duration,
  shuffle,
  repeat,
  queue,
  currentIndex,
  lyrics,
  lyricsLoading,
  lyricOffsetMs = 0,
  onCopyLyrics,
  visualizerEnabled,
  visualizerMode,
  onCycleVisualizerMode,
  markReplaced = true,
  isInLibrary,
  onToggleLike,
  onDislike,
  volume,
  muted,
  onVolumeChange,
  onToggleMute,
  palette,
  lyricsSize,
  lyricsAlign,
  focusLayout,
  cinemaBeatGlow,
  onFocusLayoutChange,
  getAnalyser,
  onClose,
  onTogglePlay,
  onNext,
  onPrev,
  onShuffle,
  onRepeat,
  onSeek,
  onDownload,
  onOverride,
  onArtistClick,
  onPlayFromQueue,
  onMoveQueueItem,
  autoplaySimilar,
  onToggleAutoplaySimilar,
}: Props) {
  const [rightTab, setRightTab] = useState<'lyrics' | 'queue'>('lyrics');
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ ratio: number; x: number } | null>(null);
  const [showJumpBtn, setShowJumpBtn] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [showTranslation, setShowTranslation] = useState(false);
  const [translations, setTranslations] = useState<string[] | null>(null);
  const [translating, setTranslating] = useState(false);
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const currentTime = usePlaybackTime(subscribeTime, getPlaybackTime, open, 100);
  const lastTrackRef = useRef<VkTrack | null>(track);
  if (track) lastTrackRef.current = track;
  const activeTrack = track ?? lastTrackRef.current;

  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    setClosing(true);
    const t = window.setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, 220);
    return () => window.clearTimeout(t);
  }, [open, mounted]);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const activeQueueItemRef = useRef<HTMLDivElement | null>(null);
  const wasQueueTabRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const autoScrollPausedRef = useRef(false);
  const pauseTimerRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const isSynced = Boolean(lyrics && lyrics.timestamps.length >= 2);
  const currentMs = currentTime * 1000;
  const activeLine = isSynced && lyrics ? findActiveLyricIndex(lyrics.timestamps, currentMs, lyricOffsetMs) : -1;
  const showGap = isSynced && lyrics ? isInstrumentalGap(lyrics.timestamps, activeLine, currentMs, lyricOffsetMs) : false;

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
    if (open && rightTab === 'lyrics' && activeLine >= 0 && !autoScrollPausedRef.current) {
      scrollActiveLine('smooth');
    }
  }, [open, rightTab, activeLine]);

  useEffect(() => {
    const inQueue = open && rightTab === 'queue';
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
      const targetTop = Math.max(0, box.scrollTop + (item.getBoundingClientRect().top - box.getBoundingClientRect().top));
      box.scrollTo({ top: targetTop, behavior: justOpened ? 'auto' : 'smooth' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, rightTab, currentIndex, queue.length]);

  const sourceLines = lyrics
    ? isSynced
      ? lyrics.timestamps.map((t) => t.line)
      : (lyrics.lines ?? [])
    : [];
  const translationCacheKey =
    track && sourceLines.length > 0
      ? `${track.key}:${isSynced ? 's' : 'p'}:${sourceLines.length}`
      : '';

  useEffect(() => {
    autoScrollPausedRef.current = false;
    setShowJumpBtn(false);
    setTranslating(false);
    setHoverInfo(null);
    setScrubRatio(null);
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    const cached = translationCacheKey ? translationCache.get(translationCacheKey) : undefined;
    setTranslations(cached ?? null);
  }, [track?.key, translationCacheKey, open]);

  // #4 Bilingual lyrics translation (Classic Focus Mode only)
  useEffect(() => {
    if (!showTranslation || !open || focusLayout !== 'classic' || !track || !lyrics) return;
    if (!translationCacheKey || sourceLines.length === 0) return;
    const cached = translationCache.get(translationCacheKey);
    if (cached) {
      setTranslations(cached);
      return;
    }
    let cancelled = false;
    setTranslating(true);
    void window.vkDesktop
      .translateLyrics(sourceLines, 'ru')
      .then((res) => {
        if (cancelled) return;
        translationCache.set(translationCacheKey, res);
        setTranslations(res);
      })
      .catch(() => {
        if (!cancelled) setTranslations(null);
      })
      .finally(() => {
        if (!cancelled) setTranslating(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showTranslation, open, focusLayout, track?.key, translationCacheKey]);

  useEffect(() => {
    return () => {
      if (pauseTimerRef.current !== null) window.clearTimeout(pauseTimerRef.current);
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handleManualScroll = () => {
    if (rightTab !== 'lyrics' || !isSynced) return;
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

  if (!mounted || !activeTrack) return null;

  if (focusLayout === 'cinema') {
    return (
      <div className={closing ? 'focus-exit-wrap closing' : 'focus-exit-wrap'}>
      <CinemaMode
        open={open}
        track={activeTrack}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        shuffle={shuffle}
        repeat={repeat}
        queue={queue}
        currentIndex={currentIndex}
        lyrics={lyrics}
        lyricsLoading={lyricsLoading}
        lyricOffsetMs={lyricOffsetMs}
        isInLibrary={isInLibrary}
        volume={volume}
        muted={muted}
        palette={palette}
        cinemaBeatGlow={cinemaBeatGlow}
        markReplaced={markReplaced}
        onLayoutChange={onFocusLayoutChange}
        getAnalyser={getAnalyser}
        onClose={onClose}
        onTogglePlay={onTogglePlay}
        onNext={onNext}
        onPrev={onPrev}
        onShuffle={onShuffle}
        onRepeat={onRepeat}
        onSeek={onSeek}
        onToggleLike={onToggleLike}
        onDislike={onDislike}
        onVolumeChange={onVolumeChange}
        onToggleMute={onToggleMute}
        onArtistClick={onArtistClick}
        onPlayFromQueue={onPlayFromQueue}
        onMoveQueueItem={onMoveQueueItem}
      />
      </div>
    );
  }

  const progress =
    scrubRatio !== null
      ? scrubRatio
      : duration > 0
      ? Math.max(0, Math.min(1, currentTime / duration))
      : 0;

  const ratioFromClientX = (clientX: number): number => {
    const el = seekBarRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    e.preventDefault();
    dragCleanupRef.current?.();
    setScrubRatio(ratioFromClientX(e.clientX));
    const onMove = (ev: globalThis.PointerEvent) => setScrubRatio(ratioFromClientX(ev.clientX));
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      dragCleanupRef.current = null;
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      const finalRatio = ratioFromClientX(ev.clientX);
      const rect = seekBarRef.current?.getBoundingClientRect();
      const inside =
        Boolean(rect) &&
        ev.clientX >= rect!.left &&
        ev.clientX <= rect!.right &&
        ev.clientY >= rect!.top &&
        ev.clientY <= rect!.bottom;
      if (inside && rect) {
        setHoverInfo({ ratio: finalRatio, x: finalRatio * rect.width });
      } else {
        setHoverInfo(null);
      }
      setScrubRatio(null);
      onSeek(finalRatio);
      cleanup();
    };
    const onCancel = () => {
      setScrubRatio(null);
      setHoverInfo(null);
      cleanup();
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (duration <= 0 || !seekBarRef.current) return;
    const rect = seekBarRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverInfo({ ratio, x: e.clientX - rect.left });
  };

  const meshStyle = palette
    ? ({
        '--fm-c1': palette[0],
        '--fm-c2': palette[1],
        '--fm-c3': palette[2],
        '--fm-c4': palette[3],
      } as CSSProperties)
    : undefined;

  return (
    <div className={`focus-overlay ${closing ? 'focus-closing' : ''}`}>
      <div className={`focus-mesh ${isPlaying ? 'playing' : ''}`} style={meshStyle} aria-hidden="true">
        <span className="focus-orb o1" />
        <span className="focus-orb o2" />
        <span className="focus-orb o3" />
        <span className="focus-orb o4" />
      </div>
      {activeTrack.coverUrl && (
        <div className="focus-bg" style={{ backgroundImage: `url("${toCachedCoverUrl(activeTrack.thumbUrl || activeTrack.coverUrl)}")` }} />
      )}
      <div className="focus-shade" />

      <div className="focus-top-actions">
        <div className="focus-layout-switch" role="group" aria-label="Вид полноэкранного плеера">
          <button
            type="button"
            className="focus-layout-btn active"
            onClick={() => onFocusLayoutChange('classic')}
          >
            Классика
          </button>
          <button
            type="button"
            className="focus-layout-btn"
            onClick={() => onFocusLayoutChange('cinema')}
          >
            Кино
          </button>
        </div>
        <button className="focus-close" title="Закрыть" onClick={onClose}>
          <IconClose size={20} />
        </button>
      </div>

      <div className="focus-grid">
        <div className="focus-left">
          <div className={`focus-artwork-stage ${isPlaying ? 'playing' : ''}`}>
            <div className="vinyl-disc" aria-hidden="true">
              <div className="vinyl-grooves" />
              <div className="vinyl-label">
                {activeTrack.coverUrl ? (
                  <img src={toCachedCoverUrl(activeTrack.thumbUrl || activeTrack.coverUrl)} alt="" decoding="async" />
                ) : (
                  <div className="vinyl-label-dot" />
                )}
              </div>
              <div className="vinyl-hole" />
            </div>
            <div className={`focus-cover-wrap ${isPlaying ? 'playing' : ''}`}>
              <SmoothCover
                src={activeTrack.coverUrl}
                placeholderSrc={activeTrack.thumbUrl}
                className="focus-cover"
                keepPrevious
                fallback={<div className="focus-cover focus-cover-empty"><IconTrackNote size={68} /></div>}
              />
            </div>
          </div>

          <AudioVisualizer
            getAnalyser={getAnalyser}
            isPlaying={isPlaying}
            enabled={visualizerEnabled}
            variant="focus"
            mode={visualizerMode}
            onCycleMode={onCycleVisualizerMode}
          />

          <div className="focus-meta track-swap-fade" key={`meta-${activeTrack.key}`}>
            <div className="focus-title-row">
              <h2>{activeTrack.title}</h2>
              {markReplaced && activeTrack.isReplaced && (
                <span className="replaced-pill" title="Подменён FckCensor VK">⇄</span>
              )}
              {!activeTrack.isRadio && !activeTrack.localPath && (
                <>
                  <button
                    type="button"
                    className={`focus-heart-btn ${isInLibrary ? 'liked' : ''}`}
                    title={isInLibrary ? 'Удалить из «Моей музыки»' : 'Добавить в «Мою музыку»'}
                    onClick={onToggleLike}
                  >
                    {isInLibrary ? <IconHeartFilled size={18} /> : <IconHeart size={18} />}
                  </button>
                  {onDislike && (
                    <button
                      type="button"
                      className="focus-dislike-btn"
                      title="Не нравится"
                      onClick={() => onDislike(activeTrack)}
                    >
                      <IconThumbDown size={17} />
                    </button>
                  )}
                </>
              )}
            </div>
            <p>
              <ArtistLinks
                track={activeTrack}
                linkClassName="focus-artist-link"
                beforeClick={onClose}
                onArtistClick={onArtistClick}
              />
            </p>
          </div>

          <div className="focus-seek-wrap">
            <div
              ref={seekBarRef}
              className="focus-seek"
              onPointerDown={handlePointerDown}
              onMouseMove={handleMouseMove}
              onMouseLeave={() => setHoverInfo(null)}
            >
              <div className="focus-seek-fill" style={{ width: `${progress * 100}%` }} />
              {!activeTrack.isRadio && (scrubRatio !== null || hoverInfo !== null) && (() => {
                const tipRatio = scrubRatio !== null ? scrubRatio : hoverInfo!.ratio;
                return (
                  <span className="seek-tooltip" style={{ left: `${tipRatio * 100}%` }}>
                    {fmt(tipRatio * duration)}
                  </span>
                );
              })()}
            </div>
            <div className="focus-times">
              <span>{activeTrack.isRadio ? 'LIVE' : fmt(scrubRatio !== null ? scrubRatio * duration : currentTime)}</span>
              <span>{activeTrack.isRadio ? 'ЭФИР' : fmt(duration)}</span>
            </div>
          </div>

          <div className="focus-transport">
            <button className={`pb-btn ${shuffle ? 'active' : ''}`} onClick={onShuffle}><IconShuffle size={18} /></button>
            <button className="pb-btn" onClick={onPrev}><IconPrev size={22} /></button>
            <button className="focus-play" onClick={onTogglePlay}>
              {isPlaying ? <IconPause size={26} /> : <IconPlay size={26} />}
            </button>
            <button className="pb-btn" onClick={onNext}><IconNext size={22} /></button>
            <button className={`pb-btn ${repeat !== 'off' ? 'active' : ''}`} onClick={onRepeat}>
              <IconRepeat size={18} />
              {repeat === 'one' && <span className="repeat-one">1</span>}
            </button>
          </div>

          {!activeTrack.isRadio && (
            <div className="focus-actions">
              <button className="btn" onClick={() => onOverride(activeTrack)}>
                <IconSwap size={14} /> Подменить
              </button>
              <button className="btn" onClick={() => onDownload(activeTrack)}>
                <IconDownload size={14} /> Скачать
              </button>
            </div>
          )}

          <div
            className="focus-vol-row"
            onWheel={(e) => {
              e.preventDefault();
              const next = Math.max(0, Math.min(1, volume + (e.deltaY < 0 ? 0.05 : -0.05)));
              onVolumeChange(next);
            }}
          >
            <button type="button" className="pb-btn" title="Без звука" onClick={onToggleMute}>
              {muted || volume <= 0.01 ? <IconMute size={16} /> : <IconVolume size={16} />}
            </button>
            <input
              className="focus-vol-slider"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
            />
            <span className="focus-vol-pct">{Math.round((muted ? 0 : volume) * 100)}%</span>
          </div>
        </div>

        <div className="focus-right">
          <div className="focus-tabs-row">
            <div className="focus-tabs">
              <button className={`np-tab ${rightTab === 'lyrics' ? 'active' : ''}`} onClick={() => setRightTab('lyrics')}>
                Текст песни
              </button>
              <button className={`np-tab ${rightTab === 'queue' ? 'active' : ''}`} onClick={() => setRightTab('queue')}>
                Очередь
              </button>
            </div>
            {rightTab === 'lyrics' && lyrics && (isSynced || (lyrics.lines && lyrics.lines.length > 0)) && (
              <div className="focus-lyric-controls">
                <button
                  type="button"
                  className={`focus-tr-toggle ${showTranslation ? 'active' : ''}`}
                  title="Показать перевод текста на русский (только в Классике)"
                  onClick={() => setShowTranslation((v) => !v)}
                >
                  {translating ? 'Переводим...' : 'Перевод'}
                </button>
                <button className="icon-btn focus-copy-btn" title="Копировать текст" onClick={onCopyLyrics}>
                  <IconCopy size={14} />
                </button>
              </div>
            )}
            {rightTab === 'queue' && (
              <div className="focus-lyric-controls">
                <button
                  type="button"
                  className={`focus-tr-toggle ${autoplaySimilar ? 'active' : ''}`}
                  title="Автопродолжение похожими треками в конце очереди"
                  onClick={onToggleAutoplaySimilar}
                >
                  ∞ Автопродолжение
                </button>
              </div>
            )}
          </div>

          <div className="focus-scroll" ref={scrollContainerRef} onWheel={handleManualScroll} onTouchMove={handleManualScroll}>
            {showJumpBtn && rightTab === 'lyrics' && isSynced && (
              <button className="lyric-jump-btn focus" onClick={jumpToCurrent}>
                ↓ К текущей строке
              </button>
            )}
            {rightTab === 'lyrics' ? (
              lyricsLoading ? (
                <div className="empty-state">Ищем текст песни...</div>
              ) : !lyrics || (!isSynced && (!lyrics.lines || lyrics.lines.length === 0)) ? (
                <div className="empty-state">
                  <div>{activeTrack.isRadio ? 'Для онлайн-радио текст недоступен' : 'Текст для этого трека не найден'}</div>
                </div>
              ) : isSynced ? (
                <div className={`focus-lyrics size-${lyricsSize} align-${lyricsAlign}`}>
                  {activeLine === -1 && showGap && (
                    <div className="interlude-dots large"><span /><span /><span /></div>
                  )}
                  {lyrics.timestamps.map((item, idx) => {
                    const isActive = idx === activeLine;
                    const isPast = activeLine >= 0 && idx < activeLine;
                    const dist = activeLine >= 0 ? Math.abs(idx - activeLine) : 2;
                    return (
                      <div key={`${item.begin}-${idx}`}>
                        <p
                          ref={isActive ? activeLineRef : undefined}
                          className={`focus-lyric-line ${isActive ? 'active' : ''} ${isPast ? 'past' : ''} ${dist >= 3 ? 'far' : ''}`}
                          onClick={() => {
                            if (duration > 0) {
                              onSeek(Math.max(0, (item.begin - lyricOffsetMs) / 1000) / duration);
                            }
                          }}
                        >
                          {item.line}
                          {showTranslation && translations && translations[idx] && (
                            <span className="focus-lyric-tr">{translations[idx]}</span>
                          )}
                        </p>
                        {isActive && showGap && (
                          <div className="interlude-dots large"><span /><span /><span /></div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={`focus-lyrics plain size-${lyricsSize} align-${lyricsAlign}`}>
                  {lyrics.lines?.map((line, idx) => (
                    <p key={idx} className="focus-lyric-line plain">
                      {line || '·'}
                      {showTranslation && translations && translations[idx] && (
                        <span className="focus-lyric-tr">{translations[idx]}</span>
                      )}
                    </p>
                  ))}
                </div>
              )
            ) : (
              <div className="queue-list">
                {queue.map((t, i) => (
                  <div
                    key={`${t.key}-fq-${i}`}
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
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
