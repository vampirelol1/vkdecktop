import Hls from 'hls.js';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import type {
  FocusLayout,
  RepeatMode,
  SyncedLyricLine,
  VkLyricsResult,
  VkTrack,
  VkVideoClip,
} from '../../shared/types';
import { findActiveLyricIndex } from '../utils/lyricsHelper';
import { toCachedCoverUrl } from '../utils/coverCache';
import { ArtistLinks } from './ArtistLinks';
import { SmoothCover } from './SmoothCover';
import {
  IconClose,
  IconHeart,
  IconHeartFilled,
  IconMute,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconShuffle,
  IconThumbDown,
  IconTrackNote,
  IconVolume,
} from './Icons';

interface Props {
  open: boolean;
  track: VkTrack;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  queue: VkTrack[];
  currentIndex: number;
  lyrics: VkLyricsResult | null;
  lyricsLoading: boolean;
  lyricOffsetMs?: number;
  isInLibrary: boolean;
  volume: number;
  muted: boolean;
  palette: [string, string, string, string] | null;
  cinemaBeatGlow: boolean;
  markReplaced?: boolean;
  onLayoutChange: (next: FocusLayout) => void;
  getAnalyser: () => AnalyserNode | null;
  onClose: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onShuffle: () => void;
  onRepeat: () => void;
  onSeek: (ratio: number) => void;
  onToggleLike: () => void;
  onDislike?: (track: VkTrack) => void;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
  onArtistClick: (name: string, id?: string) => void;
  onPlayFromQueue: (tracks: VkTrack[], idx: number) => void;
  onMoveQueueItem: (from: number, to: number) => void;
}

interface WordToken {
  text: string;
  begin: number;
  end: number;
  isAdlib: boolean;
  isAccent: boolean;
}

interface PinnedVideoChoice {
  mode: 'clip' | 'local' | 'none';
  clipId?: string;
  localUrl?: string;
}

const PINNED_VIDEOS_KEY = 'vexa_track_videos';
const clipSearchCache = new Map<string, VkVideoClip[]>();

function readPinnedVideos(): Record<string, PinnedVideoChoice> {
  try {
    const raw = localStorage.getItem(PINNED_VIDEOS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PinnedVideoChoice>) : {};
  } catch {
    return {};
  }
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function buildWordTokens(item: SyncedLyricLine, nextBeginMs?: number): WordToken[] {
  const effectiveEnd = Math.max(
    item.begin + 1200,
    Math.min(
      nextBeginMs && nextBeginMs > item.begin ? nextBeginMs : item.end,
      item.begin + Math.max(2400, Math.min(7200, item.line.length * 95))
    )
  );

  // Use native word-level timestamps when available (TTML / Enhanced LRC)
  if (item.words && item.words.length >= 2) {
    let parenDepth = 0;
    return item.words.map((w, idx) => {
      const opens = (w.text.match(/\(/g) || []).length;
      const closes = (w.text.match(/\)/g) || []).length;
      const isAdlib = parenDepth > 0 || w.text.startsWith('(') || w.text.endsWith(')');
      parenDepth = Math.max(0, parenDepth + opens - closes);
      return {
        text: w.text,
        begin: w.begin,
        end: Math.max(w.begin + 120, w.end),
        isAdlib,
        isAccent: idx === 0 && !isAdlib,
      };
    });
  }

  const rawWords = item.line.split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return [];

  let parenDepth = 0;
  const meta = rawWords.map((txt, idx) => {
    const opens = (txt.match(/\(/g) || []).length;
    const closes = (txt.match(/\)/g) || []).length;
    const isAdlib = parenDepth > 0 || txt.startsWith('(') || txt.endsWith(')');
    parenDepth = Math.max(0, parenDepth + opens - closes);
    const punctBonus = /[,—–;:]/.test(txt) ? 2.4 : /[.?!]/.test(txt) ? 1.8 : 0;
    const weight = Math.max(2.0, txt.replace(/[^\p{L}\p{N}]/gu, '').length) + punctBonus;
    return {
      text: txt,
      isAdlib,
      weight,
      isAccent: !isAdlib && (idx === 0 || (rawWords.length >= 5 && idx === Math.floor(rawWords.length / 2))),
    };
  });

  const totalWeight = meta.reduce((acc, m) => acc + m.weight, 0) || 1;
  const span = Math.max(800, effectiveEnd - item.begin - 260);
  let cursor = item.begin;
  return meta.map((m, idx) => {
    const dur = (m.weight / totalWeight) * span;
    const begin = cursor;
    const end = idx === meta.length - 1 ? effectiveEnd : cursor + dur;
    cursor = end;
    return {
      text: m.text,
      begin,
      end,
      isAdlib: m.isAdlib,
      isAccent: m.isAccent,
    };
  });
}

export function CinemaMode({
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
  lyricOffsetMs = 0,
  isInLibrary,
  volume,
  muted,
  palette,
  cinemaBeatGlow,
  markReplaced = true,
  onLayoutChange,
  getAnalyser,
  onClose,
  onTogglePlay,
  onNext,
  onPrev,
  onShuffle,
  onRepeat,
  onSeek,
  onToggleLike,
  onDislike,
  onVolumeChange,
  onToggleMute,
  onArtistClick,
  onPlayFromQueue,
  onMoveQueueItem,
}: Props) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoHlsRef = useRef<Hls | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const controlsHoveredRef = useRef(false);
  const scrubActiveRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const [clips, setClips] = useState<VkVideoClip[]>([]);
  const [activeChoice, setActiveChoice] = useState<PinnedVideoChoice | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [clipFallbackIdx, setClipFallbackIdx] = useState(0);
  const [isIdle, setIsIdle] = useState(false);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [browseIdx, setBrowseIdx] = useState<number | null>(null);
  const browseTimerRef = useRef<number | null>(null);
  const wheelAccumRef = useRef(0);

  useEffect(() => {
    setBrowseIdx(null);
    if (browseTimerRef.current !== null) {
      window.clearTimeout(browseTimerRef.current);
      browseTimerRef.current = null;
    }
  }, [currentIndex]);

  useEffect(() => {
    return () => {
      if (browseTimerRef.current !== null) {
        window.clearTimeout(browseTimerRef.current);
        browseTimerRef.current = null;
      }
    };
  }, []);

  const prevTimeRef = useRef(currentTime);
  useEffect(() => {
    const prev = prevTimeRef.current;
    prevTimeRef.current = currentTime;
    const v = videoRef.current;
    if (v && v.duration > 30 && Math.abs(currentTime - prev) > 3.5) {
      try {
        v.currentTime = currentTime % v.duration;
      } catch {
        // Ignore seek errors
      }
    }
  }, [currentTime]);

  // Smooth 60fps interpolated playback clock for fluid word-by-word lyrics reveal
  void cinemaBeatGlow;
  void getAnalyser;

  const isSynced = Boolean(lyrics && lyrics.timestamps.length >= 2);
  const timeSyncRef = useRef({ baseTime: currentTime, perfNow: performance.now(), playing: isPlaying });
  const [liveTimeMs, setLiveTimeMs] = useState(currentTime * 1000);

  useEffect(() => {
    timeSyncRef.current = {
      baseTime: currentTime,
      perfNow: performance.now(),
      playing: isPlaying,
    };
    setLiveTimeMs(currentTime * 1000);
  }, [currentTime, isPlaying, track.key]);

  useEffect(() => {
    if (!open || !isPlaying || !isSynced) return;
    let timerId: number | null = null;
    const syncTime = () => {
      const s = timeSyncRef.current;
      const elapsedSec = s.playing ? Math.max(0, (performance.now() - s.perfNow) / 1000) : 0;
      setLiveTimeMs((s.baseTime + elapsedSec) * 1000);
    };
    const startTimer = () => {
      if (document.hidden || timerId !== null) return;
      timerId = window.setInterval(() => {
        if (!document.hidden) syncTime();
      }, 75);
    };
    const stopTimer = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };
    const onVis = () => {
      if (document.hidden) {
        stopTimer();
      } else {
        syncTime();
        startTimer();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    startTimer();
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      stopTimer();
    };
  }, [open, isPlaying, isSynced]);

  // Auto-hide UI after 3.5s inactivity while playing (never hide under hovered controls)
  const resetIdle = useCallback(() => {
    setIsIdle(false);
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    if (!isPlaying || controlsHoveredRef.current || scrubActiveRef.current) return;
    idleTimerRef.current = window.setTimeout(() => {
      if (!controlsHoveredRef.current && !scrubActiveRef.current) {
        setIsIdle(true);
      }
    }, 3500);
  }, [isPlaying]);

  useEffect(() => {
    resetIdle();
    return () => {
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    };
  }, [resetIdle]);

  // Fetch exact song music video clips from VK Video
  useEffect(() => {
    if (!open || track.isRadio) {
      setClips([]);
      return;
    }
    const pinned = readPinnedVideos()[track.key] ?? null;
    setActiveChoice(pinned);
    setClipFallbackIdx(0);
    setVideoReady(false);
    setVideoError(false);

    const cached = clipSearchCache.get(track.key);
    if (cached) {
      setClips(cached);
      return;
    }

    let cancelled = false;
    setClips([]);
    void window.vkDesktop
      .searchMusicVideo(track.artist, track.title, Math.round(track.duration || 0))
      .then((res) => {
        if (cancelled) return;
        const list = res?.clips ?? [];
        clipSearchCache.set(track.key, list);
        setClips(list);
      })
      .catch(() => {
        if (!cancelled) setClips([]);
      });

    return () => {
      cancelled = true;
    };
  }, [open, track.key, track.artist, track.title, track.duration, track.isRadio]);

  const activeClip = useMemo(() => {
    if (activeChoice?.mode === 'none') return null;
    if (activeChoice?.mode === 'local' && activeChoice.localUrl) {
      return {
        id: 'local',
        ownerId: 0,
        title: 'Свой видеофайл',
        duration: 0,
        views: 0,
        thumbnailUrl: '',
        videoUrl: activeChoice.localUrl,
        isHls: /\.m3u8(\?|$)/i.test(activeChoice.localUrl),
        quality: 'LOCAL',
      } satisfies VkVideoClip;
    }
    if (activeChoice?.mode === 'clip' && activeChoice.clipId) {
      return clips.find((c) => c.id === activeChoice.clipId) ?? clips[0] ?? null;
    }
    return clips[clipFallbackIdx] ?? clips[0] ?? null;
  }, [activeChoice, clips, clipFallbackIdx]);

  // Bind MP4 / HLS stream to background <video>
  useEffect(() => {
    const video = videoRef.current;
    const releaseVideo = (el: HTMLVideoElement | null) => {
      if (videoHlsRef.current) {
        try { videoHlsRef.current.detachMedia(); } catch { /* ignore */ }
        try { videoHlsRef.current.destroy(); } catch { /* ignore */ }
        videoHlsRef.current = null;
      }
      if (el) {
        el.pause();
        el.removeAttribute('src');
        el.load();
      }
    };
    releaseVideo(video);
    if (!video || !activeClip?.videoUrl) {
      setVideoReady(false);
      return;
    }

    setVideoReady(false);
    setVideoError(false);

    const onLoadedMeta = () => {
      const targetDur = duration || track.duration || 0;
      if (
        activeClip.id !== 'local' &&
        video.duration > 30 &&
        targetDur > 0 &&
        video.duration > targetDur + 15
      ) {
        video.currentTime = 3;
      } else if (currentTime > 1 && video.duration > 20) {
        video.currentTime = currentTime % video.duration;
      }
    };
    const onCanPlay = () => {
      setVideoReady(true);
      if (isPlaying) {
        void video.play().catch(() => {});
      }
    };
    const onError = () => {
      if (!activeChoice && clipFallbackIdx + 1 < clips.length) {
        setClipFallbackIdx((n) => n + 1);
        return;
      }
      setVideoError(true);
      setVideoReady(false);
    };

    video.addEventListener('loadedmetadata', onLoadedMeta);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('error', onError);

    if (activeClip.isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: false,
        lowLatencyMode: false,
        capLevelToPlayerSize: true,
        backBufferLength: 2,
        maxBufferLength: 6,
        maxMaxBufferLength: 10,
        maxBufferSize: 6 * 1000 * 1000,
      });
      videoHlsRef.current = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, (_ev, data) => {
        if (videoHlsRef.current !== hls) return;
        const levels = data?.levels ?? [];
        let capIdx = -1;
        for (let i = 0; i < levels.length; i++) {
          const h = levels[i]?.height || 0;
          if (h > 0 && h <= 720) capIdx = i;
        }
        if (capIdx >= 0) hls.autoLevelCapping = capIdx;
      });
      hls.loadSource(activeClip.videoUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          if (!activeChoice && clipFallbackIdx + 1 < clips.length) {
            setClipFallbackIdx((n) => n + 1);
            return;
          }
          setVideoError(true);
          setVideoReady(false);
        }
      });
    } else {
      video.src = activeClip.videoUrl;
      video.load();
    }

    return () => {
      video.removeEventListener('loadedmetadata', onLoadedMeta);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onError);
      releaseVideo(video);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeClip?.videoUrl, activeClip?.isHls, track.key]);

  // Keep video play/pause synced with audio
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeClip?.videoUrl || videoError) return;
    if (isPlaying) {
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [isPlaying, activeClip?.videoUrl, videoError]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const activeIdx = isSynced && lyrics ? findActiveLyricIndex(lyrics.timestamps, liveTimeMs, lyricOffsetMs) : -1;
  const activeLineObj = isSynced && lyrics && activeIdx >= 0 ? lyrics.timestamps[activeIdx] : null;
  const nextBeginMs =
    isSynced && lyrics && activeIdx >= 0 && lyrics.timestamps[activeIdx + 1]
      ? lyrics.timestamps[activeIdx + 1].begin
      : undefined;

  const wordTokens = useMemo(() => {
    if (!activeLineObj) return [];
    return buildWordTokens(activeLineObj, nextBeginMs);
  }, [activeLineObj, nextBeginMs]);

  const effectiveLineEnd = useMemo(() => {
    if (!activeLineObj) return 0;
    const rawEnd = nextBeginMs && nextBeginMs > activeLineObj.begin ? nextBeginMs : activeLineObj.end;
    return Math.max(
      activeLineObj.begin + 1200,
      Math.min(rawEnd, activeLineObj.begin + Math.max(2600, Math.min(7800, activeLineObj.line.length * 105)))
    );
  }, [activeLineObj, nextBeginMs]);

  const adjustedMs = liveTimeMs + lyricOffsetMs;
  const isExiting = Boolean(
    activeLineObj && nextBeginMs && adjustedMs >= nextBeginMs - 260 && adjustedMs < nextBeginMs + 140
  );
  const isLineExpired = Boolean(activeLineObj && !nextBeginMs && adjustedMs > effectiveLineEnd + 900);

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

  const handleSeekWithVideo = (ratio: number) => {
    onSeek(ratio);
    const v = videoRef.current;
    if (v && v.duration > 30 && duration > 0) {
      try {
        v.currentTime = (ratio * duration) % v.duration;
      } catch {
        // Ignore seek errors on unready streams
      }
    }
  };

  const handleSeekPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (duration <= 0 || track.isRadio) return;
    e.preventDefault();
    dragCleanupRef.current?.();
    scrubActiveRef.current = true;
    setIsIdle(false);
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    setScrubRatio(ratioFromClientX(e.clientX));
    const onMove = (ev: globalThis.PointerEvent) => setScrubRatio(ratioFromClientX(ev.clientX));
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      dragCleanupRef.current = null;
      scrubActiveRef.current = false;
      resetIdle();
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      const r = ratioFromClientX(ev.clientX);
      setScrubRatio(null);
      handleSeekWithVideo(r);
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

  const safeCurrentIdx = queue.length > 0 ? Math.max(0, Math.min(queue.length - 1, currentIndex)) : 0;
  const centerIdx =
    browseIdx !== null && queue.length > 0
      ? Math.max(0, Math.min(queue.length - 1, browseIdx))
      : safeCurrentIdx;

  const miniQueueItems = useMemo(() => {
    if (queue.length === 0) return [];
    const start = Math.max(0, centerIdx - 4);
    const end = Math.min(queue.length - 1, centerIdx + 4);
    const items: Array<{ track: VkTrack; absIdx: number; isCurrent: boolean; rel: number }> = [];
    for (let absIdx = start; absIdx <= end; absIdx++) {
      const item = queue[absIdx];
      if (!item) continue;
      items.push({
        track: item,
        absIdx,
        isCurrent: absIdx === currentIndex,
        rel: absIdx - centerIdx,
      });
    }
    return items;
  }, [queue, currentIndex, centerIdx]);

  const wheelSlotStyle = (rel: number): CSSProperties => {
    const absRel = Math.abs(rel);
    const dir = Math.sign(rel);
    let y = 0;
    let x = 0;
    let scale = 1;
    let opacity = 1;
    let zIndex = 5;
    let pointerEvents: CSSProperties['pointerEvents'] = 'auto';
    if (absRel === 1) {
      y = dir * 66;
      x = 4;
      scale = 0.85;
      opacity = 0.82;
      zIndex = 4;
    } else if (absRel === 2) {
      y = dir * 120;
      x = 9;
      scale = 0.72;
      opacity = 0.56;
      zIndex = 3;
    } else if (absRel === 3) {
      y = dir * 166;
      x = 14;
      scale = 0.6;
      opacity = 0.3;
      zIndex = 2;
    } else if (absRel >= 4) {
      y = dir * 204;
      x = 18;
      scale = 0.5;
      opacity = 0;
      zIndex = 1;
      pointerEvents = 'none';
    }
    return {
      transform: `translate3d(${x}px, ${y}px, 0) scale(${scale})`,
      opacity,
      zIndex,
      pointerEvents,
    };
  };

  const scheduleBrowseSnapBack = (delayMs: number) => {
    if (browseTimerRef.current !== null) window.clearTimeout(browseTimerRef.current);
    browseTimerRef.current = window.setTimeout(() => {
      setBrowseIdx(null);
      browseTimerRef.current = null;
    }, delayMs);
  };

  const rootStyle = (palette
    ? {
        '--fm-c1': palette[0],
        '--fm-c2': palette[1],
        '--fm-c3': palette[2],
        '--fm-c4': palette[3],
        '--cinema-accent': palette[1] || palette[0],
      }
    : { '--cinema-accent': 'var(--accent)' }) as unknown as CSSProperties;

  const videoActive = videoReady && !videoError && Boolean(activeClip);

  return (
    <div
      ref={rootRef}
      className={`focus-overlay cinema-overlay ${isIdle ? 'cinema-idle' : ''}`}
      style={rootStyle}
      onMouseMove={resetIdle}
      onPointerDown={resetIdle}
      onKeyDown={resetIdle}
    >
      {/* Layer 1: Cover Mesh + Breathing Cover Fallback (unmounted behind active video) */}
      {!videoActive && (
        <>
          <div className={`focus-mesh ${isPlaying ? 'playing' : ''}`} aria-hidden="true">
            <span className="focus-orb o1" />
            <span className="focus-orb o2" />
            <span className="focus-orb o3" />
            <span className="focus-orb o4" />
          </div>
          {track.coverUrl && (
            <div
              className={`cinema-cover-fallback cinema-living-cover ${isPlaying ? 'playing' : ''}`}
              style={{ backgroundImage: `url("${toCachedCoverUrl(track.coverUrl || track.thumbUrl)}")` }}
              aria-hidden="true"
            />
          )}
        </>
      )}

      {/* Layer 1b: Real Music Video Clip (muted, synced) */}
      <video
        ref={videoRef}
        className={`cinema-video ${videoActive ? 'visible' : ''}`}
        muted
        loop
        playsInline
        autoPlay
        preload="metadata"
      />
      <div className="cinema-scrim" aria-hidden="true" />

      {/* Top Controls (auto-hide on idle) */}
      <div
        className="cinema-top-bar"
        onMouseEnter={() => {
          controlsHoveredRef.current = true;
          setIsIdle(false);
          if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
        }}
        onMouseLeave={() => {
          controlsHoveredRef.current = false;
          resetIdle();
        }}
      >
        <div className="cinema-top-right">
          <div className="focus-layout-switch" role="group" aria-label="Вид полноэкранного плеера">
            <button
              type="button"
              className="focus-layout-btn"
              onClick={() => onLayoutChange('classic')}
            >
              Классика
            </button>
            <button
              type="button"
              className="focus-layout-btn active"
              onClick={() => onLayoutChange('cinema')}
            >
              Кино
            </button>
          </div>
          <button type="button" className="cinema-close-btn" title="Закрыть" onClick={onClose}>
            <IconClose size={20} />
          </button>
        </div>
      </div>

      {/* Layer 2: Center Word-by-Word Kinetic Lyrics */}
      <div className="cinema-lyrics-stage">
        {lyricsLoading ? (
          <div className="cinema-lyrics-hint">Ищем текст песни...</div>
        ) : isSynced && activeLineObj && !isLineExpired ? (
          <div
            key={`${track.key}-${activeIdx}`}
            className={`cinema-phrase ${isExiting ? 'exiting' : ''}`}
          >
            {wordTokens.map((w, wi) => {
              const revealed = adjustedMs >= w.begin - 40;
              const isCurrent = revealed && adjustedMs <= w.end + 140;
              return (
                <span
                  key={`${wi}-${w.text}`}
                  className={`cinema-word ${revealed ? 'in' : ''} ${isCurrent ? 'now' : ''} ${w.isAdlib ? 'adlib' : ''} ${w.isAccent ? 'accent' : ''}`}
                >
                  {w.text}{' '}
                </span>
              );
            })}
          </div>
        ) : !isSynced && lyrics?.lines && lyrics.lines.length > 0 ? (
          <div className="cinema-lyrics-hint">У этого трека текст без таймингов</div>
        ) : null}
      </div>

      {/* Layer 4: Left-Center Animated Wheel Queue (draggable reorder + wheel browse) */}
      {miniQueueItems.length > 0 && (
        <div
          className="cinema-mini-queue cinema-wheel-queue"
          aria-label="Очередь воспроизведения"
          onWheel={(e) => {
            if (queue.length <= 1) return;
            e.preventDefault();
            e.stopPropagation();
            resetIdle();
            wheelAccumRef.current += e.deltaY;
            if (Math.abs(wheelAccumRef.current) >= 32) {
              const dir = Math.sign(wheelAccumRef.current);
              wheelAccumRef.current = 0;
              setBrowseIdx((prev) => {
                const base = prev !== null ? prev : safeCurrentIdx;
                return Math.max(0, Math.min(queue.length - 1, base + dir));
              });
            }
            scheduleBrowseSnapBack(2200);
          }}
          onMouseEnter={() => {
            controlsHoveredRef.current = true;
            setIsIdle(false);
            if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
          }}
          onMouseLeave={() => {
            controlsHoveredRef.current = false;
            if (browseIdx !== null) scheduleBrowseSnapBack(900);
            resetIdle();
          }}
        >
          {miniQueueItems.map(({ track: qt, absIdx, isCurrent, rel }) => (
            <div
              key={`${qt.key}-cq-${absIdx}`}
              draggable
              onDragStart={() => setDragIdx(absIdx)}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverIdx !== absIdx) setDragOverIdx(absIdx);
              }}
              onDragLeave={() => {
                if (dragOverIdx === absIdx) setDragOverIdx(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (dragIdx !== null && dragIdx !== absIdx) {
                  onMoveQueueItem(dragIdx, absIdx);
                }
                setDragIdx(null);
                setDragOverIdx(null);
              }}
              onDragEnd={() => {
                setDragIdx(null);
                setDragOverIdx(null);
              }}
              onClick={() => {
                if (browseTimerRef.current !== null) {
                  window.clearTimeout(browseTimerRef.current);
                  browseTimerRef.current = null;
                }
                setBrowseIdx(null);
                onPlayFromQueue(queue, absIdx);
              }}
              className={`cinema-q-item ${isCurrent ? 'current' : ''} ${rel === 0 ? 'centered' : ''} ${dragOverIdx === absIdx && dragIdx !== absIdx ? 'drag-over' : ''}`}
              style={wheelSlotStyle(rel)}
            >
              {qt.coverUrl ? (
                <img className="cinema-q-cover" src={toCachedCoverUrl(qt.thumbUrl || qt.coverUrl)} alt="" decoding="async" />
              ) : (
                <div className="cinema-q-cover fallback"><IconTrackNote size={18} /></div>
              )}
              <div className="cinema-q-meta">
                <div className="cinema-q-title-row">
                  <span className="cinema-q-title">{qt.title}</span>
                  {markReplaced && qt.isReplaced && (
                    <span className="replaced-pill" title="Подменён FckCensor VK">⇄</span>
                  )}
                </div>
                <div className="cinema-q-artist">{qt.artist}</div>
              </div>
              {isCurrent && isPlaying && (
                <div className="eq-bars mini" aria-hidden="true">
                  <span /><span /><span />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Layer 5: Bottom-Center Floating Glass Player Capsule */}
      <div
        className="cinema-player-pill"
        onMouseEnter={() => {
          controlsHoveredRef.current = true;
          setIsIdle(false);
          if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
        }}
        onMouseLeave={() => {
          controlsHoveredRef.current = false;
          resetIdle();
        }}
      >
        <div className="cinema-pill-track">
          <SmoothCover
            src={track.thumbUrl || track.coverUrl}
            className="cinema-pill-cover"
            keepPrevious
            fallback={<div className="cinema-pill-cover fallback"><IconTrackNote size={18} /></div>}
          />
          <div className="cinema-pill-meta">
            <div className="cinema-pill-title-row">
              <span className="cinema-pill-title">{track.title}</span>
              {markReplaced && track.isReplaced && (
                <span className="replaced-pill" title="Подменён FckCensor VK">⇄</span>
              )}
            </div>
            <div className="cinema-pill-artists">
              <ArtistLinks
                track={track}
                linkClassName="cinema-pill-artist"
                beforeClick={onClose}
                onArtistClick={onArtistClick}
              />
            </div>
          </div>
          {!track.isRadio && !track.localPath && (
            <>
              <button
                type="button"
                className={`focus-heart-btn ${isInLibrary ? 'liked' : ''}`}
                title={isInLibrary ? 'Удалить из «Моей музыки»' : 'Добавить в «Мою музыку»'}
                onClick={onToggleLike}
              >
                {isInLibrary ? <IconHeartFilled size={16} /> : <IconHeart size={16} />}
              </button>
              {onDislike && (
                <button
                  type="button"
                  className="focus-dislike-btn"
                  title="Не нравится"
                  onClick={() => onDislike(track)}
                >
                  <IconThumbDown size={15} />
                </button>
              )}
            </>
          )}
        </div>

        <div className="cinema-pill-center">
          <span className="cinema-pill-time">
            {track.isRadio ? 'LIVE' : fmtTime(scrubRatio !== null ? scrubRatio * duration : currentTime)}
          </span>
          <div
            ref={seekBarRef}
            className="cinema-pill-seek"
            onPointerDown={handleSeekPointerDown}
          >
            <div className="cinema-pill-seek-fill" style={{ width: `${progress * 100}%` }} />
          </div>
          <span className="cinema-pill-time">
            {track.isRadio ? 'ЭФИР' : fmtTime(duration)}
          </span>
        </div>

        <div className="cinema-pill-controls">
          <button
            type="button"
            className={`pb-btn ${shuffle ? 'active' : ''}`}
            title="Перемешать"
            onClick={onShuffle}
          >
            <IconShuffle size={15} />
          </button>
          <button type="button" className="pb-btn" title="Предыдущий" onClick={onPrev}>
            <IconPrev size={17} />
          </button>
          <button type="button" className="cinema-play-btn" title="Пауза / Воспроизведение" onClick={onTogglePlay}>
            {isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
          </button>
          <button type="button" className="pb-btn" title="Следующий" onClick={onNext}>
            <IconNext size={17} />
          </button>
          <button
            type="button"
            className={`pb-btn ${repeat !== 'off' ? 'active' : ''}`}
            title="Повтор"
            onClick={onRepeat}
          >
            <IconRepeat size={15} />
            {repeat === 'one' && <span className="repeat-one">1</span>}
          </button>
        </div>

        <div
          className="cinema-pill-right"
          onWheel={(e) => {
            e.preventDefault();
            onVolumeChange(Math.max(0, Math.min(1, volume + (e.deltaY < 0 ? 0.05 : -0.05))));
          }}
        >
          <button type="button" className="pb-btn" title="Без звука" onClick={onToggleMute}>
            {muted || volume <= 0.01 ? <IconMute size={15} /> : <IconVolume size={15} />}
          </button>
          <input
            className="cinema-vol-slider"
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={muted ? 0 : volume}
            onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
          />
        </div>
      </div>
    </div>
  );
}
