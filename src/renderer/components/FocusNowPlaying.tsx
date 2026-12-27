import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import type { RepeatMode, VisualizerMode, VkLyricsResult, VkTrack } from '../../shared/types';
import { findActiveLyricIndex, isInstrumentalGap } from '../utils/lyricsHelper';
import { AudioVisualizer } from './AudioVisualizer';
import {
  IconClose,
  IconCopy,
  IconDownload,
  IconMusic,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconShuffle,
  IconSwap,
} from './Icons';

interface Props {
  open: boolean;
  track: VkTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  queue: VkTrack[];
  currentIndex: number;
  lyrics: VkLyricsResult | null;
  lyricsLoading: boolean;
  lyricOffsetMs: number;
  onLyricOffsetChange: (nextMs: number) => void;
  onCopyLyrics: () => void;
  onEditLyrics: () => void;
  visualizerEnabled: boolean;
  visualizerMode: VisualizerMode;
  onCycleVisualizerMode: () => void;
  loopA: number | null;
  loopB: number | null;
  onToggleAbLoop: () => void;
  markReplaced?: boolean;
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
}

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
  currentTime,
  duration,
  shuffle,
  repeat,
  queue,
  currentIndex,
  lyrics,
  lyricsLoading,
  lyricOffsetMs,
  onLyricOffsetChange,
  onCopyLyrics,
  onEditLyrics,
  visualizerEnabled,
  visualizerMode,
  onCycleVisualizerMode,
  loopA,
  loopB,
  onToggleAbLoop,
  markReplaced = true,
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
}: Props) {
  const [rightTab, setRightTab] = useState<'lyrics' | 'queue'>('lyrics');
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ ratio: number; x: number } | null>(null);
  const [showJumpBtn, setShowJumpBtn] = useState(false);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const autoScrollPausedRef = useRef(false);
  const pauseTimerRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const isSynced = Boolean(lyrics && lyrics.timestamps.length >= 2);
  const currentMs = currentTime * 1000;
  const activeLine = isSynced && lyrics ? findActiveLyricIndex(lyrics.timestamps, currentMs, lyricOffsetMs) : -1;
  const showGap = isSynced && lyrics ? isInstrumentalGap(lyrics.timestamps, activeLine, currentMs, lyricOffsetMs) : false;

  useEffect(() => {
    if (open && rightTab === 'lyrics' && activeLine >= 0 && !autoScrollPausedRef.current) {
      activeLineRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [open, rightTab, activeLine]);

  useEffect(() => {
    autoScrollPausedRef.current = false;
    setShowJumpBtn(false);
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
  }, [track?.key]);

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
    activeLineRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  if (!open || !track) return null;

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
      setScrubRatio(null);
      onSeek(finalRatio);
      cleanup();
    };
    const onCancel = () => {
      setScrubRatio(null);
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

  return (
    <div className="focus-overlay">
      {track.coverUrl && (
        <div className="focus-bg" style={{ backgroundImage: `url("${track.coverUrl}")` }} />
      )}
      <div className="focus-shade" />

      <button className="focus-close" title="Закрыть (Esc)" onClick={onClose}>
        <IconClose size={20} />
      </button>

      <div className="focus-grid">
        <div className="focus-left">
          <div className={`focus-artwork-stage ${isPlaying ? 'playing' : ''}`}>
            <div className="vinyl-disc" aria-hidden="true">
              <div className="vinyl-grooves" />
              <div className="vinyl-label">
                {track.coverUrl ? (
                  <img src={track.coverUrl} alt="" />
                ) : (
                  <div className="vinyl-label-dot" />
                )}
              </div>
              <div className="vinyl-hole" />
            </div>
            <div className={`focus-cover-wrap ${isPlaying ? 'playing' : ''}`} key={track.key}>
              {track.coverUrl ? (
                <img className="focus-cover" src={track.coverUrl} alt="" />
              ) : (
                <div className="focus-cover focus-cover-empty"><IconMusic size={64} /></div>
              )}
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

          <div className="focus-meta">
            <div className="focus-title-row">
              <h2>{track.title}</h2>
              {markReplaced && track.isReplaced && <span className="replaced-pill">⇄ FckCensor</span>}
            </div>
            <p>
              <button
                className="focus-artist-link"
                onClick={() => {
                  const first = track.artists?.[0];
                  onClose();
                  onArtistClick(first?.name || track.artist.split(',')[0].trim(), first?.id);
                }}
              >
                {track.artist}
              </button>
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
              {loopA !== null && duration > 0 && (
                <div
                  className="ab-segment"
                  style={{
                    left: `${Math.min(100, (loopA / duration) * 100)}%`,
                    width: `${loopB !== null ? Math.max(1, ((loopB - loopA) / duration) * 100) : 1.2}%`,
                  }}
                />
              )}
              {hoverInfo && (
                <span className="seek-tooltip" style={{ left: hoverInfo.x }}>
                  {fmt(hoverInfo.ratio * duration)}
                </span>
              )}
            </div>
            <div className="focus-times">
              <span>{fmt(scrubRatio !== null ? scrubRatio * duration : currentTime)}</span>
              <span>{fmt(duration)}</span>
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

          <div className="focus-actions">
            <button
              className={`btn ${loopA !== null ? 'ab-active' : ''}`}
              title="Повтор отрезка A–B"
              onClick={onToggleAbLoop}
            >
              {loopA !== null && loopB !== null
                ? `A–B ${fmt(loopA)}–${fmt(loopB)}`
                : loopA !== null
                ? `A: ${fmt(loopA)} → B?`
                : 'A–B'}
            </button>
            <button className="btn" onClick={() => onOverride(track)}>
              <IconSwap size={14} /> Подменить
            </button>
            <button className="btn" onClick={() => onDownload(track)}>
              <IconDownload size={14} /> Скачать
            </button>
          </div>
        </div>

        <div className="focus-right">
          <div className="focus-tabs-row">
            <div className="focus-tabs">
              <button className={`np-tab ${rightTab === 'lyrics' ? 'active' : ''}`} onClick={() => setRightTab('lyrics')}>
                Текст песни
              </button>
              <button className={`np-tab ${rightTab === 'queue' ? 'active' : ''}`} onClick={() => setRightTab('queue')}>
                Очередь ({queue.length})
              </button>
            </div>
            {rightTab === 'lyrics' && lyrics && (isSynced || (lyrics.lines && lyrics.lines.length > 0)) && (
              <div className="focus-lyric-controls">
                {isSynced && (
                  <div className="offset-bar dark">
                    <button className="offset-btn" onClick={() => onLyricOffsetChange(lyricOffsetMs - 200)}>-0.2с</button>
                    <button className="offset-val" onClick={() => onLyricOffsetChange(0)}>
                      {lyricOffsetMs === 0 ? 'SYNC' : `${lyricOffsetMs > 0 ? '+' : ''}${(lyricOffsetMs / 1000).toFixed(1)}с`}
                    </button>
                    <button className="offset-btn" onClick={() => onLyricOffsetChange(lyricOffsetMs + 200)}>+0.2с</button>
                  </div>
                )}
                <button className="icon-btn focus-copy-btn" title="Свой текст / LRC" onClick={onEditLyrics}>
                  ✎
                </button>
                <button className="icon-btn focus-copy-btn" title="Копировать текст" onClick={onCopyLyrics}>
                  <IconCopy size={14} />
                </button>
              </div>
            )}
          </div>

          <div className="focus-scroll" onWheel={handleManualScroll} onTouchMove={handleManualScroll}>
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
                  <div>Текст для этого трека не найден</div>
                  <button className="btn" style={{ marginTop: 12, color: '#fff', borderColor: 'rgba(255,255,255,0.24)' }} onClick={onEditLyrics}>
                    Добавить свой текст / LRC
                  </button>
                </div>
              ) : isSynced ? (
                <div className="focus-lyrics">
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
                        </p>
                        {isActive && showGap && (
                          <div className="interlude-dots large"><span /><span /><span /></div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="focus-lyrics plain">
                  {lyrics.lines?.map((line, idx) => (
                    <p key={idx} className="focus-lyric-line plain">{line || '·'}</p>
                  ))}
                </div>
              )
            ) : (
              <div className="queue-list">
                {queue.map((t, i) => (
                  <div
                    key={`${t.key}-fq-${i}`}
                    className={`queue-item ${i === currentIndex ? 'active' : ''}`}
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
