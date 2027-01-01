import Hls from 'hls.js';
import { useEffect, useRef, useState } from 'react';
import type { VkTrack } from '../../shared/types';
import { IconCheck, IconClose, IconPause, IconPlay, IconPlus, IconTrackNote } from './Icons';

interface Props {
  track: VkTrack | null;
  inLibrary: boolean;
  isMainPlaying: boolean;
  onPauseMain: () => void;
  onResumeMain: () => void;
  onToggleLibrary: (track: VkTrack) => void;
  onClose: () => void;
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function calcSnippetWindow(dur: number): [number, number] {
  if (!Number.isFinite(dur) || dur <= 0) return [0, 28];
  if (dur > 45) {
    const start = Math.round(dur * 0.3);
    return [start, Math.min(dur, start + 28)];
  }
  if (dur > 15) {
    const start = Math.round(dur * 0.2);
    return [start, Math.min(dur, start + 20)];
  }
  return [0, dur];
}

export function SnippetModal({
  track,
  inLibrary,
  isMainPlaying,
  onPauseMain,
  onResumeMain,
  onToggleLibrary,
  onClose,
}: Props) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const shouldResumeMainRef = useRef(false);
  const rampTimerRef = useRef<number | null>(null);
  const windowRef = useRef<[number, number]>([0, 28]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [snippetRange, setSnippetRange] = useState<[number, number]>([0, 28]);

  const cleanupAudio = () => {
    if (rampTimerRef.current !== null) {
      window.clearInterval(rampTimerRef.current);
      rampTimerRef.current = null;
    }
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        // ignore
      }
      hlsRef.current = null;
    }
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
  };

  const handleClose = () => {
    cleanupAudio();
    const resume = shouldResumeMainRef.current;
    shouldResumeMainRef.current = false;
    onClose();
    if (resume) {
      onResumeMain();
    }
  };

  useEffect(() => {
    if (!track) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.key]);

  useEffect(() => {
    if (!track) {
      cleanupAudio();
      return;
    }

    let cancelled = false;
    if (isMainPlaying && !shouldResumeMainRef.current) {
      shouldResumeMainRef.current = true;
      onPauseMain();
    }

    const baseDur = track.duration > 0 ? track.duration : 0;
    const initialWin = calcSnippetWindow(baseDur);
    windowRef.current = initialWin;
    setDuration(baseDur);
    setSnippetRange(initialWin);
    setCurrentTime(initialWin[0]);
    setError(null);
    setLoading(true);
    setIsPlaying(false);

    const fadeIn = (el: HTMLAudioElement) => {
      if (rampTimerRef.current !== null) window.clearInterval(rampTimerRef.current);
      let step = 0;
      const steps = 10;
      el.volume = 0;
      rampTimerRef.current = window.setInterval(() => {
        step += 1;
        if (!audioRef.current) return;
        audioRef.current.volume = Math.min(0.85, (step / steps) * 0.85);
        if (step >= steps && rampTimerRef.current !== null) {
          window.clearInterval(rampTimerRef.current);
          rampTimerRef.current = null;
        }
      }, 20);
    };

    const loadSnippet = async (forceRefresh: boolean) => {
      let resolved;
      try {
        resolved = await window.vkDesktop.resolveAudio(track, forceRefresh);
      } catch {
        resolved = { ok: false, url: '', isHls: false, error: 'Не удалось получить аудио для сниппета' };
      }
      if (cancelled) return;

      if (!resolved.ok || !resolved.url) {
        if (!forceRefresh) {
          void loadSnippet(true);
          return;
        }
        setLoading(false);
        setError(resolved.error || 'Не удалось получить аудио для сниппета');
        return;
      }

      const el = audioRef.current;
      if (!el) return;
      cleanupAudio();

      const src = resolved.url;
      const isHls = Boolean(resolved.isHls) || /\.m3u8(\?|$)/i.test(src);
      let netRetries = 0;
      let mediaRetries = 0;

      const seekAndPlay = () => {
        if (cancelled) return;
        const actualDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : baseDur;
        const win = calcSnippetWindow(actualDur);
        windowRef.current = win;
        if (actualDur > 0) setDuration(actualDur);
        setSnippetRange(win);
        if (actualDur > 0 && win[0] > 0) {
          try {
            el.currentTime = win[0];
          } catch {
            // ignore seek errors before buffered
          }
        }
        setCurrentTime(win[0]);
        setLoading(false);
        fadeIn(el);
        void el
          .play()
          .then(() => {
            if (!cancelled) setIsPlaying(true);
          })
          .catch(() => {
            if (!cancelled) setIsPlaying(false);
          });
      };

      if (isHls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: false,
          lowLatencyMode: false,
          backBufferLength: 4,
          maxBufferLength: 10,
          maxBufferSize: 10 * 1000 * 1000,
          startPosition: initialWin[0] > 0 ? initialWin[0] : -1,
        });
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled || hlsRef.current !== hls) return;
          seekAndPlay();
        });
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (!data.fatal || hlsRef.current !== hls || cancelled) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries < 1) {
            netRetries += 1;
            hls.startLoad();
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 1) {
            mediaRetries += 1;
            hls.recoverMediaError();
            return;
          }
          if (!forceRefresh) {
            void loadSnippet(true);
            return;
          }
          cleanupAudio();
          setLoading(false);
          setIsPlaying(false);
          setError('Не удалось воспроизвести сниппет');
        });
        hls.loadSource(src);
        hls.attachMedia(el);
      } else {
        const onError = () => {
          if (cancelled) return;
          if (!forceRefresh) {
            void loadSnippet(true);
            return;
          }
          setLoading(false);
          setIsPlaying(false);
          setError('Не удалось воспроизвести сниппет');
        };
        el.src = src;
        el.addEventListener('loadedmetadata', seekAndPlay, { once: true });
        el.addEventListener('error', onError, { once: true });
        el.load();
      }
    };

    void loadSnippet(false);

    return () => {
      cancelled = true;
      cleanupAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.key]);

  useEffect(() => {
    return () => {
      cleanupAudio();
      if (shouldResumeMainRef.current) {
        shouldResumeMainRef.current = false;
        onResumeMain();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!track) return null;

  const [winStart, winEnd] = snippetRange;
  const totalDur = duration > 0 ? duration : Math.max(winEnd, 1);
  const startPct = Math.max(0, Math.min(100, (winStart / totalDur) * 100));
  const endPct = Math.max(startPct, Math.min(100, (winEnd / totalDur) * 100));
  const playPct = Math.max(0, Math.min(100, (currentTime / totalDur) * 100));

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || loading || error) return;
    if (el.paused) {
      void el.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  return (
    <div className="snippet-modal-backdrop" onClick={handleClose}>
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0 && duration <= 0) {
            const win = calcSnippetWindow(d);
            windowRef.current = win;
            setDuration(d);
            setSnippetRange(win);
          }
        }}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          const [ws, we] = windowRef.current;
          setCurrentTime(t);
          if (we > ws && t >= we) {
            try {
              e.currentTarget.currentTime = ws;
            } catch {
              // ignore
            }
          }
        }}
        onEnded={() => {
          const el = audioRef.current;
          if (!el) return;
          try {
            el.currentTime = windowRef.current[0];
            void el.play().catch(() => {});
          } catch {
            // ignore
          }
        }}
      />

      <div className="snippet-modal-shell" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="snippet-close-btn"
          title="Закрыть сниппет"
          aria-label="Закрыть"
          onClick={handleClose}
        >
          <IconClose size={18} />
        </button>

        <div className="snippet-modal-card">
          <div className="snippet-modal-heading">Сейчас играет сниппет</div>

          <div
            className={`snippet-cover-wrap ${isPlaying ? 'playing' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={isPlaying ? 'Пауза' : 'Воспроизвести сниппет'}
            onClick={togglePlay}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                togglePlay();
              }
            }}
          >
            {track.coverUrl ? (
              <img className="snippet-cover-img" src={track.coverUrl} alt={track.title} />
            ) : (
              <div className="snippet-cover-fallback">
                <IconTrackNote size={52} />
              </div>
            )}
            <div className={`snippet-cover-overlay ${loading || !isPlaying ? 'visible' : ''}`}>
              {loading ? (
                <div className="spinner" />
              ) : isPlaying ? (
                <IconPause size={28} />
              ) : (
                <IconPlay size={28} />
              )}
            </div>
          </div>

          <div className="snippet-meta-row">
            <div className="snippet-meta-text">
              <div className="snippet-title">{track.title}</div>
              <div className="snippet-artist">{track.artist}</div>
            </div>
            <button
              type="button"
              className={`snippet-lib-btn ${inLibrary ? 'in-lib' : ''}`}
              title={inLibrary ? 'Удалить из моей музыки' : 'Добавить в мою музыку'}
              onClick={() => onToggleLibrary(track)}
            >
              {inLibrary ? <IconCheck size={18} /> : <IconPlus size={18} />}
            </button>
          </div>

          {error ? (
            <div className="snippet-error">{error}</div>
          ) : (
            <div className="snippet-timeline-wrap">
              <div className="snippet-timeline" aria-hidden="true">
                <div className="snippet-timeline-track" />
                <div
                  className="snippet-timeline-window"
                  style={{ left: `${startPct}%`, width: `${Math.max(2, endPct - startPct)}%` }}
                />
                <div
                  className="snippet-timeline-progress"
                  style={{
                    left: `${startPct}%`,
                    width: `${Math.max(0, Math.min(endPct - startPct, playPct - startPct))}%`,
                  }}
                />
                <span className="snippet-marker" style={{ left: `${startPct}%` }} />
                <span className="snippet-marker" style={{ left: `${endPct}%` }} />
              </div>
              <div className="snippet-time-row">
                <span>{fmtTime(currentTime)}</span>
                <span>{fmtTime(totalDur)}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
