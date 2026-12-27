import { useEffect, useRef, useState } from 'react';
import type { VkLyricsResult, VkTrack } from '../../shared/types';
import { findActiveLyricIndex, isInstrumentalGap } from '../utils/lyricsHelper';
import { IconArrowDown, IconArrowUp, IconClose, IconCopy, IconMusic, IconTrash } from './Icons';

interface Props {
  openTab: 'lyrics' | 'queue' | null;
  currentTrack: VkTrack | null;
  currentTime: number;
  lyrics: VkLyricsResult | null;
  lyricsLoading: boolean;
  lyricOffsetMs: number;
  onLyricOffsetChange: (nextMs: number) => void;
  onCopyLyrics: () => void;
  onEditLyrics: () => void;
  queue: VkTrack[];
  currentIndex: number;
  onSeek: (ratio: number) => void;
  duration: number;
  onPlayFromQueue: (tracks: VkTrack[], idx: number) => void;
  onRemoveFromQueue: (idx: number) => void;
  onMoveQueueItem: (from: number, to: number) => void;
  onClearQueue: () => void;
  autoWave: boolean;
  onToggleAutoWave: () => void;
  onTabChange: (tab: 'lyrics' | 'queue') => void;
  onClose: () => void;
}

export function NowPlayingDrawer({
  openTab,
  currentTrack,
  currentTime,
  lyrics,
  lyricsLoading,
  lyricOffsetMs,
  onLyricOffsetChange,
  onCopyLyrics,
  onEditLyrics,
  queue,
  currentIndex,
  duration,
  onSeek,
  onPlayFromQueue,
  onRemoveFromQueue,
  onMoveQueueItem,
  onClearQueue,
  autoWave,
  onToggleAutoWave,
  onTabChange,
  onClose,
}: Props) {
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const autoScrollPausedRef = useRef(false);
  const pauseTimerRef = useRef<number | null>(null);
  const [showJumpBtn, setShowJumpBtn] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const isSynced = Boolean(lyrics && lyrics.timestamps.length >= 2);
  const currentMs = currentTime * 1000;
  const activeLine = isSynced && lyrics ? findActiveLyricIndex(lyrics.timestamps, currentMs, lyricOffsetMs) : -1;
  const showGap = isSynced && lyrics ? isInstrumentalGap(lyrics.timestamps, activeLine, currentMs, lyricOffsetMs) : false;

  useEffect(() => {
    if (openTab === 'lyrics' && activeLine >= 0 && !autoScrollPausedRef.current) {
      activeLineRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
    activeLineRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  if (!openTab) return null;

  return (
    <aside className="np-drawer">
      <div className="np-drawer-head">
        <div className="np-tabs">
          <button
            className={`np-tab ${openTab === 'lyrics' ? 'active' : ''}`}
            onClick={() => onTabChange('lyrics')}
          >
            Текст песни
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

      <div className="np-drawer-body" onWheel={handleManualScroll} onTouchMove={handleManualScroll}>
        {showJumpBtn && openTab === 'lyrics' && isSynced && (
          <button className="lyric-jump-btn" onClick={jumpToCurrent}>
            ↓ К текущей строке
          </button>
        )}
        {openTab === 'lyrics' ? (
          !currentTrack ? (
            <div className="empty-state">Включите трек, чтобы увидеть текст</div>
          ) : lyricsLoading ? (
            <div className="empty-state">Ищем текст песни...</div>
          ) : !lyrics || (!isSynced && (!lyrics.lines || lyrics.lines.length === 0)) ? (
            <div className="empty-state">
              <div>Текст песни не найден</div>
              <button className="btn" style={{ marginTop: 12 }} onClick={onEditLyrics}>
                Добавить свой текст / LRC
              </button>
            </div>
          ) : (
            <div className="lyrics-box">
              <div className="lyrics-toolbar">
                <span className={`sync-badge ${isSynced ? 'ok' : ''}`}>
                  {isSynced ? '● Синхронизирован' : 'Без таймингов'}
                  {lyrics.source ? ` · ${lyrics.source}` : ''}
                </span>
                <div style={{ display: 'flex', gap: 2 }}>
                  <button className="icon-btn" title="Свой текст / LRC" onClick={onEditLyrics}>
                    ✎
                  </button>
                  <button className="icon-btn" title="Копировать текст" onClick={onCopyLyrics}>
                    <IconCopy size={13} />
                  </button>
                </div>
              </div>

              {isSynced && (
                <div className="offset-bar">
                  <span className="row-sub">Сдвиг:</span>
                  <button className="offset-btn" onClick={() => onLyricOffsetChange(lyricOffsetMs - 200)}>-0.2с</button>
                  <button className="offset-val" title="Сбросить сдвиг" onClick={() => onLyricOffsetChange(0)}>
                    {lyricOffsetMs === 0 ? '0.0с' : `${lyricOffsetMs > 0 ? '+' : ''}${(lyricOffsetMs / 1000).toFixed(1)}с`}
                  </button>
                  <button className="offset-btn" onClick={() => onLyricOffsetChange(lyricOffsetMs + 200)}>+0.2с</button>
                </div>
              )}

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
                className={`autowave-pill ${autoWave ? 'active' : ''}`}
                title="Автоматически подбирать похожие треки в конце очереди"
                onClick={onToggleAutoWave}
              >
                ≈ Автоволна {autoWave ? 'ВКЛ' : 'ВЫКЛ'}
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
