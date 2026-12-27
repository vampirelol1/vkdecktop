import { useEffect, useRef } from 'react';
import type { VisualizerMode } from '../../shared/types';

interface Props {
  getAnalyser: () => AnalyserNode | null;
  isPlaying: boolean;
  enabled: boolean;
  variant?: 'focus' | 'mini';
  mode?: VisualizerMode;
  onCycleMode?: () => void;
}

const MODE_LABELS: Record<VisualizerMode, string> = {
  bars: 'Спектр',
  wave: 'Волна',
  halo: 'Ореол',
};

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

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !enabled) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const barCount = variant === 'mini' ? 14 : 42;
    const gap = variant === 'mini' ? 2 : 3;
    const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

    if (peaksRef.current.length !== barCount) {
      peaksRef.current = new Array(barCount).fill(0);
    }

    let rafId = 0;

    const drawStatic = () => {
      ctx.clearRect(0, 0, width, height);
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3f8ae0';
      ctx.fillStyle = accent;
      ctx.strokeStyle = accent;
      ctx.globalAlpha = variant === 'mini' ? 0.35 : 0.25;
      if (mode === 'wave' && variant === 'focus') {
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        ctx.stroke();
      } else {
        const baseH = variant === 'mini' ? 2 : 3;
        const yBase = mode === 'halo' ? height / 2 - baseH / 2 : height - baseH;
        for (let i = 0; i < barCount; i++) {
          ctx.fillRect(i * (barWidth + gap), yBase, barWidth, baseH);
        }
      }
      ctx.globalAlpha = 1;
    };

    if (!isPlaying) {
      drawStatic();
      return;
    }

    const render = () => {
      const analyser = getAnalyser();
      ctx.clearRect(0, 0, width, height);

      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3f8ae0';

      if (!analyser) {
        drawStatic();
        rafId = requestAnimationFrame(render);
        return;
      }

      if (mode === 'wave' && variant === 'focus') {
        const timeData = new Uint8Array(analyser.frequencyBinCount * 2);
        analyser.getByteTimeDomainData(timeData);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.4;
        ctx.shadowColor = accent;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        const slice = width / (timeData.length - 1);
        for (let i = 0; i < timeData.length; i++) {
          const v = timeData[i] / 128 - 1;
          const x = i * slice;
          const y = height / 2 + v * (height * 0.44);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
        rafId = requestAnimationFrame(render);
        return;
      }

      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      const usableBins = Math.max(barCount, Math.floor(data.length * 0.78));
      const step = usableBins / barCount;

      if (mode === 'halo' && variant === 'focus') {
        const grad = ctx.createLinearGradient(0, 0, 0, height);
        grad.addColorStop(0, accent);
        grad.addColorStop(0.5, '#ffffff');
        grad.addColorStop(1, accent);
        ctx.fillStyle = grad;
        for (let i = 0; i < barCount; i++) {
          const start = Math.floor(i * step);
          const end = Math.max(start + 1, Math.floor((i + 1) * step));
          let sum = 0;
          for (let b = start; b < end && b < data.length; b++) sum += data[b];
          const avg = sum / Math.max(1, end - start);
          const ratio = Math.max(0.08, Math.min(1, avg / 255));
          const barH = Math.max(4, ratio * (height - 6));
          const x = i * (barWidth + gap);
          const y = (height - barH) / 2;
          ctx.globalAlpha = 0.45 + ratio * 0.55;
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barH, barWidth / 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        rafId = requestAnimationFrame(render);
        return;
      }

      // Default: 'bars' with falling peak caps
      const grad = ctx.createLinearGradient(0, height, 0, 0);
      grad.addColorStop(0, accent);
      grad.addColorStop(1, variant === 'focus' ? '#ffffff' : accent);
      ctx.fillStyle = grad;

      const peaks = peaksRef.current;
      for (let i = 0; i < barCount; i++) {
        const start = Math.floor(i * step);
        const end = Math.max(start + 1, Math.floor((i + 1) * step));
        let sum = 0;
        for (let b = start; b < end && b < data.length; b++) sum += data[b];
        const avg = sum / Math.max(1, end - start);
        const ratio = Math.max(0.06, Math.min(1, avg / 255));
        const barH = Math.max(variant === 'mini' ? 2 : 3, ratio * (height - 4));
        const x = i * (barWidth + gap);
        const y = height - barH;
        const r = Math.min(barWidth / 2, variant === 'mini' ? 1.5 : 2.5);

        ctx.globalAlpha = variant === 'focus' ? 0.55 + ratio * 0.45 : 0.45 + ratio * 0.55;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, [r, r, 0, 0]);
        ctx.fill();

        if (variant === 'focus') {
          if (barH >= peaks[i]) peaks[i] = barH;
          else peaks[i] = Math.max(barH, peaks[i] - 0.85);
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x, Math.max(0, height - peaks[i] - 2), barWidth, 2);
          ctx.fillStyle = grad;
        }
      }
      ctx.globalAlpha = 1;

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [getAnalyser, isPlaying, enabled, variant, mode]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      className={`audio-viz audio-viz-${variant} ${onCycleMode ? 'clickable' : ''}`}
      width={variant === 'mini' ? 56 : 330}
      height={variant === 'mini' ? 22 : 58}
      title={onCycleMode ? `Режим: ${MODE_LABELS[mode]} (клик — сменить)` : undefined}
      onClick={onCycleMode}
    />
  );
}
