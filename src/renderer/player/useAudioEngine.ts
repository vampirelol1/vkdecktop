import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { EQ_BANDS } from '../../shared/defaults';
import type { EqSettings, RepeatMode, SleepTimerMode, VkTrack } from '../../shared/types';

export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

const SESSION_KEY = 'vkx_session';

interface SavedSession {
  queue: VkTrack[];
  currentIndex: number;
  currentTime: number;
  shuffle: boolean;
  repeat: RepeatMode;
  playbackRate: number;
  preservesPitch: boolean;
}

function readSavedSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<SavedSession>;
    if (!Array.isArray(s.queue) || s.queue.length === 0) return null;
    const idx = Math.max(0, Math.min(s.queue.length - 1, Number(s.currentIndex) || 0));
    return {
      queue: s.queue.slice(0, 80),
      currentIndex: idx,
      currentTime: Math.max(0, Number(s.currentTime) || 0),
      shuffle: Boolean(s.shuffle),
      repeat: s.repeat === 'all' || s.repeat === 'one' ? s.repeat : 'off',
      playbackRate: Math.max(0.5, Math.min(2, Number(s.playbackRate) || 1)),
      preservesPitch: s.preservesPitch !== false,
    };
  } catch {
    return null;
  }
}

export interface AudioEngineState {
  queue: VkTrack[];
  currentIndex: number;
  currentTrack: VkTrack | null;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  playbackRate: number;
  preservesPitch: boolean;
  loopA: number | null;
  loopB: number | null;
  error: string | null;
  sleepMode: SleepTimerMode;
  sleepRemainingSec: number;
}

export function useAudioEngine(
  initialVolume: number | undefined,
  eq: EqSettings,
  onVolumePersist: (v: number) => void,
  onTrackStarted?: (track: VkTrack) => void,
  crossfadeSec = 0,
  onQueueEnd?: (lastTrack: VkTrack) => Promise<VkTrack[]>
) {
  const initialSessionRef = useRef<SavedSession | null>(readSavedSession());
  const pendingResumeTimeRef = useRef<number | null>(
    initialSessionRef.current && initialSessionRef.current.currentTime > 1
      ? initialSessionRef.current.currentTime
      : null
  );
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const preampRef = useRef<GainNode | null>(null);
  const bassBoostRef = useRef<BiquadFilterNode | null>(null);
  const dryGainRef = useRef<GainNode | null>(null);
  const wetGainRef = useRef<GainNode | null>(null);
  const fadeGainRef = useRef<GainNode | null>(null);
  const convolverRef = useRef<ConvolverNode | null>(null);
  const impulseBuffersRef = useRef<{ studio?: AudioBuffer; hall?: AudioBuffer }>({});
  const crossfadeSecRef = useRef(crossfadeSec);
  const lastReportAtRef = useRef(0);
  const playRequestIdRef = useRef(0);
  const retriedReqRef = useRef<number>(-1);
  const volumeHydratedRef = useRef(false);
  const lastHistoryKeyRef = useRef<string | null>(null);
  const hlsNetRetriesRef = useRef(0);

  const [queue, setQueue] = useState<VkTrack[]>(() => initialSessionRef.current?.queue ?? []);
  const [currentIndex, setCurrentIndex] = useState(() => initialSessionRef.current?.currentIndex ?? -1);
  const [currentTrack, setCurrentTrack] = useState<VkTrack | null>(() => {
    const s = initialSessionRef.current;
    return s ? (s.queue[s.currentIndex] ?? null) : null;
  });
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(() => initialSessionRef.current?.currentTime ?? 0);
  const [duration, setDuration] = useState(() => {
    const s = initialSessionRef.current;
    return s ? (s.queue[s.currentIndex]?.duration ?? 0) : 0;
  });
  const [volume, setVolumeState] = useState(
    typeof initialVolume === 'number' && Number.isFinite(initialVolume)
      ? Math.max(0, Math.min(1, initialVolume))
      : 0.85
  );
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(() => initialSessionRef.current?.shuffle ?? false);
  const [repeat, setRepeat] = useState<RepeatMode>(() => initialSessionRef.current?.repeat ?? 'off');
  const [playbackRate, setPlaybackRateState] = useState<number>(() => initialSessionRef.current?.playbackRate ?? 1);
  const [preservesPitch, setPreservesPitchState] = useState<boolean>(() => initialSessionRef.current?.preservesPitch ?? true);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sleepMode, setSleepModeState] = useState<SleepTimerMode>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);

  const queueRef = useRef<VkTrack[]>(queue);
  const indexRef = useRef(currentIndex);
  const shuffleRef = useRef(shuffle);
  const repeatRef = useRef<RepeatMode>(repeat);
  const trackRef = useRef<VkTrack | null>(currentTrack);
  const sleepModeRef = useRef<SleepTimerMode>('off');
  const playbackRateRef = useRef<number>(playbackRate);
  const preservesPitchRef = useRef<boolean>(preservesPitch);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  const eqRef = useRef<EqSettings>(eq);
  const onTrackStartedRef = useRef(onTrackStarted);
  const onQueueEndRef = useRef(onQueueEnd);

  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => { indexRef.current = currentIndex; }, [currentIndex]);
  useEffect(() => { shuffleRef.current = shuffle; }, [shuffle]);
  useEffect(() => { repeatRef.current = repeat; }, [repeat]);
  useEffect(() => { trackRef.current = currentTrack; }, [currentTrack]);
  useEffect(() => { sleepModeRef.current = sleepMode; }, [sleepMode]);
  useEffect(() => { playbackRateRef.current = playbackRate; }, [playbackRate]);
  useEffect(() => { preservesPitchRef.current = preservesPitch; }, [preservesPitch]);
  useEffect(() => { loopARef.current = loopA; }, [loopA]);
  useEffect(() => { loopBRef.current = loopB; }, [loopB]);
  useEffect(() => { onTrackStartedRef.current = onTrackStarted; }, [onTrackStarted]);
  useEffect(() => { onQueueEndRef.current = onQueueEnd; }, [onQueueEnd]);
  useEffect(() => { crossfadeSecRef.current = Math.max(0, Math.min(8, Number(crossfadeSec) || 0)); }, [crossfadeSec]);

  const persistSession = useCallback((timeOverride?: number) => {
    try {
      const q = queueRef.current;
      if (q.length === 0) {
        localStorage.removeItem(SESSION_KEY);
        return;
      }
      const cur = Math.max(0, Math.min(q.length - 1, indexRef.current));
      const start = q.length > 80 ? Math.max(0, Math.min(q.length - 80, cur - 20)) : 0;
      const sliced = q.slice(start, start + 80);
      const savedTime =
        timeOverride ??
        (pendingResumeTimeRef.current !== null
          ? pendingResumeTimeRef.current
          : audioRef.current?.currentTime || 0);
      const payload: SavedSession = {
        queue: sliced,
        currentIndex: cur - start,
        currentTime: Number.isFinite(savedTime) ? savedTime : 0,
        shuffle: shuffleRef.current,
        repeat: repeatRef.current,
        playbackRate: playbackRateRef.current,
        preservesPitch: preservesPitchRef.current,
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, []);

  useEffect(() => {
    persistSession();
  }, [queue, currentIndex, shuffle, repeat, playbackRate, preservesPitch, persistSession]);

  useEffect(() => {
    if (!isPlaying) return;
    const t = window.setInterval(() => persistSession(), 5000);
    return () => clearInterval(t);
  }, [isPlaying, persistSession]);

  const applyFxSettings = useCallback((nextEq: EqSettings) => {
    filtersRef.current.forEach((filter, idx) => {
      const gain = nextEq.enabled ? (nextEq.gains[idx] ?? 0) : 0;
      filter.gain.value = Math.max(-12, Math.min(12, gain));
    });
    if (preampRef.current) {
      const preampDb = nextEq.enabled ? Math.max(-6, Math.min(6, Number(nextEq.preamp) || 0)) : 0;
      preampRef.current.gain.value = Math.pow(10, preampDb / 20);
    }
    if (bassBoostRef.current) {
      const boostDb = nextEq.enabled ? Math.max(0, Math.min(10, Number(nextEq.bassBoost) || 0)) : 0;
      bassBoostRef.current.gain.value = boostDb;
    }
    if (wetGainRef.current && convolverRef.current && audioCtxRef.current) {
      const mode = nextEq.enabled ? (nextEq.surround ?? 'off') : 'off';
      if (mode === 'off') {
        if (dryGainRef.current) dryGainRef.current.gain.value = 1.0;
        wetGainRef.current.gain.value = 0;
      } else {
        const ctx = audioCtxRef.current;
        if (!impulseBuffersRef.current[mode]) {
          const durationSec = mode === 'studio' ? 0.35 : 1.1;
          const decay = mode === 'studio' ? 3.2 : 2.2;
          const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
          const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
          for (let ch = 0; ch < 2; ch++) {
            const chan = impulse.getChannelData(ch);
            for (let i = 0; i < length; i++) {
              chan[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
            }
          }
          impulseBuffersRef.current[mode] = impulse;
        }
        convolverRef.current.buffer = impulseBuffersRef.current[mode] ?? null;
        if (dryGainRef.current) dryGainRef.current.gain.value = mode === 'studio' ? 0.88 : 0.82;
        wetGainRef.current.gain.value = mode === 'studio' ? 0.18 : 0.26;
      }
    }
  }, []);

  useEffect(() => {
    eqRef.current = eq;
    applyFxSettings(eq);
  }, [eq, applyFxSettings]);

  // Smooth 80ms clock ticker while playing so synced karaoke lyrics & A-B loop stay crisp
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        const a = loopARef.current;
        const b = loopBRef.current;
        if (a !== null && b !== null && b > a + 0.5 && audio.currentTime >= b) {
          audio.currentTime = a;
          setCurrentTime(a);
          return;
        }
        setCurrentTime(audio.currentTime);
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setDuration(audio.duration);
        }
      }
    }, 80);
    return () => clearInterval(timer);
  }, [isPlaying]);

  // Hydrate initialVolume from persisted settings only once after it actually arrives
  useEffect(() => {
    if (
      !volumeHydratedRef.current &&
      typeof initialVolume === 'number' &&
      Number.isFinite(initialVolume)
    ) {
      volumeHydratedRef.current = true;
      const clamped = Math.max(0, Math.min(1, initialVolume));
      setVolumeState(clamped);
      if (audioRef.current) audioRef.current.volume = clamped;
    }
  }, [initialVolume]);

  const ensureAudioGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audioCtxRef.current) {
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        const source = ctx.createMediaElementSource(audio);
        const preamp = ctx.createGain();
        const bass = ctx.createBiquadFilter();
        bass.type = 'lowshelf';
        bass.frequency.value = 60;
        bass.gain.value = 0;

        const filters: BiquadFilterNode[] = EQ_BANDS.map((freq, idx) => {
          const f = ctx.createBiquadFilter();
          f.type = idx === 0 ? 'lowshelf' : idx === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
          f.frequency.value = freq;
          f.Q.value = 1.2;
          f.gain.value = 0;
          return f;
        });
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -10;
        comp.ratio.value = 2.5;

        const dryGain = ctx.createGain();
        dryGain.gain.value = 1.0;
        const convolver = ctx.createConvolver();
        const wetGain = ctx.createGain();
        wetGain.gain.value = 0;
        const fadeGain = ctx.createGain();
        fadeGain.gain.value = 1.0;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.82;

        source.connect(preamp);
        preamp.connect(bass);
        let prev: AudioNode = bass;
        for (const f of filters) {
          prev.connect(f);
          prev = f;
        }
        prev.connect(comp);
        comp.connect(dryGain);
        comp.connect(convolver);
        convolver.connect(wetGain);
        dryGain.connect(fadeGain);
        wetGain.connect(fadeGain);
        fadeGain.connect(analyser);
        analyser.connect(ctx.destination);

        audioCtxRef.current = ctx;
        preampRef.current = preamp;
        bassBoostRef.current = bass;
        filtersRef.current = filters;
        dryGainRef.current = dryGain;
        convolverRef.current = convolver;
        wetGainRef.current = wetGain;
        fadeGainRef.current = fadeGain;
        analyserRef.current = analyser;
        applyFxSettings(eqRef.current);
      } catch {
        // Fallback silently if Web Audio isn't available
      }
    }
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
  }, [applyFxSettings]);

  const getAnalyser = useCallback(() => analyserRef.current, []);

  const destroyHls = useCallback(() => {
    if (hlsRef.current) {
      try { hlsRef.current.destroy(); } catch { /* ignore */ }
      hlsRef.current = null;
    }
  }, []);

  const updateMediaSessionPosition = useCallback((time: number, dur: number) => {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const safePos = Math.max(0, Math.min(dur, time));
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: playbackRateRef.current || 1,
        position: safePos,
      });
    } catch { /* ignore */ }
  }, []);

  const reportToMain = useCallback(
    (track: VkTrack | null, playing: boolean, time: number, dur: number, force = false) => {
      const now = Date.now();
      if (!force && now - lastReportAtRef.current < 1500) return;
      lastReportAtRef.current = now;

      if (!track) {
        window.vkDesktop.reportTrackState(null);
        return;
      }

      const safeDur =
        Number.isFinite(dur) && dur > 0
          ? dur
          : Number.isFinite(track.duration) && track.duration > 0
            ? track.duration
            : 0;
      const safeTime = Number.isFinite(time) && time >= 0 ? time : 0;

      window.vkDesktop.reportTrackState({
        id: track.key,
        title: track.title,
        artist: track.artist,
        coverUrl: track.coverUrl,
        duration: safeDur,
        currentTime: safeTime,
        isPlaying: playing,
        isReplaced: track.isReplaced,
        updatedAt: now,
      });

      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: track.title,
            artist: track.artist,
            album: 'Vexa',
            artwork: track.coverUrl ? [{ src: track.coverUrl, sizes: '300x300', type: 'image/jpeg' }] : [],
          });
          navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
          updateMediaSessionPosition(safeTime, safeDur);
        } catch { /* ignore */ }
      }
    },
    [updateMediaSessionPosition]
  );

  const loadAndPlay = useCallback(
    async (track: VkTrack, index: number, forceRefresh = false, startAtSec = 0) => {
      const audio = audioRef.current;
      if (!audio) return;

      const reqId = ++playRequestIdRef.current;
      if (!forceRefresh) {
        retriedReqRef.current = -1;
        lastHistoryKeyRef.current = null;
        setLoopA(null);
        setLoopB(null);
        loopARef.current = null;
        loopBRef.current = null;
      } else {
        retriedReqRef.current = reqId;
      }
      hlsNetRetriesRef.current = 0;

      ensureAudioGraph();
      const cf = crossfadeSecRef.current;
      const ctx = audioCtxRef.current;
      const fg = fadeGainRef.current;
      if (cf > 0 && ctx && fg && !audio.paused && !forceRefresh) {
        const outDur = Math.min(0.55, cf * 0.25);
        const now = ctx.currentTime;
        fg.gain.cancelScheduledValues(now);
        fg.gain.setValueAtTime(Math.max(0.01, fg.gain.value), now);
        fg.gain.linearRampToValueAtTime(0.001, now + outDur);
        await new Promise((resolve) => setTimeout(resolve, Math.round(outDur * 1000)));
        if (playRequestIdRef.current !== reqId) return;
      }

      destroyHls();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      setError(null);
      setIsLoading(true);
      setCurrentIndex(index);
      indexRef.current = index;
      setCurrentTrack(track);
      trackRef.current = track;
      setCurrentTime(0);
      setDuration(track.duration || 0);

      let src = track.url;
      let enriched = track;
      let isHlsHint = false;

      const resolved = await window.vkDesktop.resolveAudio(track, forceRefresh);
      if (playRequestIdRef.current !== reqId) return;
      if (!resolved.ok || !resolved.url) {
        if (fadeGainRef.current && audioCtxRef.current) {
          fadeGainRef.current.gain.cancelScheduledValues(audioCtxRef.current.currentTime);
          fadeGainRef.current.gain.setValueAtTime(1.0, audioCtxRef.current.currentTime);
        }
        setIsLoading(false);
        setIsPlaying(false);
        setError(resolved.error || 'Трек недоступен');
        return;
      }
      src = resolved.url;
      isHlsHint = Boolean(resolved.isHls);
      enriched = {
        ...track,
        url: resolved.url,
        title: resolved.title || track.title,
        artist: resolved.artist || track.artist,
        coverUrl: resolved.coverUrl || track.coverUrl,
        lyricsUrl: resolved.lyricsUrl || track.lyricsUrl,
        isReplaced: Boolean(resolved.isReplaced || track.isReplaced),
      };

      if (playRequestIdRef.current !== reqId) return;

      setCurrentTrack(enriched);
      trackRef.current = enriched;
      const isHls = isHlsHint || /\.m3u8(\?|$)/i.test(src);

      const applyPlaybackProps = () => {
        audio.preservesPitch = preservesPitchRef.current;
        audio.playbackRate = playbackRateRef.current;
      };

      const retryFreshOnce = () => {
        if (playRequestIdRef.current !== reqId) return false;
        if (enriched.localPath || forceRefresh || retriedReqRef.current === reqId) return false;
        retriedReqRef.current = reqId;
        void loadAndPlay(enriched, index, true);
        return true;
      };

      try {
        if (isHls && Hls.isSupported()) {
          const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
          hlsRef.current = hls;
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (hlsRef.current !== hls || playRequestIdRef.current !== reqId) return;
            applyPlaybackProps();
            if (startAtSec > 1) {
              const target = Number.isFinite(audio.duration) && audio.duration > 3
                ? Math.min(startAtSec, audio.duration - 2)
                : startAtSec;
              audio.currentTime = target;
              setCurrentTime(target);
            }
            void audio.play().catch((err) => {
              if (playRequestIdRef.current !== reqId) return;
              if (!retryFreshOnce()) {
                setError(err instanceof Error ? err.message : 'Ошибка воспроизведения');
                setIsLoading(false);
                setIsPlaying(false);
              }
            });
          });
          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (!data.fatal || hlsRef.current !== hls || playRequestIdRef.current !== reqId) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              if (hlsNetRetriesRef.current < 2) {
                hlsNetRetriesRef.current += 1;
                hls.startLoad();
                return;
              }
              if (retryFreshOnce()) return;
              setError('Ошибка сети при загрузке аудиопотока');
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              if (hlsNetRetriesRef.current < 1) {
                hlsNetRetriesRef.current += 1;
                hls.recoverMediaError();
                return;
              }
              if (retryFreshOnce()) return;
              setError('Ошибка декодирования HLS-потока');
            } else {
              if (retryFreshOnce()) return;
              setError('Ошибка HLS-потока');
            }
            destroyHls();
            setIsPlaying(false);
            setIsLoading(false);
          });
          hls.loadSource(src);
          hls.attachMedia(audio);
        } else {
          audio.src = src;
          applyPlaybackProps();
          if (startAtSec > 1) {
            const onMeta = () => {
              if (playRequestIdRef.current === reqId && Number.isFinite(audio.duration) && startAtSec < audio.duration - 2) {
                audio.currentTime = startAtSec;
                setCurrentTime(startAtSec);
              }
            };
            audio.addEventListener('loadedmetadata', onMeta, { once: true });
          }
          audio.load();
          await audio.play();
        }
      } catch (err) {
        if (playRequestIdRef.current !== reqId) return;
        if (retryFreshOnce()) return;
        audio.removeAttribute('src');
        audio.load();
        setIsLoading(false);
        setIsPlaying(false);
        setError(err instanceof Error ? err.message : 'Не удалось воспроизвести трек');
      }
    },
    [destroyHls, ensureAudioGraph]
  );

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    ensureAudioGraph();
    if (!trackRef.current) {
      if (queueRef.current.length > 0) void loadAndPlay(queueRef.current[0], 0);
      return;
    }
    // If restored from session on launch, audio.src isn't attached yet
    if (!audio.src && !hlsRef.current) {
      const resumeAt = pendingResumeTimeRef.current ?? 0;
      pendingResumeTimeRef.current = null;
      const idx = indexRef.current >= 0 ? indexRef.current : 0;
      void loadAndPlay(trackRef.current, idx, false, resumeAt);
      return;
    }
    if (audio.paused) void audio.play().catch(() => {});
    else audio.pause();
  }, [ensureAudioGraph, loadAndPlay]);

  const playFromList = useCallback(
    (tracks: VkTrack[], startIndex: number) => {
      if (tracks.length === 0) return;
      const safeIdx = Math.max(0, Math.min(tracks.length - 1, startIndex));
      const clicked = tracks[safeIdx];

      // Toggle pause/play if clicking the already active track
      if (trackRef.current && clicked.key === trackRef.current.key && audioRef.current?.src) {
        togglePlayPause();
        return;
      }

      setQueue(tracks);
      queueRef.current = tracks;
      indexRef.current = safeIdx;
      void loadAndPlay(clicked, safeIdx);
    },
    [loadAndPlay, togglePlayPause]
  );

  const playShuffled = useCallback(
    (tracks: VkTrack[]) => {
      if (tracks.length === 0) return;
      const copy = [...tracks];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      setShuffle(true);
      setQueue(copy);
      queueRef.current = copy;
      indexRef.current = 0;
      void loadAndPlay(copy[0], 0);
    },
    [loadAndPlay]
  );

  const playNext = useCallback(
    (fromEnded = false) => {
      if (fromEnded && sleepModeRef.current === 'track') {
        setSleepModeState('off');
        setSleepRemainingSec(0);
        audioRef.current?.pause();
        return;
      }

      const q = queueRef.current;
      if (q.length === 0) return;

      if (fromEnded && repeatRef.current === 'one' && indexRef.current >= 0) {
        const audio = audioRef.current;
        if (audio) {
          audio.currentTime = 0;
          setCurrentTime(0);
          void audio.play();
          reportToMain(trackRef.current, true, 0, audio.duration || 0, true);
        }
        return;
      }

      let nextIdx: number;
      if (shuffleRef.current && q.length > 1) {
        do {
          nextIdx = Math.floor(Math.random() * q.length);
        } while (nextIdx === indexRef.current);
      } else {
        nextIdx = indexRef.current + 1;
        if (nextIdx >= q.length) {
          if (repeatRef.current === 'all' || !fromEnded) {
            nextIdx = 0;
          } else if (onQueueEndRef.current && trackRef.current) {
            const lastTrack = trackRef.current;
            const reqId = playRequestIdRef.current;
            void onQueueEndRef.current(lastTrack)
              .then((more) => {
                if (playRequestIdRef.current !== reqId) return;
                if (!more || more.length === 0) return;
                const existingKeys = new Set(queueRef.current.map((t) => t.key));
                const fresh = more.filter((t) => !existingKeys.has(t.key));
                if (fresh.length === 0) return;
                const startIdx = queueRef.current.length;
                const merged = [...queueRef.current, ...fresh];
                setQueue(merged);
                queueRef.current = merged;
                indexRef.current = startIdx;
                void loadAndPlay(fresh[0], startIdx);
              })
              .catch(() => {});
            return;
          } else {
            return;
          }
        }
      }
      indexRef.current = nextIdx;
      void loadAndPlay(q[nextIdx], nextIdx);
    },
    [loadAndPlay, reportToMain]
  );

  const playPrev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      reportToMain(trackRef.current, !audio.paused, 0, audio.duration || 0, true);
      return;
    }
    const q = queueRef.current;
    if (q.length === 0) return;
    let prevIdx = indexRef.current - 1;
    if (prevIdx < 0) prevIdx = repeatRef.current === 'all' ? q.length - 1 : 0;
    indexRef.current = prevIdx;
    void loadAndPlay(q[prevIdx], prevIdx);
  }, [loadAndPlay, reportToMain]);

  const seek = useCallback(
    (ratio: number) => {
      const audio = audioRef.current;
      if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
      const clamped = Math.max(0, Math.min(1, ratio));
      audio.currentTime = clamped * audio.duration;
      setCurrentTime(audio.currentTime);
      reportToMain(trackRef.current, !audio.paused, audio.currentTime, audio.duration, true);
    },
    [reportToMain]
  );

  const seekRelative = useCallback(
    (deltaSec: number) => {
      const audio = audioRef.current;
      if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
      const target = Math.max(0, Math.min(audio.duration, audio.currentTime + deltaSec));
      audio.currentTime = target;
      setCurrentTime(target);
      reportToMain(trackRef.current, !audio.paused, target, audio.duration, true);
    },
    [reportToMain]
  );

  const setVolume = useCallback(
    (vol: number) => {
      volumeHydratedRef.current = true;
      const clamped = Math.max(0, Math.min(1, vol));
      setVolumeState(clamped);
      if (clamped > 0 && muted) setMuted(false);
      if (audioRef.current) audioRef.current.volume = clamped;
      onVolumePersist(clamped);
    },
    [muted, onVolumePersist]
  );

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (audioRef.current) audioRef.current.muted = next;
      return next;
    });
  }, []);

  const cycleRepeat = useCallback(() => {
    setRepeat((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }, []);

  const setPlaybackRate = useCallback((rate: number) => {
    const safe = Math.max(0.5, Math.min(2, rate));
    setPlaybackRateState(safe);
    playbackRateRef.current = safe;
    if (audioRef.current) {
      audioRef.current.preservesPitch = preservesPitchRef.current;
      audioRef.current.playbackRate = safe;
      updateMediaSessionPosition(audioRef.current.currentTime, audioRef.current.duration || 0);
    }
  }, [updateMediaSessionPosition]);

  const setPreservesPitch = useCallback((locked: boolean) => {
    setPreservesPitchState(locked);
    preservesPitchRef.current = locked;
    if (audioRef.current) {
      audioRef.current.preservesPitch = locked;
    }
  }, []);

  const applyVibe = useCallback((rate: number, pitchLocked: boolean) => {
    setPreservesPitch(pitchLocked);
    setPlaybackRate(rate);
  }, [setPreservesPitch, setPlaybackRate]);

  const toggleAbLoop = useCallback((): 'setA' | 'setB' | 'cleared' => {
    const audio = audioRef.current;
    const now = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    if (loopARef.current === null) {
      setLoopA(now);
      loopARef.current = now;
      setLoopB(null);
      loopBRef.current = null;
      return 'setA';
    }
    if (loopBRef.current === null) {
      if (now > loopARef.current + 0.5) {
        setLoopB(now);
        loopBRef.current = now;
        return 'setB';
      }
      setLoopA(null);
      setLoopB(null);
      loopARef.current = null;
      loopBRef.current = null;
      return 'cleared';
    }
    setLoopA(null);
    setLoopB(null);
    loopARef.current = null;
    loopBRef.current = null;
    return 'cleared';
  }, []);

  const clearAbLoop = useCallback(() => {
    setLoopA(null);
    setLoopB(null);
    loopARef.current = null;
    loopBRef.current = null;
  }, []);

  const setSleepTimer = useCallback((mode: SleepTimerMode) => {
    setSleepModeState(mode);
    if (mode === 'off' || mode === 'track') {
      setSleepRemainingSec(0);
    } else {
      setSleepRemainingSec(parseInt(mode, 10) * 60);
    }
  }, []);

  // Queue mutation methods
  const playNextInQueue = useCallback((track: VkTrack) => {
    setQueue((prev) => {
      if (prev.length === 0 || indexRef.current < 0) {
        queueRef.current = [track];
        return [track];
      }
      const next = [...prev];
      const insertAt = Math.min(next.length, indexRef.current + 1);
      next.splice(insertAt, 0, track);
      queueRef.current = next;
      return next;
    });
  }, []);

  const addToQueue = useCallback((track: VkTrack) => {
    setQueue((prev) => {
      const next = [...prev, track];
      queueRef.current = next;
      return next;
    });
  }, []);

  const removeFromQueue = useCallback((idx: number) => {
    const prev = queueRef.current;
    if (idx < 0 || idx >= prev.length) return;
    const cur = indexRef.current;
    const next = prev.filter((_, i) => i !== idx);
    queueRef.current = next;
    setQueue(next);

    if (idx < cur) {
      const nextIdx = cur - 1;
      indexRef.current = nextIdx;
      setCurrentIndex(nextIdx);
    } else if (idx === cur) {
      const nextIdx = next.length === 0 ? -1 : Math.min(idx, next.length - 1);
      indexRef.current = nextIdx;
      setCurrentIndex(nextIdx);
      const wasPlaying = audioRef.current ? !audioRef.current.paused : false;
      if (next.length === 0) {
        playRequestIdRef.current += 1;
        destroyHls();
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.removeAttribute('src');
          audioRef.current.load();
        }
        setCurrentTrack(null);
        trackRef.current = null;
        setIsPlaying(false);
        setCurrentTime(0);
        setDuration(0);
        reportToMain(null, false, 0, 0, true);
      } else if (wasPlaying) {
        void loadAndPlay(next[nextIdx], nextIdx);
      } else {
        playRequestIdRef.current += 1;
        destroyHls();
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.removeAttribute('src');
          audioRef.current.load();
        }
        setCurrentTrack(next[nextIdx]);
        trackRef.current = next[nextIdx];
        setCurrentTime(0);
        setDuration(next[nextIdx].duration || 0);
        reportToMain(next[nextIdx], false, 0, next[nextIdx].duration || 0, true);
      }
    }
  }, [destroyHls, loadAndPlay, reportToMain]);

  const moveQueueItem = useCallback((from: number, to: number) => {
    const prev = queueRef.current;
    if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) return;
    const next = [...prev];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    queueRef.current = next;

    let cur = indexRef.current;
    if (cur === from) cur = to;
    else if (from < cur && to >= cur) cur -= 1;
    else if (from > cur && to <= cur) cur += 1;
    indexRef.current = cur;
    setQueue(next);
    setCurrentIndex(cur);
  }, []);

  const clearQueue = useCallback(() => {
    const active = trackRef.current;
    if (active) {
      setQueue([active]);
      queueRef.current = [active];
      setCurrentIndex(0);
      indexRef.current = 0;
    } else {
      setQueue([]);
      queueRef.current = [];
      setCurrentIndex(-1);
      indexRef.current = -1;
    }
  }, []);

  // Sleep countdown interval
  useEffect(() => {
    if (sleepMode === 'off' || sleepMode === 'track') return;
    const timer = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          setSleepModeState('off');
          audioRef.current?.pause();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [sleepMode]);

  // Singleton audio element
  useEffect(() => {
    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.preload = 'auto';
    audio.volume = volume;
    audio.preservesPitch = true;
    audioRef.current = audio;

    const onPlay = () => {
      setIsPlaying(true);
      setIsLoading(false);
      const cf = crossfadeSecRef.current;
      const ctx = audioCtxRef.current;
      const fg = fadeGainRef.current;
      if (ctx && fg) {
        const now = ctx.currentTime;
        fg.gain.cancelScheduledValues(now);
        if (cf > 0) {
          const inDur = Math.min(2.2, cf * 0.55);
          fg.gain.setValueAtTime(0.001, now);
          fg.gain.linearRampToValueAtTime(1.0, now + inDur);
        } else {
          fg.gain.setValueAtTime(1.0, now);
        }
      }
      reportToMain(trackRef.current, true, audio.currentTime, audio.duration || 0, true);
      if (trackRef.current && lastHistoryKeyRef.current !== trackRef.current.key) {
        lastHistoryKeyRef.current = trackRef.current.key;
        onTrackStartedRef.current?.(trackRef.current);
      }
    };
    const onPause = () => {
      setIsPlaying(false);
      reportToMain(trackRef.current, false, audio.currentTime, audio.duration || 0, true);
    };
    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
      if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
      reportToMain(trackRef.current, !audio.paused, audio.currentTime, audio.duration || 0, false);
    };
    const onWaiting = () => setIsLoading(true);
    const onCanPlay = () => setIsLoading(false);
    const onEnded = () => playNext(true);
    const onError = () => {
      if (hlsRef.current || !audio.src || !trackRef.current) return;
      const active = trackRef.current;
      const reqId = playRequestIdRef.current;
      if (active && !active.localPath && retriedReqRef.current !== reqId) {
        retriedReqRef.current = reqId;
        void loadAndPlay(active, indexRef.current, true);
        return;
      }
      audio.removeAttribute('src');
      audio.load();
      setIsLoading(false);
      setIsPlaying(false);
      setError('Не удалось воспроизвести трек (возможно, ссылка устарела)');
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      destroyHls();
      audio.pause();
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      analyserRef.current = null;
      filtersRef.current = [];
      preampRef.current = null;
      bassBoostRef.current = null;
      dryGainRef.current = null;
      wetGainRef.current = null;
      fadeGainRef.current = null;
      convolverRef.current = null;
      impulseBuffersRef.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
      audioRef.current.muted = muted;
    }
  }, [volume, muted]);

  useEffect(() => {
    return window.vkDesktop.onMediaCommand((cmd) => {
      if (cmd === 'playPause') togglePlayPause();
      else if (cmd === 'next') playNext(false);
      else if (cmd === 'prev') playPrev();
    });
  }, [togglePlayPause, playNext, playPrev]);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => {
        if (!audioRef.current || audioRef.current.paused) togglePlayPause();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        audioRef.current?.pause();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => playNext(false));
      navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        const audio = audioRef.current;
        if (!audio || typeof details.seekTime !== 'number' || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
        const clamped = Math.max(0, Math.min(audio.duration, details.seekTime));
        audio.currentTime = clamped;
        setCurrentTime(clamped);
        reportToMain(trackRef.current, !audio.paused, clamped, audio.duration, true);
      });
    } catch { /* ignore */ }
  }, [togglePlayPause, playNext, playPrev, reportToMain]);

  const reloadCurrent = useCallback(() => {
    if (trackRef.current && indexRef.current >= 0) {
      void loadAndPlay(trackRef.current, indexRef.current, true);
    }
  }, [loadAndPlay]);

  return {
    state: {
      queue,
      currentIndex,
      currentTrack,
      isPlaying,
      isLoading,
      currentTime,
      duration,
      volume,
      muted,
      shuffle,
      repeat,
      playbackRate,
      preservesPitch,
      loopA,
      loopB,
      error,
      sleepMode,
      sleepRemainingSec,
    } satisfies AudioEngineState,
    getAnalyser,
    playFromList,
    playShuffled,
    playNext: () => playNext(false),
    playPrev,
    togglePlayPause,
    seek,
    seekRelative,
    setVolume,
    toggleMute,
    toggleShuffle: () => setShuffle((v) => !v),
    cycleRepeat,
    setPlaybackRate,
    setPreservesPitch,
    applyVibe,
    toggleAbLoop,
    clearAbLoop,
    setSleepTimer,
    playNextInQueue,
    addToQueue,
    removeFromQueue,
    moveQueueItem,
    clearQueue,
    reloadCurrent,
  };
}
