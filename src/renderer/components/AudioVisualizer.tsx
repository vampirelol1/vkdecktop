import { useEffect, useRef } from 'react';
import type { VisualizerMode } from '../../shared/types';

interface Props {
  getAnalyser: () => AnalyserNode | null;
  isPlaying: boolean;
  enabled: boolean;
  variant?: 'focus' | 'mini' | 'preview';
  mode?: VisualizerMode;
  onCycleMode?: () => void;
}

const MODE_LABELS: Record<VisualizerMode, string> = {
  bars: 'Спектр',
  wave: 'Волна',
  halo: 'Ореол',
  mirror: 'Зеркало',
};

const MIN_FREQ = 45;
const MAX_FREQ = 14000;

function sampleLogBands(
  data: Uint8Array,
  sampleRate: number,
  fftSize: number,
  barCount: number,
  out: Float32Array
): void {
  const binHz = sampleRate / fftSize;
  const maxIdx = data.length - 1;
  const ratioLog = MAX_FREQ / MIN_FREQ;

  for (let i = 0; i < barCount; i++) {
    const f0 = MIN_FREQ * Math.pow(ratioLog, i / barCount);
    const f1 = MIN_FREQ * Math.pow(ratioLog, (i + 1) / barCount);
    const b0 = Math.max(0, Math.min(maxIdx, Math.floor(f0 / binHz)));
    const b1 = Math.max(b0, Math.min(maxIdx, Math.ceil(f1 / binHz)));

    let sum = 0;
    let peak = 0;
    let count = 0;
    for (let b = b0; b <= b1; b++) {
      const v = data[b];
      sum += v;
      if (v > peak) peak = v;
      count += 1;
    }
    const avg = count > 0 ? sum / count : 0;
    const blended = avg * 0.55 + peak * 0.45;
    // Gentle treble compensation so high frequencies on the right stay lively
    const tilt = 1 + (i / Math.max(1, barCount - 1)) * 0.55;
    const norm = Math.max(0, Math.min(1, (blended / 255) * tilt));
    out[i] = Math.pow(norm, 0.86);
  }
}

export function AudioVisualizer({
  getAnalyser,
  isPlaying,
  enabled,
  variant = 'focus',
  mode = 'bars',
  onCycleMode,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const peaksRef = useRef<number[]>([]);
  const smoothedRef = useRef<Float32Array | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !enabled) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const isMini = variant === 'mini';
    const isPreview = variant === 'preview';
    const barCount = isMini ? 16 : isPreview ? 32 : 42;
    const gap = isMini ? 1.5 : 3;
    const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

    if (peaksRef.current.length !== barCount) {
      peaksRef.current = new Array(barCount).fill(0);
    }
    if (!smoothedRef.current || smoothedRef.current.length !== barCount) {
      smoothedRef.current = new Float32Array(barCount);
    }
    const rawBands = new Float32Array(barCount);
    let freqData = new Uint8Array(256);
    let timeData = new Uint8Array(512);
    let intervalId: number | null = null;
    let cachedAccent = '';
    let lastAccentReadAt = -1000;
    let cachedGrad: CanvasGradient | null = null;
    let cachedGradKey = '';
    const frameInterval = isMini ? 66 : 33;

    const getGrad = (accent: string) => {
      const key = `${mode}:${accent}`;
      if (cachedGrad && cachedGradKey === key) return cachedGrad;
      let grad: CanvasGradient;
      if (mode === 'halo') {
        grad = ctx.createLinearGradient(0, 0, 0, height);
        grad.addColorStop(0, accent);
        grad.addColorStop(0.5, isMini ? accent : '#ffffff');
        grad.addColorStop(1, accent);
      } else if (mode === 'mirror') {
        grad = ctx.createLinearGradient(0, 0, width, 0);
        grad.addColorStop(0, accent);
        grad.addColorStop(0.5, isMini ? accent : '#ffffff');
        grad.addColorStop(1, accent);
      } else {
        grad = ctx.createLinearGradient(0, height, 0, 0);
        grad.addColorStop(0, accent);
        grad.addColorStop(1, isMini ? accent : '#ffffff');
      }
      cachedGrad = grad;
      cachedGradKey = key;
      return grad;
    };

    const drawStatic = (accent: string) => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = accent;
      ctx.strokeStyle = accent;
      ctx.globalAlpha = isMini ? 0.38 : 0.28;
      if (mode === 'wave') {
        ctx.lineWidth = isMini ? 1.5 : 2;
        ctx.beginPath();
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        ctx.stroke();
      } else {
        const baseH = isMini ? 2 : 3;
        const yBase = mode === 'halo' || mode === 'mirror' ? height / 2 - baseH / 2 : height - baseH;
        for (let i = 0; i < barCount; i++) {
          ctx.fillRect(i * (barWidth + gap), yBase, barWidth, baseH);
        }
      }
      ctx.globalAlpha = 1;
    };

    const getAccent = (now?: number) => {
      if (!cachedAccent || now === undefined || now - lastAccentReadAt >= 500) {
        cachedAccent =
          getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3f8ae0';
        lastAccentReadAt = now ?? 0;
      }
      return cachedAccent;
    };

    if (!isPlaying && !isPreview) {
      drawStatic(getAccent());
      return;
    }

    const scheduleNext = () => {
      // Interval-driven for all variants to avoid 240 Hz BeginMainFrame wakeups
    };

    const render = (now: number) => {
      if (document.hidden) return;

      ctx.clearRect(0, 0, width, height);
      const accent = getAccent(now);
      const useDemo = isPreview;
      const analyser = !isPreview && isPlaying ? getAnalyser() : null;

      if (!analyser && !useDemo) {
        drawStatic(accent);
        scheduleNext();
        return;
      }

      if (mode === 'wave') {
        const len = useDemo ? 64 : analyser!.fftSize;
        if (timeData.length !== len) timeData = new Uint8Array(len);
        if (useDemo) {
          const t = now * 0.004;
          for (let i = 0; i < len; i++) {
            const u = i / (len - 1);
            const env = Math.sin(u * Math.PI);
            const s =
              Math.sin(u * 14 + t) * 0.45 +
              Math.sin(u * 27 - t * 1.4) * 0.25 +
              Math.sin(u * 7 + t * 0.6) * 0.22;
            timeData[i] = Math.max(0, Math.min(255, Math.round(128 + s * env * 95)));
          }
        } else {
          analyser!.getByteTimeDomainData(timeData);
        }

        ctx.strokeStyle = accent;
        ctx.lineWidth = isMini ? 1.8 : 2.4;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.shadowBlur = 0;
        ctx.beginPath();
        const slice = width / (len - 1);
        const amp = height * (isMini ? 0.46 : 0.44);
        for (let i = 0; i < len; i++) {
          const v = timeData[i] / 128 - 1;
          const x = i * slice;
          const y = height / 2 + v * amp;
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            const prevX = (i - 1) * slice;
            const prevV = timeData[i - 1] / 128 - 1;
            const prevY = height / 2 + prevV * amp;
            ctx.quadraticCurveTo(prevX, prevY, (prevX + x) / 2, (prevY + y) / 2);
          }
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
        scheduleNext();
        return;
      }

      if (useDemo) {
        const t = now * 0.0038;
        for (let i = 0; i < barCount; i++) {
          const u = i / Math.max(1, barCount - 1);
          const wave =
            0.38 +
            0.28 * Math.sin(u * 6.5 - t) +
            0.22 * Math.sin(u * 13 + t * 1.6) +
            0.12 * Math.cos(t * 2.1 + i * 0.7);
          rawBands[i] = Math.max(0.08, Math.min(0.96, wave));
        }
      } else {
        if (freqData.length !== analyser!.frequencyBinCount) {
          freqData = new Uint8Array(analyser!.frequencyBinCount);
        }
        analyser!.getByteFrequencyData(freqData);
        sampleLogBands(
          freqData,
          analyser!.context.sampleRate || 44100,
          analyser!.fftSize,
          barCount,
          rawBands
        );
      }

      const smoothed = smoothedRef.current!;
      for (let i = 0; i < barCount; i++) {
        const target = rawBands[i];
        const prev = smoothed[i];
        smoothed[i] = target > prev ? prev * 0.42 + target * 0.58 : prev * 0.74 + target * 0.26;
      }

      if (mode === 'halo') {
        const grad = getGrad(accent);
        ctx.fillStyle = grad;
        for (let i = 0; i < barCount; i++) {
          const ratio = Math.max(0.08, Math.min(1, smoothed[i]));
          const barH = Math.max(isMini ? 3 : 4, ratio * (height - (isMini ? 2 : 6)));
          const x = i * (barWidth + gap);
          const y = (height - barH) / 2;
          ctx.globalAlpha = 0.48 + ratio * 0.52;
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barH, barWidth / 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        scheduleNext();
        return;
      }

      if (mode === 'mirror') {
        const grad = getGrad(accent);
        ctx.fillStyle = grad;
        const half = Math.ceil(barCount / 2);
        const centerX = width / 2;
        const slot = barWidth + gap;
        for (let k = 0; k < half; k++) {
          const ratio = Math.max(0.08, Math.min(1, smoothed[Math.min(barCount - 1, k * 2)]));
          const barH = Math.max(isMini ? 3 : 4, ratio * (height - (isMini ? 2 : 6)));
          const y = (height - barH) / 2;
          const offset = k * slot;
          ctx.globalAlpha = 0.5 + ratio * 0.5;
          if (k === 0 && barCount % 2 === 1) {
            ctx.beginPath();
            ctx.roundRect(centerX - barWidth / 2, y, barWidth, barH, barWidth / 2);
            ctx.fill();
          } else {
            const dx = (barCount % 2 === 1 ? offset : offset + gap / 2);
            const lx = centerX - dx - barWidth;
            const rx = centerX + dx;
            if (lx >= -1) {
              ctx.beginPath();
              ctx.roundRect(lx, y, barWidth, barH, barWidth / 2);
              ctx.fill();
            }
            if (rx + barWidth <= width + 1) {
              ctx.beginPath();
              ctx.roundRect(rx, y, barWidth, barH, barWidth / 2);
              ctx.fill();
            }
          }
        }
        ctx.globalAlpha = 1;
        scheduleNext();
        return;
      }

      // Default: 'bars' (logarithmic spectrum with falling peak caps)
      const grad = getGrad(accent);
      ctx.fillStyle = grad;

      const peaks = peaksRef.current;
      for (let i = 0; i < barCount; i++) {
        const ratio = Math.max(0.06, Math.min(1, smoothed[i]));
        const barH = Math.max(isMini ? 2 : 3, ratio * (height - (isMini ? 2 : 4)));
        const x = i * (barWidth + gap);
        const y = height - barH;
        const r = Math.min(barWidth / 2, isMini ? 1.5 : 2.5);

        ctx.globalAlpha = isMini ? 0.52 + ratio * 0.48 : 0.58 + ratio * 0.42;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, [r, r, 0, 0]);
        ctx.fill();

        if (!isMini) {
          if (barH >= peaks[i]) peaks[i] = barH;
          else peaks[i] = Math.max(barH, peaks[i] - 0.8);
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x, Math.max(0, height - peaks[i] - 2), barWidth, 2);
          ctx.fillStyle = grad;
        }
      }
      ctx.globalAlpha = 1;

      scheduleNext();
    };

    const stopLoop = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const startLoop = () => {
      if (document.hidden) return;
      if (intervalId === null) {
        render(performance.now());
        intervalId = window.setInterval(() => {
          if (!document.hidden) render(performance.now());
        }, frameInterval);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    startLoop();
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopLoop();
    };
  }, [getAnalyser, isPlaying, enabled, variant, mode]);

  if (!enabled) return null;

  const dims =
    variant === 'mini'
      ? { w: 60, h: 22 }
      : variant === 'preview'
      ? { w: 280, h: 46 }
      : { w: 330, h: 58 };

  return (
    <canvas
      ref={canvasRef}
      className={`audio-viz audio-viz-${variant} ${onCycleMode ? 'clickable' : ''}`}
      width={dims.w}
      height={dims.h}
      title={onCycleMode ? `Режим: ${MODE_LABELS[mode]} (клик — сменить)` : undefined}
      onClick={onCycleMode}
    />
  );
}
