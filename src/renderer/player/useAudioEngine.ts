import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { EQ_BANDS } from '../../shared/defaults';
import type { EqSettings, RepeatMode, SleepTimerMode, VkTrack } from '../../shared/types';

const SESSION_KEY = 'vkx_session';

interface SavedSession {
  queue: VkTrack[];
  currentIndex: number;
  currentTime: number;
  shuffle: boolean;
  repeat: RepeatMode;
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
  error: string | null;
  sleepMode: SleepTimerMode;
  sleepRemainingSec: number;
  isCrossfading: boolean;
}

interface AudioDeck {
  audio: HTMLAudioElement;
  hls: Hls | null;
  gain: GainNode | null;
  fadeTimer: number | null;
  fallbackTimer: number | null;
  fadingOut: boolean;
  ownerReqId: number;
  fadeDonePromise: Promise<void> | null;
  resolveFadeDone: (() => void) | null;
}

function readGain(gainNode: GainNode | null, fallback = 1.0): number {
  if (!gainNode) return fallback;
  const v = gainNode.gain.value;
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
}

interface PreloadedDeck {
  deckIdx: 0 | 1;
  trackKey: string;
  queueIndex: number;
  enriched: VkTrack;
  ready: boolean;
}

type CrossfadeMode = 'none' | 'auto' | 'manual';

export type TimeListener = (time: number, duration: number) => void;
export type TimeSubscribeFn = (cb: TimeListener) => () => void;

const AUDIO_HLS_CONFIG: Partial<ConstructorParameters<typeof Hls>[0]> = {
  enableWorker: false,
  lowLatencyMode: false,
  backBufferLength: 8,
  maxBufferLength: 12,
  maxMaxBufferLength: 24,
  maxBufferSize: 8 * 1000 * 1000,
};

export function usePlaybackTime(
  subscribeTime: TimeSubscribeFn,
  getPlaybackTime: () => { currentTime: number; duration: number },
  active = true,
  minIntervalMs = 250
): number {
  const [time, setTime] = useState<number>(() => getPlaybackTime().currentTime);
  const lastAtRef = useRef<number>(0);
  const lastValRef = useRef<number>(getPlaybackTime().currentTime);

  useEffect(() => {
    if (!active) return;
    const flush = (next: number) => {
      lastValRef.current = next;
      lastAtRef.current = performance.now();
      setTime(next);
    };
    const initial = getPlaybackTime().currentTime;
    if (Math.abs(initial - lastValRef.current) > 0.05) {
      flush(initial);
    }
    const unsub = subscribeTime((t) => {
      if (document.hidden) return;
      const now = performance.now();
      const jumped = Math.abs(t - lastValRef.current) > 1.0 || t < 0.15;
      if (jumped || now - lastAtRef.current >= minIntervalMs) {
        flush(t);
      }
    });
    const onVis = () => {
      if (!document.hidden) {
        flush(getPlaybackTime().currentTime);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [subscribeTime, getPlaybackTime, active, minIntervalMs]);

  return time;
}

const PAUSE_FADE_SEC = 0.38;
const RESUME_FADE_SEC = 0.34;
const PAUSE_STOP_DELAY_MS = 430;
const SWITCH_FADE_OUT_SEC = 0.32;
const SWITCH_STOP_DELAY_EXTRA_MS = 35;

function makeCosineFadeCurve(from: number, to: number, steps = 64): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(steps * 4));
  const f = Math.max(0, Math.min(1, from));
  const target = Math.max(0, Math.min(1, to));
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const u = 0.5 - 0.5 * Math.cos(t * Math.PI);
    curve[i] = Math.max(0, Math.min(1, f + (target - f) * u));
  }
  curve[0] = f;
  curve[steps - 1] = target;
  return curve;
}

function makeEqualPowerCurves(startOutGain = 1.0, steps = 64): {
  fadeOut: Float32Array<ArrayBuffer>;
  fadeIn: Float32Array<ArrayBuffer>;
} {
  const fadeOut = new Float32Array(new ArrayBuffer(steps * 4));
  const fadeIn = new Float32Array(new ArrayBuffer(steps * 4));
  const clampedStart = Math.max(0.0001, Math.min(1.0, startOutGain));
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const u = 0.5 - 0.5 * Math.cos(t * Math.PI);
    const angle = u * (Math.PI / 2);
    fadeOut[i] = Math.max(0.0001, Math.cos(angle) * clampedStart);
    fadeIn[i] = Math.max(0.0001, Math.sin(angle));
  }
  return { fadeOut, fadeIn };
}

export function useAudioEngine(
  initialVolume: number | undefined,
  eq: EqSettings,
  onVolumePersist: (v: number) => void,
  onTrackStarted?: (track: VkTrack) => void,
  crossfadeSec = 0,
  onQueueEnd?: (lastTrack: VkTrack) => Promise<VkTrack[]>,
  infiniteQueue = false,
  normalizeVolume = false,
  highFreqClock = false
) {
  const initialSessionRef = useRef<SavedSession | null>(readSavedSession());
  const pendingResumeTimeRef = useRef<number | null>(
    initialSessionRef.current && initialSessionRef.current.currentTime > 1
      ? initialSessionRef.current.currentTime
      : null
  );
  const decksRef = useRef<[AudioDeck, AudioDeck] | null>(null);
  const activeDeckIdxRef = useRef<0 | 1>(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const preampRef = useRef<GainNode | null>(null);
  const bassBoostRef = useRef<BiquadFilterNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const makeupGainRef = useRef<GainNode | null>(null);
  const normalizeVolumeRef = useRef<boolean>(normalizeVolume);
  const dryGainRef = useRef<GainNode | null>(null);
  const wetGainRef = useRef<GainNode | null>(null);
  const masterFadeGainRef = useRef<GainNode | null>(null);
  const convolverRef = useRef<ConvolverNode | null>(null);
  const impulseBuffersRef = useRef<{ studio?: AudioBuffer; hall?: AudioBuffer }>({});
  const crossfadeSecRef = useRef(crossfadeSec);
  const crossfadeTriggeredRef = useRef(false);
  const autoWaveFetchingRef = useRef(false);
  const pauseFadeTimerRef = useRef<number | null>(null);
  const pausingRef = useRef(false);
  const masterFadingDownRef = useRef(false);
  const audioCtxSuspendTimerRef = useRef<number | null>(null);
  const highFreqClockRef = useRef(highFreqClock);
  const chainSignatureRef = useRef<string>('');
  const preloadedRef = useRef<PreloadedDeck | null>(null);
  const preloadInFlightKeyRef = useRef<string | null>(null);
  const plannedNextIdxRef = useRef<number | null>(null);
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
  const currentTimeRef = useRef<number>(initialSessionRef.current?.currentTime ?? 0);
  const durationRef = useRef<number>(
    initialSessionRef.current ? (initialSessionRef.current.queue[initialSessionRef.current.currentIndex]?.duration ?? 0) : 0
  );
  const timeListenersRef = useRef<Set<TimeListener>>(new Set());
  const emitTime = useCallback((t: number, d?: number) => {
    const safeT = Number.isFinite(t) ? t : 0;
    currentTimeRef.current = safeT;
    if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
      durationRef.current = d;
    }
    const curD = durationRef.current;
    timeListenersRef.current.forEach((cb) => cb(safeT, curD));
  }, []);
  const subscribeTime = useCallback<TimeSubscribeFn>((cb) => {
    timeListenersRef.current.add(cb);
    return () => {
      timeListenersRef.current.delete(cb);
    };
  }, []);
  const getPlaybackTime = useCallback(
    () => ({ currentTime: currentTimeRef.current, duration: durationRef.current }),
    []
  );
  const setCurrentTime = useCallback((t: number) => {
    emitTime(t);
  }, [emitTime]);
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
  const [error, setError] = useState<string | null>(null);
  const [sleepMode, setSleepModeState] = useState<SleepTimerMode>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);
  const [isCrossfading, setIsCrossfading] = useState(false);

  const queueRef = useRef<VkTrack[]>(queue);
  const indexRef = useRef(currentIndex);
  const shuffleRef = useRef(shuffle);
  const repeatRef = useRef<RepeatMode>(repeat);
  const trackRef = useRef<VkTrack | null>(currentTrack);
  const sleepModeRef = useRef<SleepTimerMode>('off');
  const eqRef = useRef<EqSettings>(eq);
  const onTrackStartedRef = useRef(onTrackStarted);
  const onQueueEndRef = useRef(onQueueEnd);
  const infiniteQueueRef = useRef(infiniteQueue);

  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => { indexRef.current = currentIndex; }, [currentIndex]);
  useEffect(() => { shuffleRef.current = shuffle; }, [shuffle]);
  useEffect(() => { repeatRef.current = repeat; }, [repeat]);
  useEffect(() => { trackRef.current = currentTrack; }, [currentTrack]);
  useEffect(() => { sleepModeRef.current = sleepMode; }, [sleepMode]);
  useEffect(() => { onTrackStartedRef.current = onTrackStarted; }, [onTrackStarted]);
  useEffect(() => { onQueueEndRef.current = onQueueEnd; }, [onQueueEnd]);
  useEffect(() => { infiniteQueueRef.current = infiniteQueue; }, [infiniteQueue]);
  useEffect(() => { highFreqClockRef.current = highFreqClock; }, [highFreqClock]);
  useEffect(() => { crossfadeSecRef.current = Math.max(0, Math.min(12, Number(crossfadeSec) || 0)); }, [crossfadeSec]);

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
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, []);

  useEffect(() => {
    persistSession();
  }, [queue, currentIndex, shuffle, repeat, persistSession]);

  useEffect(() => {
    if (!isPlaying) return;
    const t = window.setInterval(() => persistSession(), 20000);
    const onVis = () => {
      if (document.hidden) persistSession();
    };
    const onUnload = () => persistSession();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [isPlaying, persistSession]);

  const rewireAudioChain = useCallback(() => {
    const preamp = preampRef.current;
    const masterFade = masterFadeGainRef.current;
    if (!preamp || !masterFade || !audioCtxRef.current) return;

    const useEq = Boolean(eqRef.current.enabled);
    const useNorm = Boolean(normalizeVolumeRef.current);
    const surroundMode = useEq ? (eqRef.current.surround ?? 'off') : 'off';
    const sig = `${useEq}:${useNorm}:${surroundMode}`;
    if (chainSignatureRef.current === sig) return;
    chainSignatureRef.current = sig;

    const safeDisconnect = (node: AudioNode | null | undefined) => {
      if (!node) return;
      try { node.disconnect(); } catch { /* ignore */ }
    };

    safeDisconnect(preamp);
    safeDisconnect(bassBoostRef.current);
    for (const f of filtersRef.current) safeDisconnect(f);
    safeDisconnect(compressorRef.current);
    safeDisconnect(makeupGainRef.current);
    safeDisconnect(dryGainRef.current);
    safeDisconnect(convolverRef.current);
    safeDisconnect(wetGainRef.current);

    let tail: AudioNode = preamp;
    if (useEq && bassBoostRef.current && filtersRef.current.length > 0) {
      tail.connect(bassBoostRef.current);
      tail = bassBoostRef.current;
      for (const f of filtersRef.current) {
        tail.connect(f);
        tail = f;
      }
    }
    if (useNorm && compressorRef.current && makeupGainRef.current) {
      tail.connect(compressorRef.current);
      compressorRef.current.connect(makeupGainRef.current);
      tail = makeupGainRef.current;
    }
    if (
      surroundMode !== 'off' &&
      dryGainRef.current &&
      convolverRef.current &&
      wetGainRef.current
    ) {
      tail.connect(dryGainRef.current);
      tail.connect(convolverRef.current);
      convolverRef.current.connect(wetGainRef.current);
      dryGainRef.current.connect(masterFade);
      wetGainRef.current.connect(masterFade);
    } else {
      tail.connect(masterFade);
    }
  }, []);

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
    rewireAudioChain();
  }, [rewireAudioChain]);

  useEffect(() => {
    eqRef.current = eq;
    applyFxSettings(eq);
  }, [eq, applyFxSettings]);

  const applyNormalization = useCallback((enabled: boolean) => {
    const comp = compressorRef.current;
    const makeup = makeupGainRef.current;
    if (comp) {
      if (enabled) {
        comp.threshold.value = -22;
        comp.knee.value = 18;
        comp.ratio.value = 4.5;
        comp.attack.value = 0.008;
        comp.release.value = 0.18;
      } else {
        comp.threshold.value = -2;
        comp.knee.value = 6;
        comp.ratio.value = 1.5;
        comp.attack.value = 0.003;
        comp.release.value = 0.25;
      }
    }
    if (makeup) {
      makeup.gain.value = enabled ? 1.32 : 1.0;
    }
    rewireAudioChain();
  }, [rewireAudioChain]);

  useEffect(() => {
    normalizeVolumeRef.current = normalizeVolume;
    applyNormalization(normalizeVolume);
  }, [normalizeVolume, applyNormalization]);

  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  useEffect(() => { volumeRef.current = volume; }, [volume]);
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  // Helper to clear deck fade timers
  const clearDeckTimers = useCallback((deck: AudioDeck) => {
    if (deck.fadeTimer !== null) {
      window.clearTimeout(deck.fadeTimer);
      deck.fadeTimer = null;
    }
    if (deck.fallbackTimer !== null) {
      window.clearInterval(deck.fallbackTimer);
      deck.fallbackTimer = null;
    }
  }, []);

  const destroyDeckHls = useCallback((idx: 0 | 1) => {
    const decks = decksRef.current;
    if (!decks) return;
    const deck = decks[idx];
    if (deck.hls) {
      try { deck.hls.destroy(); } catch { /* ignore */ }
      deck.hls = null;
    }
    if (idx === activeDeckIdxRef.current) {
      hlsRef.current = null;
    }
  }, []);

  const cancelPendingPauseFade = useCallback(() => {
    if (pauseFadeTimerRef.current !== null) {
      window.clearTimeout(pauseFadeTimerRef.current);
      pauseFadeTimerRef.current = null;
    }
    pausingRef.current = false;
  }, []);

  const cancelAudioCtxSuspend = useCallback(() => {
    if (audioCtxSuspendTimerRef.current !== null) {
      window.clearTimeout(audioCtxSuspendTimerRef.current);
      audioCtxSuspendTimerRef.current = null;
    }
  }, []);

  const scheduleMasterFade = useCallback(
    (to: number, durationSec: number, fromOverride?: number, startOffsetSec = 0) => {
      const ctx = audioCtxRef.current;
      const master = masterFadeGainRef.current;
      if (!ctx || !master) return;
      const now = ctx.currentTime;
      const param = master.gain as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
      const currentVal = Number.isFinite(master.gain.value)
        ? Math.max(0, Math.min(1, master.gain.value))
        : 1;
      const start =
        typeof fromOverride === 'number'
          ? Math.max(0, Math.min(1, fromOverride))
          : currentVal;
      const target = Math.max(0, Math.min(1, to));
      const dur = Math.max(0.01, durationSec);
      const t0 = now + Math.max(0, startOffsetSec);

      if (typeof param.cancelAndHoldAtTime === 'function' && startOffsetSec <= 0 && fromOverride === undefined) {
        try {
          param.cancelAndHoldAtTime(now);
        } catch {
          param.cancelScheduledValues(now);
          param.setValueAtTime(start, now);
        }
      } else {
        param.cancelScheduledValues(now);
        param.setValueAtTime(start, now);
        if (t0 > now) {
          param.setValueAtTime(start, t0);
        }
      }

      try {
        param.setValueCurveAtTime(makeCosineFadeCurve(start, target, 64), t0, dur);
      } catch {
        param.setValueAtTime(start, t0);
        param.linearRampToValueAtTime(target, t0 + dur);
      }
    },
    []
  );

  const stopDeck = useCallback((idx: 0 | 1) => {
    const decks = decksRef.current;
    if (!decks) return;
    if (idx === activeDeckIdxRef.current) {
      cancelPendingPauseFade();
    }
    const deck = decks[idx];
    deck.fadingOut = false;
    deck.ownerReqId = -1;
    clearDeckTimers(deck);
    destroyDeckHls(idx);
    if (deck.gain && audioCtxRef.current) {
      const now = audioCtxRef.current.currentTime;
      deck.gain.gain.cancelScheduledValues(now);
      deck.gain.gain.setValueAtTime(0.0, now);
    }
    deck.audio.pause();
    deck.audio.removeAttribute('src');
    deck.audio.load();
    deck.audio.volume = volumeRef.current;
    deck.audio.muted = mutedRef.current;
    const done = deck.resolveFadeDone;
    deck.resolveFadeDone = null;
    deck.fadeDonePromise = null;
    done?.();
    if (!decks[0].fadeTimer && !decks[0].fallbackTimer && !decks[1].fadeTimer && !decks[1].fallbackTimer) {
      setIsCrossfading(false);
    }
  }, [cancelPendingPauseFade, clearDeckTimers, destroyDeckHls]);

  const beginDeckDeclickOut = useCallback((idx: 0 | 1, baseDurationSec = SWITCH_FADE_OUT_SEC) => {
    const decks = decksRef.current;
    if (!decks) return;
    const deck = decks[idx];
    if (deck.fadingOut) return;
    const playing = !deck.audio.paused && Boolean(deck.audio.src || deck.hls);
    const ctx = audioCtxRef.current;
    const curGain = readGain(deck.gain, 1.0);
    if (!playing || !ctx || !deck.gain || curGain <= 0.005) {
      stopDeck(idx);
      return;
    }
    const dur = Math.max(0.06, Math.min(baseDurationSec, curGain * baseDurationSec));
    clearDeckTimers(deck);
    deck.fadingOut = true;
    deck.ownerReqId = -1;
    deck.fadeDonePromise = new Promise<void>((res) => {
      deck.resolveFadeDone = res;
    });
    const now = ctx.currentTime;
    const param = deck.gain.gain as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
    if (typeof param.cancelAndHoldAtTime === 'function') {
      try {
        param.cancelAndHoldAtTime(now);
      } catch {
        param.cancelScheduledValues(now);
        param.setValueAtTime(curGain, now);
      }
    } else {
      param.cancelScheduledValues(now);
      param.setValueAtTime(curGain, now);
    }
    try {
      param.setValueCurveAtTime(makeCosineFadeCurve(curGain, 0.0, 64), now, dur);
    } catch {
      param.setValueAtTime(curGain, now);
      param.linearRampToValueAtTime(0.0, now + dur);
    }
    deck.fadeTimer = window.setTimeout(() => {
      deck.fadeTimer = null;
      if (deck.fadingOut) stopDeck(idx);
    }, Math.ceil(dur * 1000) + SWITCH_STOP_DELAY_EXTRA_MS);
  }, [clearDeckTimers, stopDeck]);

  const clearPreload = useCallback((stopStandbyIfPreloaded = true) => {
    preloadInFlightKeyRef.current = null;
    plannedNextIdxRef.current = null;
    const pre = preloadedRef.current;
    preloadedRef.current = null;
    if (stopStandbyIfPreloaded && pre) {
      const decks = decksRef.current;
      const deck = decks?.[pre.deckIdx];
      if (deck && pre.deckIdx !== activeDeckIdxRef.current && !deck.fadeTimer && !deck.fallbackTimer) {
        stopDeck(pre.deckIdx);
      }
    }
  }, [stopDeck]);

  const waitForDeckAudioStart = useCallback(
    (audio: HTMLAudioElement, reqId: number, maxWaitMs = 650): Promise<boolean> => {
      if (playRequestIdRef.current !== reqId) return Promise.resolve(false);
      if (audio.readyState >= 3 && !audio.paused && audio.currentTime > 0.01) {
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        let settled = false;
        let checkId: number | null = null;
        let timeoutId: number | null = null;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (checkId !== null) window.clearInterval(checkId);
          if (timeoutId !== null) window.clearTimeout(timeoutId);
          audio.removeEventListener('playing', onEvent);
          audio.removeEventListener('timeupdate', onEvent);
          resolve(ok);
        };
        const onEvent = () => {
          if (playRequestIdRef.current !== reqId) {
            finish(false);
            return;
          }
          if (audio.readyState >= 3 && !audio.paused && audio.currentTime > 0.01) {
            finish(true);
          }
        };
        audio.addEventListener('playing', onEvent);
        audio.addEventListener('timeupdate', onEvent);
        checkId = window.setInterval(onEvent, 25);
        timeoutId = window.setTimeout(() => {
          finish(playRequestIdRef.current === reqId);
        }, maxWaitMs);
      });
    },
    []
  );

  const runCrossfade = useCallback((outIdx: 0 | 1, inIdx: 0 | 1, durationSec: number) => {
    const decks = decksRef.current;
    if (!decks) return;
    const outDeck = decks[outIdx];
    const inDeck = decks[inIdx];
    clearDeckTimers(outDeck);
    clearDeckTimers(inDeck);
    outDeck.fadingOut = true;
    outDeck.ownerReqId = -1;
    inDeck.fadingOut = false;
    const dur = Math.max(0.25, durationSec);
    setIsCrossfading(true);

    const ctx = audioCtxRef.current;
    if (ctx && outDeck.gain && inDeck.gain) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const startOut = Math.max(0.0001, Math.min(1.0, readGain(outDeck.gain, 1.0)));
      const { fadeOut, fadeIn } = makeEqualPowerCurves(startOut, 64);
      fadeOut[0] = startOut;
      fadeIn[0] = 0.0001;
      fadeIn[fadeIn.length - 1] = 1.0;
      outDeck.gain.gain.cancelScheduledValues(now);
      inDeck.gain.gain.cancelScheduledValues(now);
      try {
        outDeck.gain.gain.setValueCurveAtTime(fadeOut, now, dur);
        inDeck.gain.gain.setValueCurveAtTime(fadeIn, now, dur);
      } catch {
        outDeck.gain.gain.setValueAtTime(startOut, now);
        outDeck.gain.gain.linearRampToValueAtTime(0.0001, now + dur);
        inDeck.gain.gain.setValueAtTime(0.0001, now);
        inDeck.gain.gain.linearRampToValueAtTime(1.0, now + dur);
      }
      // Keep element volumes at master volume while Web Audio handles gain
      outDeck.audio.volume = volumeRef.current;
      inDeck.audio.volume = volumeRef.current;
    } else {
      // Fallback volume ramp when Web Audio API is unavailable
      const targetVol = volumeRef.current;
      const startOutVol = Math.max(0, Math.min(targetVol, outDeck.audio.volume));
      const totalMs = dur * 1000;
      const startedAt = performance.now();
      inDeck.audio.volume = 0;
      outDeck.fallbackTimer = window.setInterval(() => {
        const elapsed = performance.now() - startedAt;
        const t = Math.min(1, elapsed / totalMs);
        const u = 0.5 - 0.5 * Math.cos(t * Math.PI);
        const angle = u * (Math.PI / 2);
        outDeck.audio.volume = Math.max(0, Math.cos(angle) * startOutVol);
        inDeck.audio.volume = Math.min(targetVol, Math.sin(angle) * targetVol);
        if (t >= 1 && outDeck.fallbackTimer !== null) {
          window.clearInterval(outDeck.fallbackTimer);
          outDeck.fallbackTimer = null;
        }
      }, 40);
    }

    outDeck.fadeTimer = window.setTimeout(() => {
      outDeck.fadeTimer = null;
      setIsCrossfading(false);
      if (outIdx !== activeDeckIdxRef.current) {
        stopDeck(outIdx);
      }
    }, Math.ceil(dur * 1000) + 120);
  }, [clearDeckTimers, stopDeck]);

  // Suspend WebAudio DSP graph while paused (after smooth pause fade finishes)
  useEffect(() => {
    if (isPlaying) {
      cancelAudioCtxSuspend();
      return;
    }
    cancelAudioCtxSuspend();
    audioCtxSuspendTimerRef.current = window.setTimeout(() => {
      audioCtxSuspendTimerRef.current = null;
      if (pausingRef.current) return;
      const decks = decksRef.current;
      const allPaused = !decks || (decks[0].audio.paused && decks[1].audio.paused);
      if (allPaused && audioCtxRef.current && audioCtxRef.current.state === 'running') {
        void audioCtxRef.current.suspend().catch(() => {});
      }
    }, 1400);
    return () => cancelAudioCtxSuspend();
  }, [isPlaying, cancelAudioCtxSuspend]);

  // Smooth 80ms clock ticker while playing + standby preload + pre-end auto-crossfade trigger
  const autoCrossfadeRef = useRef<() => void>(() => {});
  const preloadNextRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!isPlaying) return;
    let lastUiSyncAt = 0;
    let lastSyncedDur = -1;
    const syncClockUi = (force = false) => {
      const audio = audioRef.current;
      if (!audio || audio.paused || pausingRef.current) return;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : undefined;
      if (dur !== undefined) durationRef.current = dur;
      if (document.hidden && !force) return;
      const now = performance.now();
      const minInterval = highFreqClockRef.current ? 80 : 250;
      if (force || now - lastUiSyncAt >= minInterval) {
        lastUiSyncAt = now;
        emitTime(audio.currentTime, dur);
      }
      if (dur !== undefined) {
        if (force || Math.abs(dur - lastSyncedDur) > 0.25) {
          lastSyncedDur = dur;
          setDuration(dur);
        }
      }
    };
    const onVis = () => {
      if (!document.hidden) {
        syncClockUi(true);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    const timer = window.setInterval(() => {
      const audio = audioRef.current;
      if (audio && !audio.paused && !pausingRef.current) {
        syncClockUi(false);
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          const cf = crossfadeSecRef.current;
          const remaining = audio.duration - audio.currentTime;
          if (
            !crossfadeTriggeredRef.current &&
            repeatRef.current !== 'one' &&
            sleepModeRef.current !== 'track' &&
            audio.duration > Math.max(cf, 4) + 4
          ) {
            const preloadLead = Math.max(cf + 10, 12);
            if (remaining <= preloadLead && remaining > cf + 0.4) {
              preloadNextRef.current();
            }
            if (cf > 0 && remaining <= cf && remaining > 0.25) {
              autoCrossfadeRef.current();
            } else if (cf <= 0 && remaining <= 0.16 && remaining > 0 && preloadedRef.current?.ready) {
              // Gapless handoff on preloaded standby deck when crossfade is off
              crossfadeTriggeredRef.current = true;
              autoCrossfadeRef.current();
            }
          }
        }
      }
    }, 80);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(timer);
    };
  }, [isPlaying, emitTime]);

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
      volumeRef.current = clamped;
      if (decksRef.current) {
        decksRef.current[0].audio.volume = clamped;
        decksRef.current[1].audio.volume = clamped;
      }
    }
  }, [initialVolume]);

  const ensureAudioGraph = useCallback(() => {
    const decks = decksRef.current;
    if (!decks) return;
    if (!audioCtxRef.current) {
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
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
        const makeupGain = ctx.createGain();
        makeupGain.gain.value = 1.0;

        const dryGain = ctx.createGain();
        dryGain.gain.value = 1.0;
        const convolver = ctx.createConvolver();
        const wetGain = ctx.createGain();
        wetGain.gain.value = 0;

        const masterFade = ctx.createGain();
        masterFade.gain.value = 1.0;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.78;

        // Wire both Deck A and Deck B into the shared EQ / FX chain
        decks.forEach((deck, idx) => {
          const source = ctx.createMediaElementSource(deck.audio);
          const g = ctx.createGain();
          g.gain.value = idx === activeDeckIdxRef.current ? 1.0 : 0.0;
          source.connect(g);
          g.connect(preamp);
          deck.gain = g;
        });

        masterFade.connect(analyser);
        analyser.connect(ctx.destination);

        audioCtxRef.current = ctx;
        preampRef.current = preamp;
        bassBoostRef.current = bass;
        compressorRef.current = comp;
        makeupGainRef.current = makeupGain;
        filtersRef.current = filters;
        dryGainRef.current = dryGain;
        convolverRef.current = convolver;
        wetGainRef.current = wetGain;
        masterFadeGainRef.current = masterFade;
        analyserRef.current = analyser;
        chainSignatureRef.current = '';
        applyFxSettings(eqRef.current);
        applyNormalization(normalizeVolumeRef.current);
        rewireAudioChain();
      } catch {
        // Fallback silently if Web Audio isn't available
      }
    }
    cancelAudioCtxSuspend();
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
  }, [applyFxSettings, applyNormalization, cancelAudioCtxSuspend, rewireAudioChain]);

  const getAnalyser = useCallback(() => analyserRef.current, []);

  const destroyHls = useCallback(() => {
    destroyDeckHls(0);
    destroyDeckHls(1);
  }, [destroyDeckHls]);

  const updateMediaSessionPosition = useCallback((time: number, dur: number) => {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const safePos = Math.max(0, Math.min(dur, time));
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: 1,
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
    async (
      track: VkTrack,
      index: number,
      forceRefresh = false,
      startAtSec = 0,
      crossfadeMode: CrossfadeMode = 'none'
    ) => {
      const decks = decksRef.current;
      if (!decks) return;

      const reqId = ++playRequestIdRef.current;
      cancelPendingPauseFade();
      if (!forceRefresh) {
        retriedReqRef.current = -1;
        lastHistoryKeyRef.current = null;
        autoWaveFetchingRef.current = false;
      } else {
        retriedReqRef.current = reqId;
      }
      hlsNetRetriesRef.current = 0;

      ensureAudioGraph();

      const ensureMasterGainAwake = () => {
        const ctx = audioCtxRef.current;
        const master = masterFadeGainRef.current;
        if (!ctx || !master) return;
        const cur = readGain(master, 1.0);
        if (cur < 0.99 || masterFadingDownRef.current) {
          masterFadingDownRef.current = false;
          scheduleMasterFade(1.0, cur <= 0.02 ? 0.24 : 0.12, cur, cur <= 0.02 ? 0.01 : 0);
        }
      };

      const waitForOutgoingFadeOut = async (outgoingIdx: 0 | 1): Promise<boolean> => {
        const outDeck = decks[outgoingIdx];
        if (outDeck.fadingOut && outDeck.fadeDonePromise) {
          await outDeck.fadeDonePromise;
        }
        return playRequestIdRef.current === reqId;
      };

      const oldIdx = activeDeckIdxRef.current;
      const otherIdx: 0 | 1 = oldIdx === 0 ? 1 : 0;
      const oldDeck = decks[oldIdx];
      const cf = crossfadeSecRef.current;
      const oldPlaying = !oldDeck.audio.paused && !oldDeck.fadingOut && Boolean(oldDeck.audio.src || oldDeck.hls);
      const canOverlap = cf > 0 && !forceRefresh && crossfadeMode !== 'none' && oldPlaying;
      const pre = preloadedRef.current;
      const preloadHit =
        !forceRefresh &&
        startAtSec === 0 &&
        pre !== null &&
        pre.trackKey === track.key &&
        pre.deckIdx === otherIdx;

      if (preloadHit && pre) {
        preloadedRef.current = null;
        preloadInFlightKeyRef.current = null;
        plannedNextIdxRef.current = null;
        const targetDeck = decks[otherIdx];
        const targetAudio = targetDeck.audio;
        const enriched = pre.enriched;
        clearDeckTimers(targetDeck);
        targetDeck.fadingOut = false;
        targetDeck.ownerReqId = reqId;
        targetAudio.preservesPitch = true;
        targetAudio.playbackRate = 1;
        targetAudio.muted = mutedRef.current;

        try {
          if (canOverlap) {
            if (targetDeck.gain && audioCtxRef.current) {
              const now = audioCtxRef.current.currentTime;
              targetDeck.gain.gain.cancelScheduledValues(now);
              targetDeck.gain.gain.setValueAtTime(0.0001, now);
              targetAudio.volume = volumeRef.current;
            } else {
              targetAudio.volume = 0;
            }
            activeDeckIdxRef.current = otherIdx;
            audioRef.current = targetAudio;
            hlsRef.current = targetDeck.hls;
            crossfadeTriggeredRef.current = false;
            setCurrentIndex(index);
            indexRef.current = index;
            setCurrentTrack(enriched);
            trackRef.current = enriched;
            setCurrentTime(0);
            setDuration(enriched.duration || 0);
            setError(null);
            ensureMasterGainAwake();

            await targetAudio.play();
            const ready = await waitForDeckAudioStart(targetAudio, reqId, 250);
            if (!ready || playRequestIdRef.current !== reqId) {
              if (targetDeck.ownerReqId === reqId && !targetDeck.fadingOut) stopDeck(otherIdx);
              return;
            }

            const oldRemaining =
              Number.isFinite(oldDeck.audio.duration) && oldDeck.audio.duration > 0
                ? Math.max(0, oldDeck.audio.duration - oldDeck.audio.currentTime)
                : cf;
            const fadeDur =
              crossfadeMode === 'auto'
                ? Math.max(0.5, Math.min(cf, oldRemaining - 0.12))
                : Math.max(0.7, Math.min(cf, 3.0));
            runCrossfade(oldIdx, otherIdx, fadeDur);
            return;
          } else {
            if (oldPlaying) {
              beginDeckDeclickOut(oldIdx, SWITCH_FADE_OUT_SEC);
            } else {
              stopDeck(oldIdx);
            }
            targetAudio.volume = volumeRef.current;
            activeDeckIdxRef.current = otherIdx;
            audioRef.current = targetAudio;
            hlsRef.current = targetDeck.hls;
            crossfadeTriggeredRef.current = false;
            setCurrentIndex(index);
            indexRef.current = index;
            setCurrentTrack(enriched);
            trackRef.current = enriched;
            setCurrentTime(0);
            setDuration(enriched.duration || 0);
            setError(null);
            if (!(await waitForOutgoingFadeOut(oldIdx))) {
              if (targetDeck.ownerReqId === reqId && !targetDeck.fadingOut) stopDeck(otherIdx);
              return;
            }
            const ctx = audioCtxRef.current;
            if (ctx && targetDeck.gain) {
              if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
              const now = ctx.currentTime;
              targetDeck.gain.gain.cancelScheduledValues(now);
              targetDeck.gain.gain.setValueAtTime(0.0001, now);
              targetDeck.gain.gain.linearRampToValueAtTime(1.0, now + 0.015);
            }
            ensureMasterGainAwake();
            await targetAudio.play();
            if (playRequestIdRef.current !== reqId) {
              if (targetDeck.ownerReqId === reqId && !targetDeck.fadingOut) stopDeck(otherIdx);
            }
            return;
          }
        } catch {
          if (playRequestIdRef.current !== reqId) return;
          // Fall through to fresh resolve/load on error
          stopDeck(otherIdx);
        }
      }

      clearPreload(true);
      const declickOld = !canOverlap && oldPlaying && Boolean(audioCtxRef.current && oldDeck.gain);
      let targetIdx: 0 | 1;

      if (canOverlap) {
        // Leave outgoing deck playing cleanly while resolving the incoming track
        stopDeck(otherIdx);
        targetIdx = otherIdx;
      } else if (declickOld) {
        stopDeck(otherIdx);
        crossfadeTriggeredRef.current = false;
        beginDeckDeclickOut(oldIdx, SWITCH_FADE_OUT_SEC);
        activeDeckIdxRef.current = otherIdx;
        audioRef.current = decks[otherIdx].audio;
        hlsRef.current = null;
        targetIdx = otherIdx;
        setError(null);
        setIsLoading(true);
        setCurrentIndex(index);
        indexRef.current = index;
        setCurrentTrack(track);
        trackRef.current = track;
        setCurrentTime(0);
        setDuration(track.duration || 0);
      } else {
        crossfadeTriggeredRef.current = false;
        stopDeck(oldIdx);
        if (!decks[otherIdx].fadingOut) {
          stopDeck(otherIdx);
        }
        targetIdx = oldIdx;
        setError(null);
        setIsLoading(true);
        setCurrentIndex(index);
        indexRef.current = index;
        setCurrentTrack(track);
        trackRef.current = track;
        setCurrentTime(0);
        setDuration(track.duration || 0);
      }

      const resolved = await window.vkDesktop.resolveAudio(track, forceRefresh);
      if (playRequestIdRef.current !== reqId) return;
      if (!resolved.ok || !resolved.url) {
        if (canOverlap && crossfadeMode === 'auto') {
          // Keep current song playing smoothly until its natural end
          return;
        }
        setIsLoading(false);
        setIsPlaying(false);
        setError(resolved.error || 'Трек недоступен');
        return;
      }

      const src = resolved.url;
      const isHlsHint = Boolean(resolved.isHls);
      const enriched: VkTrack = {
        ...track,
        url: resolved.url,
        title: resolved.title || track.title,
        artist: resolved.artist || track.artist,
        coverUrl: resolved.coverUrl || track.coverUrl,
        lyricsUrl: resolved.lyricsUrl || track.lyricsUrl,
        isReplaced: Boolean(resolved.isReplaced || track.isReplaced),
      };

      if (playRequestIdRef.current !== reqId) return;

      const targetDeck = decks[targetIdx];
      const targetAudio = targetDeck.audio;
      const isHls = isHlsHint || /\.m3u8(\?|$)/i.test(src);
      clearDeckTimers(targetDeck);
      targetDeck.fadingOut = false;
      targetDeck.ownerReqId = reqId;

      const applyPlaybackProps = () => {
        targetAudio.preservesPitch = true;
        targetAudio.playbackRate = 1;
        targetAudio.muted = mutedRef.current;
      };

      const activateAndStart = async () => {
        if (playRequestIdRef.current !== reqId) return;
        ensureMasterGainAwake();
        if (canOverlap) {
          // Pre-mute incoming deck before play() so there is zero pop
          if (targetDeck.gain && audioCtxRef.current) {
            const now = audioCtxRef.current.currentTime;
            targetDeck.gain.gain.cancelScheduledValues(now);
            targetDeck.gain.gain.setValueAtTime(0.0001, now);
            targetAudio.volume = volumeRef.current;
          } else {
            targetAudio.volume = 0;
          }

          activeDeckIdxRef.current = targetIdx;
          audioRef.current = targetAudio;
          hlsRef.current = targetDeck.hls;
          crossfadeTriggeredRef.current = false;
          setCurrentIndex(index);
          indexRef.current = index;
          setCurrentTrack(enriched);
          trackRef.current = enriched;
          setCurrentTime(startAtSec);
          setDuration(enriched.duration || 0);
          setError(null);

          await targetAudio.play();
          const ready = await waitForDeckAudioStart(targetAudio, reqId, 1400);
          if (!ready || playRequestIdRef.current !== reqId) {
            if (targetDeck.ownerReqId === reqId && !targetDeck.fadingOut) stopDeck(targetIdx);
            return;
          }

          const oldRemaining =
            Number.isFinite(oldDeck.audio.duration) && oldDeck.audio.duration > 0
              ? Math.max(0, oldDeck.audio.duration - oldDeck.audio.currentTime)
              : cf;
          const fadeDur =
            crossfadeMode === 'auto'
              ? Math.max(0.5, Math.min(cf, oldRemaining - 0.12))
              : Math.max(0.7, Math.min(cf, 3.0));
          runCrossfade(oldIdx, targetIdx, fadeDur);
        } else {
          const outgoingIdx: 0 | 1 = targetIdx === 0 ? 1 : 0;
          const hadOutgoingFade = declickOld || decks[outgoingIdx].fadingOut;
          if (!(await waitForOutgoingFadeOut(outgoingIdx))) {
            if (targetDeck.ownerReqId === reqId && !targetDeck.fadingOut) stopDeck(targetIdx);
            return;
          }
          ensureMasterGainAwake();
          if (targetDeck.gain && audioCtxRef.current) {
            const now = audioCtxRef.current.currentTime;
            targetDeck.gain.gain.cancelScheduledValues(now);
            if (hadOutgoingFade) {
              targetDeck.gain.gain.setValueAtTime(0.0001, now);
              targetDeck.gain.gain.linearRampToValueAtTime(1.0, now + 0.015);
            } else {
              targetDeck.gain.gain.setValueAtTime(1.0, now);
            }
          }
          targetAudio.volume = volumeRef.current;
          activeDeckIdxRef.current = targetIdx;
          audioRef.current = targetAudio;
          hlsRef.current = targetDeck.hls;
          crossfadeTriggeredRef.current = false;
          setCurrentTrack(enriched);
          trackRef.current = enriched;
          await targetAudio.play();
          if (playRequestIdRef.current !== reqId) {
            if (targetDeck.ownerReqId === reqId && !targetDeck.fadingOut) stopDeck(targetIdx);
          }
        }
      };

      const retryFreshOnce = () => {
        if (playRequestIdRef.current !== reqId) return false;
        if (enriched.localPath || forceRefresh || retriedReqRef.current === reqId) return false;
        retriedReqRef.current = reqId;
        void loadAndPlay(enriched, index, true, 0, 'none');
        return true;
      };

      if (!canOverlap) {
        setCurrentTrack(enriched);
        trackRef.current = enriched;
      }

      try {
        if (isHls && Hls.isSupported()) {
          const hls = new Hls(AUDIO_HLS_CONFIG);
          targetDeck.hls = hls;
          if (targetIdx === activeDeckIdxRef.current) hlsRef.current = hls;
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (targetDeck.hls !== hls || playRequestIdRef.current !== reqId) return;
            applyPlaybackProps();
            if (startAtSec > 1) {
              const target =
                Number.isFinite(targetAudio.duration) && targetAudio.duration > 3
                  ? Math.min(startAtSec, targetAudio.duration - 2)
                  : startAtSec;
              targetAudio.currentTime = target;
              if (!canOverlap) setCurrentTime(target);
            }
            void activateAndStart().catch((err) => {
              if (playRequestIdRef.current !== reqId) return;
              if (canOverlap && crossfadeMode === 'auto') {
                stopDeck(targetIdx);
                return;
              }
              if (!retryFreshOnce()) {
                setError(err instanceof Error ? err.message : 'Ошибка воспроизведения');
                setIsLoading(false);
                setIsPlaying(false);
              }
            });
          });
          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (!data.fatal || targetDeck.hls !== hls || playRequestIdRef.current !== reqId) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              if (hlsNetRetriesRef.current < 2) {
                hlsNetRetriesRef.current += 1;
                hls.startLoad();
                return;
              }
              if (canOverlap && crossfadeMode === 'auto') {
                stopDeck(targetIdx);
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
              if (canOverlap && crossfadeMode === 'auto') {
                stopDeck(targetIdx);
                return;
              }
              if (retryFreshOnce()) return;
              setError('Ошибка декодирования HLS-потока');
            } else {
              if (canOverlap && crossfadeMode === 'auto') {
                stopDeck(targetIdx);
                return;
              }
              if (retryFreshOnce()) return;
              setError('Ошибка HLS-потока');
            }
            destroyDeckHls(targetIdx);
            setIsPlaying(false);
            setIsLoading(false);
          });
          hls.loadSource(src);
          hls.attachMedia(targetAudio);
        } else {
          targetAudio.src = src;
          applyPlaybackProps();
          if (startAtSec > 1) {
            const onMeta = () => {
              if (
                playRequestIdRef.current === reqId &&
                Number.isFinite(targetAudio.duration) &&
                startAtSec < targetAudio.duration - 2
              ) {
                targetAudio.currentTime = startAtSec;
                if (!canOverlap) setCurrentTime(startAtSec);
              }
            };
            targetAudio.addEventListener('loadedmetadata', onMeta, { once: true });
          }
          targetAudio.load();
          await activateAndStart();
        }
      } catch (err) {
        if (playRequestIdRef.current !== reqId) return;
        if (canOverlap && crossfadeMode === 'auto') {
          stopDeck(targetIdx);
          return;
        }
        if (retryFreshOnce()) return;
        stopDeck(targetIdx);
        setIsLoading(false);
        setIsPlaying(false);
        setError(err instanceof Error ? err.message : 'Не удалось воспроизвести трек');
      }
    },
    [beginDeckDeclickOut, cancelPendingPauseFade, clearDeckTimers, clearPreload, destroyDeckHls, ensureAudioGraph, runCrossfade, scheduleMasterFade, stopDeck, waitForDeckAudioStart]
  );

  const preloadTrackOnStandby = useCallback(
    async (nextTrack: VkTrack, nextIdx: number, standbyIdx: 0 | 1) => {
      const decks = decksRef.current;
      if (!decks || preloadInFlightKeyRef.current === nextTrack.key) return;
      if (preloadedRef.current?.trackKey === nextTrack.key) return;
      preloadInFlightKeyRef.current = nextTrack.key;
      try {
        const resolved = await window.vkDesktop.resolveAudio(nextTrack, false);
        if (preloadInFlightKeyRef.current !== nextTrack.key) return;
        if (standbyIdx === activeDeckIdxRef.current) return;
        const deck = decks[standbyIdx];
        if (!deck || deck.fadingOut || deck.fadeTimer || deck.fallbackTimer || !deck.audio.paused) return;
        if (!resolved.ok || !resolved.url) {
          preloadInFlightKeyRef.current = null;
          return;
        }
        const src = resolved.url;
        const isHls = Boolean(resolved.isHls) || /\.m3u8(\?|$)/i.test(src);
        const enriched: VkTrack = {
          ...nextTrack,
          url: src,
          title: resolved.title || nextTrack.title,
          artist: resolved.artist || nextTrack.artist,
          coverUrl: resolved.coverUrl || nextTrack.coverUrl,
          lyricsUrl: resolved.lyricsUrl || nextTrack.lyricsUrl,
          isReplaced: Boolean(resolved.isReplaced || nextTrack.isReplaced),
        };

        destroyDeckHls(standbyIdx);
        const audio = deck.audio;
        audio.pause();
        if (deck.gain && audioCtxRef.current) {
          const now = audioCtxRef.current.currentTime;
          deck.gain.gain.cancelScheduledValues(now);
          deck.gain.gain.setValueAtTime(0.0001, now);
        }
        audio.volume = volumeRef.current;
        audio.muted = mutedRef.current;
        audio.preservesPitch = true;
        audio.playbackRate = 1;

        const entry: PreloadedDeck = {
          deckIdx: standbyIdx,
          trackKey: nextTrack.key,
          queueIndex: nextIdx,
          enriched,
          ready: false,
        };
        preloadedRef.current = entry;
        preloadInFlightKeyRef.current = null;

        if (isHls && Hls.isSupported()) {
          const hls = new Hls({ ...AUDIO_HLS_CONFIG, autoStartLoad: true });
          deck.hls = hls;
          hls.on(Hls.Events.FRAG_BUFFERED, () => {
            if (preloadedRef.current === entry) entry.ready = true;
          });
          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (data.fatal && preloadedRef.current === entry) {
              destroyDeckHls(standbyIdx);
              preloadedRef.current = null;
            }
          });
          hls.loadSource(src);
          hls.attachMedia(audio);
        } else {
          const onReady = () => {
            if (preloadedRef.current === entry) entry.ready = true;
          };
          audio.addEventListener('canplay', onReady, { once: true });
          audio.src = src;
          audio.load();
        }
      } catch {
        if (preloadInFlightKeyRef.current === nextTrack.key) {
          preloadInFlightKeyRef.current = null;
        }
      }
    },
    [destroyDeckHls]
  );

  const togglePlayPause = useCallback(() => {
    const decks = decksRef.current;
    const audio = audioRef.current;
    if (!audio || !decks) return;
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
    const activeDeck = decks[activeDeckIdxRef.current];
    const ctx = audioCtxRef.current;
    const master = masterFadeGainRef.current;
    if (audio.paused || pausingRef.current) {
      cancelPendingPauseFade();
      cancelAudioCtxSuspend();
      masterFadingDownRef.current = false;
      if (ctx && master) {
        if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
        if (audio.paused) {
          scheduleMasterFade(1.0, RESUME_FADE_SEC, 0.0, 0.012);
          void audio.play().catch(() => {});
        } else {
          // Resumed mid-fade-out: smoothly reverse back up to 1.0 with zero jump
          const cur = Math.max(0.0, Math.min(1.0, readGain(master, 1.0)));
          const remainingDur = Math.max(0.06, (1 - cur) * RESUME_FADE_SEC);
          scheduleMasterFade(1.0, remainingDur, cur);
        }
      } else {
        void audio.play().catch(() => {});
      }
      if (ctx && activeDeck.gain && readGain(activeDeck.gain, 1.0) < 0.99) {
        const now = ctx.currentTime;
        activeDeck.gain.gain.cancelScheduledValues(now);
        activeDeck.gain.gain.setValueAtTime(1.0, now);
      }
      setIsPlaying(true);
    } else {
      const otherIdx: 0 | 1 = activeDeckIdxRef.current === 0 ? 1 : 0;
      const otherDeck = decks[otherIdx];
      if (!preloadedRef.current || otherDeck.fadeTimer || otherDeck.fallbackTimer) {
        stopDeck(otherIdx);
      }
      setIsCrossfading(false);
      if (ctx && master) {
        pausingRef.current = true;
        masterFadingDownRef.current = true;
        setIsPlaying(false);
        scheduleMasterFade(0.0, PAUSE_FADE_SEC);
        pauseFadeTimerRef.current = window.setTimeout(() => {
          pauseFadeTimerRef.current = null;
          pausingRef.current = false;
          // Leave masterFadeGain at exact 0.0 while paused so Chromium's draining
          // MediaElementAudioSourceNode buffer stays 100% silent (zero click/crackle).
          audio.pause();
        }, PAUSE_STOP_DELAY_MS);
      } else {
        audio.pause();
      }
    }
  }, [cancelAudioCtxSuspend, cancelPendingPauseFade, ensureAudioGraph, loadAndPlay, scheduleMasterFade, stopDeck]);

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

      clearPreload(true);
      setQueue(tracks);
      queueRef.current = tracks;
      void loadAndPlay(clicked, safeIdx, false, 0, 'none');
    },
    [clearPreload, loadAndPlay, togglePlayPause]
  );

  const playShuffled = useCallback(
    (tracks: VkTrack[]) => {
      if (tracks.length === 0) return;
      const copy = [...tracks];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      clearPreload(true);
      setShuffle(true);
      setQueue(copy);
      queueRef.current = copy;
      void loadAndPlay(copy[0], 0, false, 0, 'none');
    },
    [clearPreload, loadAndPlay]
  );

  const pickNextIndex = useCallback((fromEnded: boolean): number | null => {
    const q = queueRef.current;
    if (q.length === 0) return null;
    if (
      fromEnded &&
      plannedNextIdxRef.current !== null &&
      plannedNextIdxRef.current >= 0 &&
      plannedNextIdxRef.current < q.length &&
      plannedNextIdxRef.current !== indexRef.current
    ) {
      const locked = plannedNextIdxRef.current;
      plannedNextIdxRef.current = null;
      return locked;
    }
    if (shuffleRef.current && q.length > 1) {
      let nextIdx = indexRef.current;
      do {
        nextIdx = Math.floor(Math.random() * q.length);
      } while (nextIdx === indexRef.current);
      return nextIdx;
    }
    const candidate = indexRef.current + 1;
    if (candidate >= q.length) {
      return repeatRef.current === 'all' || !fromEnded ? 0 : null;
    }
    return candidate;
  }, []);

  const triggerQueueEndWave = useCallback((mode: CrossfadeMode) => {
    if (!onQueueEndRef.current || !trackRef.current || autoWaveFetchingRef.current) return;
    autoWaveFetchingRef.current = true;
    const lastTrack = trackRef.current;
    const reqId = playRequestIdRef.current;
    void onQueueEndRef.current(lastTrack)
      .then((more) => {
        autoWaveFetchingRef.current = false;
        if (playRequestIdRef.current !== reqId) return;
        if (!more || more.length === 0) return;
        const existingKeys = new Set(queueRef.current.map((t) => t.key));
        const fresh = more.filter((t) => !existingKeys.has(t.key));
        if (fresh.length === 0) return;
        const startIdx = queueRef.current.length;
        const merged = [...queueRef.current, ...fresh];
        setQueue(merged);
        queueRef.current = merged;
        void loadAndPlay(fresh[0], startIdx, false, 0, mode);
      })
      .catch(() => {
        autoWaveFetchingRef.current = false;
      });
  }, [loadAndPlay]);

  const playNext = useCallback(
    (fromEnded = false) => {
      if (fromEnded && sleepModeRef.current === 'track') {
        setSleepModeState('off');
        setSleepRemainingSec(0);
        const otherIdx: 0 | 1 = activeDeckIdxRef.current === 0 ? 1 : 0;
        stopDeck(otherIdx);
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

      if (
        !fromEnded &&
        infiniteQueueRef.current &&
        !shuffleRef.current &&
        repeatRef.current !== 'all' &&
        indexRef.current + 1 >= q.length
      ) {
        triggerQueueEndWave('none');
        return;
      }

      const nextIdx = pickNextIndex(fromEnded);
      if (nextIdx === null) {
        triggerQueueEndWave('none');
        return;
      }
      void loadAndPlay(q[nextIdx], nextIdx, false, 0, 'none');
    },
    [loadAndPlay, pickNextIndex, reportToMain, stopDeck, triggerQueueEndWave]
  );

  // Wire standby preload & pre-end automatic crossfade callbacks
  preloadNextRef.current = () => {
    const decks = decksRef.current;
    if (!decks || preloadedRef.current || preloadInFlightKeyRef.current) return;
    const otherIdx: 0 | 1 = activeDeckIdxRef.current === 0 ? 1 : 0;
    const otherDeck = decks[otherIdx];
    if (!otherDeck || otherDeck.fadeTimer || otherDeck.fallbackTimer || !otherDeck.audio.paused) return;
    const q = queueRef.current;
    if (q.length === 0) return;
    let nextIdx = plannedNextIdxRef.current;
    if (nextIdx === null || nextIdx < 0 || nextIdx >= q.length || nextIdx === indexRef.current) {
      nextIdx = pickNextIndex(true);
      plannedNextIdxRef.current = nextIdx;
    }
    if (nextIdx !== null && q[nextIdx]) {
      void preloadTrackOnStandby(q[nextIdx], nextIdx, otherIdx);
    }
  };

  autoCrossfadeRef.current = () => {
    const q = queueRef.current;
    if (q.length === 0) return;
    const nextIdx = pickNextIndex(true);
    if (nextIdx !== null) {
      crossfadeTriggeredRef.current = true;
      void loadAndPlay(q[nextIdx], nextIdx, false, 0, 'auto');
    } else if (onQueueEndRef.current && trackRef.current && !autoWaveFetchingRef.current) {
      crossfadeTriggeredRef.current = true;
      triggerQueueEndWave('auto');
    }
  };

  const playPrev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      if (crossfadeTriggeredRef.current) {
        playRequestIdRef.current += 1;
        crossfadeTriggeredRef.current = false;
        autoWaveFetchingRef.current = false;
        const otherIdx: 0 | 1 = activeDeckIdxRef.current === 0 ? 1 : 0;
        stopDeck(otherIdx);
      }
      reportToMain(trackRef.current, !audio.paused, 0, audio.duration || 0, true);
      return;
    }
    const q = queueRef.current;
    if (q.length === 0) return;
    let prevIdx = indexRef.current - 1;
    if (prevIdx < 0) prevIdx = repeatRef.current === 'all' ? q.length - 1 : 0;
    void loadAndPlay(q[prevIdx], prevIdx, false, 0, 'none');
  }, [loadAndPlay, reportToMain, stopDeck]);

  const cancelPendingCrossfadeIfNeeded = useCallback((newTime: number, dur: number) => {
    if (!crossfadeTriggeredRef.current) return;
    if (dur - newTime > crossfadeSecRef.current + 1) {
      playRequestIdRef.current += 1;
      crossfadeTriggeredRef.current = false;
      autoWaveFetchingRef.current = false;
      const otherIdx: 0 | 1 = activeDeckIdxRef.current === 0 ? 1 : 0;
      stopDeck(otherIdx);
    }
  }, [stopDeck]);

  const seek = useCallback(
    (ratio: number) => {
      const audio = audioRef.current;
      if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
      const clamped = Math.max(0, Math.min(1, ratio));
      const target = clamped * audio.duration;
      audio.currentTime = target;
      setCurrentTime(target);
      cancelPendingCrossfadeIfNeeded(target, audio.duration);
      reportToMain(trackRef.current, !audio.paused, target, audio.duration, true);
    },
    [cancelPendingCrossfadeIfNeeded, reportToMain]
  );

  const seekRelative = useCallback(
    (deltaSec: number) => {
      const audio = audioRef.current;
      if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
      const target = Math.max(0, Math.min(audio.duration, audio.currentTime + deltaSec));
      audio.currentTime = target;
      setCurrentTime(target);
      cancelPendingCrossfadeIfNeeded(target, audio.duration);
      reportToMain(trackRef.current, !audio.paused, target, audio.duration, true);
    },
    [cancelPendingCrossfadeIfNeeded, reportToMain]
  );

  const setVolume = useCallback(
    (vol: number) => {
      volumeHydratedRef.current = true;
      const clamped = Math.max(0, Math.min(1, vol));
      setVolumeState(clamped);
      volumeRef.current = clamped;
      if (clamped > 0 && muted) setMuted(false);
      const decks = decksRef.current;
      if (decks) {
        const active = decks[activeDeckIdxRef.current];
        if (!decks[0].fallbackTimer && !decks[1].fallbackTimer) {
          active.audio.volume = clamped;
          const other = decks[activeDeckIdxRef.current === 0 ? 1 : 0];
          if (other.audio.paused) other.audio.volume = clamped;
        }
      }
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
    clearPreload(true);
    setRepeat((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }, [clearPreload]);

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
    clearPreload(true);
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
  }, [clearPreload, destroyHls, loadAndPlay, reportToMain]);

  const moveQueueItem = useCallback((from: number, to: number) => {
    clearPreload(true);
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
  }, [clearPreload]);

  const clearQueue = useCallback(() => {
    clearPreload(true);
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
  }, [clearPreload]);

  // Sleep countdown interval
  useEffect(() => {
    if (sleepMode === 'off' || sleepMode === 'track') return;
    const timer = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          setSleepModeState('off');
          if (audioRef.current && !audioRef.current.paused && !pausingRef.current) {
            togglePlayPause();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [sleepMode, togglePlayPause]);

  // Dual-deck (A/B) audio elements for true overlapping crossfade
  useEffect(() => {
    const createDeck = (): AudioDeck => {
      const audio = new Audio();
      audio.crossOrigin = 'anonymous';
      audio.preload = 'auto';
      audio.volume = volumeRef.current;
      audio.muted = mutedRef.current;
      audio.preservesPitch = true;
      return { audio, hls: null, gain: null, fadeTimer: null, fallbackTimer: null, fadingOut: false, ownerReqId: -1, fadeDonePromise: null, resolveFadeDone: null };
    };

    const decks: [AudioDeck, AudioDeck] = [createDeck(), createDeck()];
    decksRef.current = decks;
    activeDeckIdxRef.current = 0;
    audioRef.current = decks[0].audio;
    hlsRef.current = null;

    const cleanups: Array<() => void> = [];

    decks.forEach((deck, idx) => {
      const deckIdx = idx as 0 | 1;
      const audio = deck.audio;

      const onPlay = () => {
        if (deckIdx !== activeDeckIdxRef.current || deck.fadingOut) return;
        setIsPlaying(true);
        setIsLoading(false);
        reportToMain(trackRef.current, true, audio.currentTime, audio.duration || 0, true);
        if (trackRef.current && lastHistoryKeyRef.current !== trackRef.current.key) {
          lastHistoryKeyRef.current = trackRef.current.key;
          onTrackStartedRef.current?.(trackRef.current);
        }
      };
      const onPause = () => {
        if (deckIdx !== activeDeckIdxRef.current || deck.fadingOut) return;
        setIsPlaying(false);
        reportToMain(trackRef.current, false, audio.currentTime, audio.duration || 0, true);
      };
      let lastTuEmitAt = 0;
      let lastTuDur = -1;
      const onTimeUpdate = () => {
        if (deckIdx !== activeDeckIdxRef.current || deck.fadingOut) return;
        const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : undefined;
        if (dur !== undefined) {
          durationRef.current = dur;
          if (Math.abs(dur - lastTuDur) > 0.25) {
            lastTuDur = dur;
            setDuration(dur);
          }
        }
        if (!document.hidden) {
          const now = performance.now();
          if (now - lastTuEmitAt >= 200) {
            lastTuEmitAt = now;
            emitTime(audio.currentTime, dur);
          }
        } else {
          currentTimeRef.current = audio.currentTime;
        }
        reportToMain(trackRef.current, !audio.paused, audio.currentTime, audio.duration || 0, false);
      };
      const onWaiting = () => {
        if (deckIdx !== activeDeckIdxRef.current || deck.fadingOut) return;
        setIsLoading(true);
      };
      const onCanPlay = () => {
        if (deckIdx !== activeDeckIdxRef.current || deck.fadingOut) return;
        setIsLoading(false);
      };
      const onEnded = () => {
        if (deckIdx !== activeDeckIdxRef.current || deck.fadingOut) return;
        playNext(true);
      };
      const onError = () => {
        if (deckIdx !== activeDeckIdxRef.current || deck.fadingOut) return;
        if (deck.hls || !audio.src || !trackRef.current) return;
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

      cleanups.push(() => {
        audio.removeEventListener('play', onPlay);
        audio.removeEventListener('pause', onPause);
        audio.removeEventListener('timeupdate', onTimeUpdate);
        audio.removeEventListener('waiting', onWaiting);
        audio.removeEventListener('canplay', onCanPlay);
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('error', onError);
      });
    });

    return () => {
      cancelPendingPauseFade();
      cancelAudioCtxSuspend();
      preloadedRef.current = null;
      preloadInFlightKeyRef.current = null;
      plannedNextIdxRef.current = null;
      stopDeck(0);
      stopDeck(1);
      cleanups.forEach((fn) => fn());
      decksRef.current = null;
      audioRef.current = null;
      hlsRef.current = null;
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      chainSignatureRef.current = '';
      analyserRef.current = null;
      filtersRef.current = [];
      preampRef.current = null;
      bassBoostRef.current = null;
      dryGainRef.current = null;
      wetGainRef.current = null;
      masterFadeGainRef.current = null;
      convolverRef.current = null;
      impulseBuffersRef.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const decks = decksRef.current;
    if (!decks) return;
    decks.forEach((deck, idx) => {
      deck.audio.muted = muted;
      if (idx === activeDeckIdxRef.current && !decks[0].fallbackTimer && !decks[1].fallbackTimer) {
        deck.audio.volume = volume;
      }
    });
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
        if (audioRef.current && !audioRef.current.paused && !pausingRef.current) {
          togglePlayPause();
        }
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

  const appendToQueue = useCallback((more: VkTrack[]) => {
    if (!more || more.length === 0) return;
    setQueue((prev) => {
      const existing = new Set(prev.map((t) => t.key));
      const fresh = more.filter((t) => t.key && !existing.has(t.key));
      if (fresh.length === 0) return prev;
      const next = [...prev, ...fresh];
      queueRef.current = next;
      return next;
    });
  }, []);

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
      currentTime: currentTimeRef.current,
      duration,
      volume,
      muted,
      shuffle,
      repeat,
      error,
      sleepMode,
      sleepRemainingSec,
      isCrossfading,
    } satisfies AudioEngineState,
    subscribeTime,
    getPlaybackTime,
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
    toggleShuffle: () => {
      clearPreload(true);
      setShuffle((v) => !v);
    },
    cycleRepeat,
    setSleepTimer,
    playNextInQueue,
    addToQueue,
    appendToQueue,
    removeFromQueue,
    moveQueueItem,
    clearQueue,
    reloadCurrent,
  };
}
