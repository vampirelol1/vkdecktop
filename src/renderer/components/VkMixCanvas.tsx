import { memo, useEffect, useRef } from 'react';
import mixLottieData from '../assets/vk-mix-lottie.json';

interface BezierVec {
  x: number | number[];
  y: number | number[];
}

interface LottieKeyframe {
  t: number;
  s?: number[];
  e?: number[];
  o?: BezierVec;
  i?: BezierVec;
  to?: number[];
  ti?: number[];
}

interface ParsedLayer {
  name: string;
  posKeys: LottieKeyframe[];
  scaleKeys: LottieKeyframe[];
  radius: number;
  rgb: [number, number, number];
  alphaStops: Array<[number, number]>;
}

const COMP_W = mixLottieData.w || 911;
const COMP_H = mixLottieData.h || 248;
const COMP_FR = mixLottieData.fr || 60;
const COMP_OP = mixLottieData.op || 120;
const SPRITE_SIZE = 256;

const DARK_THEMES = new Set(['dark', 'graphite', 'midnight', 'aurora']);

function parseLayers(): ParsedLayer[] {
  const out: ParsedLayer[] = [];
  for (const layer of mixLottieData.layers) {
    const group = layer.shapes?.find((s) => s.ty === 'gr');
    const ellipse = group?.it?.find((it) => it.ty === 'el');
    const grad = group?.it?.find((it) => it.ty === 'gf');
    if (!ellipse || !grad) continue;

    const eSize = (ellipse as { s?: { k?: number[] } }).s?.k ?? [250, 250];
    const radius = Math.max(1, (eSize[0] ?? 250) / 2);

    const gObj = (grad as { g?: { p?: number; k?: { k?: number[] } } }).g;
    const pCount = gObj?.p ?? 3;
    const arr = gObj?.k?.k ?? [];
    const colorLen = pCount * 4;

    const r = Math.round((arr[1] ?? 0.5) * 255);
    const g = Math.round((arr[2] ?? 0.5) * 255);
    const b = Math.round((arr[3] ?? 0.5) * 255);

    const alphaStops: Array<[number, number]> = [];
    for (let idx = colorLen; idx + 1 < arr.length; idx += 2) {
      alphaStops.push([arr[idx], arr[idx + 1]]);
    }

    out.push({
      name: layer.nm,
      posKeys: (layer.ks?.p?.k ?? []) as LottieKeyframe[],
      scaleKeys: (layer.ks?.s?.k ?? []) as LottieKeyframe[],
      radius,
      rgb: [r, g, b],
      alphaStops,
    });
  }
  return out;
}

const PARSED_LAYERS = parseLayers();

function bezierCoord(t: number, p1: number, p2: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t;
}

function bezierDeriv(t: number, p1: number, p2: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * p1 + 6 * mt * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

/**
 * Solves cubic-bezier(x1, y1, x2, y2) for a given normalized progress x in [0, 1].
 * Allows overshoot y values (some VK keyframes use y > 1.0).
 */
function evalCubicBezier(x: number, x1: number, y1: number, x2: number, y2: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let t = x;
  for (let i = 0; i < 6; i++) {
    const err = bezierCoord(t, x1, x2) - x;
    if (Math.abs(err) < 1e-5) break;
    const d = bezierDeriv(t, x1, x2);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  return bezierCoord(t, y1, y2);
}

function evalChannel(v: number | number[] | undefined, idx: number, fallback: number): number {
  if (typeof v === 'number') return v;
  if (Array.isArray(v) && typeof v[idx] === 'number') return v[idx];
  return fallback;
}

function evalPosition(keys: LottieKeyframe[], frame: number): [number, number] {
  if (keys.length === 0) return [COMP_W / 2, COMP_H / 2];
  const first = keys[0];
  if (frame <= first.t || keys.length === 1) {
    return [first.s?.[0] ?? 0, first.s?.[1] ?? 0];
  }
  const last = keys[keys.length - 1];
  if (frame >= last.t) {
    const pt = last.s ?? last.e ?? first.s ?? [0, 0];
    return [pt[0] ?? 0, pt[1] ?? 0];
  }

  for (let i = 0; i < keys.length - 1; i++) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (frame >= k0.t && frame <= k1.t) {
      const span = k1.t - k0.t;
      const rawT = span > 0 ? (frame - k0.t) / span : 0;
      const eased = evalCubicBezier(
        rawT,
        evalChannel(k0.o?.x, 0, 0.333),
        evalChannel(k0.o?.y, 0, 0),
        evalChannel(k0.i?.x, 0, 0.667),
        evalChannel(k0.i?.y, 0, 1)
      );
      const t = Math.max(0, Math.min(1, eased));
      const p0x = k0.s?.[0] ?? 0;
      const p0y = k0.s?.[1] ?? 0;
      const p3x = k0.e?.[0] ?? k1.s?.[0] ?? p0x;
      const p3y = k0.e?.[1] ?? k1.s?.[1] ?? p0y;
      if (k0.to && k0.ti) {
        const c1x = p0x + (k0.to[0] ?? 0);
        const c1y = p0y + (k0.to[1] ?? 0);
        const c2x = p3x + (k0.ti[0] ?? 0);
        const c2y = p3y + (k0.ti[1] ?? 0);
        const mt = 1 - t;
        const x = mt * mt * mt * p0x + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * p3x;
        const y = mt * mt * mt * p0y + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * p3y;
        return [x, y];
      }
      return [p0x + (p3x - p0x) * eased, p0y + (p3y - p0y) * eased];
    }
  }
  return [last.s?.[0] ?? 0, last.s?.[1] ?? 0];
}

function evalScale(keys: LottieKeyframe[], frame: number): [number, number] {
  if (keys.length === 0) return [1, 1];
  const first = keys[0];
  if (frame <= first.t || keys.length === 1) {
    return [(first.s?.[0] ?? 100) / 100, (first.s?.[1] ?? 100) / 100];
  }
  const last = keys[keys.length - 1];
  if (frame >= last.t) {
    const pt = last.s ?? last.e ?? first.s ?? [100, 100];
    return [(pt[0] ?? 100) / 100, (pt[1] ?? 100) / 100];
  }

  for (let i = 0; i < keys.length - 1; i++) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (frame >= k0.t && frame <= k1.t) {
      const span = k1.t - k0.t;
      const rawT = span > 0 ? (frame - k0.t) / span : 0;
      const ex = evalCubicBezier(
        rawT,
        evalChannel(k0.o?.x, 0, 0.333),
        evalChannel(k0.o?.y, 0, 0),
        evalChannel(k0.i?.x, 0, 0.667),
        evalChannel(k0.i?.y, 0, 1)
      );
      const ey = evalCubicBezier(
        rawT,
        evalChannel(k0.o?.x, 1, 0.333),
        evalChannel(k0.o?.y, 1, 0),
        evalChannel(k0.i?.x, 1, 0.667),
        evalChannel(k0.i?.y, 1, 1)
      );
      const sx0 = k0.s?.[0] ?? 100;
      const sy0 = k0.s?.[1] ?? 100;
      const sx1 = k0.e?.[0] ?? k1.s?.[0] ?? sx0;
      const sy1 = k0.e?.[1] ?? k1.s?.[1] ?? sy0;
      return [(sx0 + (sx1 - sx0) * ex) / 100, (sy0 + (sy1 - sy0) * ey) / 100];
    }
  }
  return [1, 1];
}

function bakeCloudSprite(layer: ParsedLayer, alphaScale: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = SPRITE_SIZE;
  c.height = SPRITE_SIZE;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const half = SPRITE_SIZE / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  const [r, g, b] = layer.rgb;
  for (const [pos, a] of layer.alphaStops) {
    const clampedPos = Math.max(0, Math.min(1, pos));
    const clampedA = Math.max(0, Math.min(1, a * alphaScale));
    grad.addColorStop(clampedPos, `rgba(${r}, ${g}, ${b}, ${clampedA})`);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  return c;
}

function isDarkThemeActive(): boolean {
  const t = document.documentElement.getAttribute('data-theme') || 'dark';
  return DARK_THEMES.has(t);
}

interface Props {
  isPlaying: boolean;
  getAnalyser?: () => AnalyserNode | null;
  reducedEffects?: boolean;
}

export const VkMixCanvas = memo(function VkMixCanvas({
  isPlaying,
  getAnalyser,
  reducedEffects = false,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef(0);
  const spritesRef = useRef<HTMLCanvasElement[]>([]);
  const isDarkRef = useRef(false);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const envRef = useRef({
    bassAvg: 0.14,
    midAvg: 0.12,
    bassSmooth: 0,
    midSmooth: 0,
    beatPulse: 0,
    prevBass: 0,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rebuildSprites = () => {
      const dark = isDarkThemeActive();
      isDarkRef.current = dark;
      const alphaScale = dark ? 1.38 : 1.0;
      spritesRef.current = PARSED_LAYERS.map((layer) => bakeCloudSprite(layer, alphaScale));
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      sizeRef.current = { w, h, dpr };
      const bw = Math.round(w * dpr);
      const bh = Math.round(h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
    };

    const drawFrame = (frame: number, bassPulse: number, midPulse: number, beatPulse: number) => {
      const { w, h, dpr } = sizeRef.current;
      if (w <= 0 || h <= 0) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Preserve vertical cloud proportions while gently spanning wide/narrow hero widths
      const scaleY = Math.max(0.85, h / COMP_H);
      const scaleX = Math.max(scaleY, (w / COMP_W) * 0.94);
      const offsetX = (w - COMP_W * scaleX) / 2;
      const offsetY = (h - COMP_H * scaleY) / 2;
      const sprites = spritesRef.current;

      const baseAlpha = Math.min(1, 0.94 + beatPulse * 0.08);
      ctx.globalAlpha = baseAlpha;

      for (let i = 0; i < PARSED_LAYERS.length; i++) {
        const layer = PARSED_LAYERS[i];
        const sprite = sprites[i];
        if (!sprite) continue;

        const [px, py] = evalPosition(layer.posKeys, frame);
        const [sx, sy] = evalScale(layer.scaleKeys, frame);

        // Light, smooth audio-reactive scale boost (pink/purple follow bass, green/blue follow mid-bass)
        const react =
          i === 0 || i === 3
            ? 1 + bassPulse * 0.085 + beatPulse * 0.095
            : 1 + midPulse * 0.075 + beatPulse * 0.085;

        const drawW = layer.radius * 2 * sx * scaleY * react;
        const drawH = layer.radius * 2 * sy * scaleY * react;
        const cx = offsetX + px * scaleX;
        const cy = offsetY + py * scaleY;

        ctx.drawImage(sprite, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
      }
      ctx.globalAlpha = 1;
    };

    rebuildSprites();
    resize();
    drawFrame(frameRef.current, 0, 0, 0);

    let rafId = 0;
    let lastTs = 0;
    let freqBuf: Uint8Array<ArrayBuffer> | null = null;
    let active = false;

    const tick = (ts: number) => {
      if (!active) return;
      const dt = lastTs > 0 ? Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000)) : 1 / 60;
      lastTs = ts;

      const env = envRef.current;
      let hasSignal = false;

      if (getAnalyser) {
        const analyser = getAnalyser();
        if (analyser) {
          const binCount = analyser.frequencyBinCount;
          if (!freqBuf || freqBuf.length !== binCount) {
            freqBuf = new Uint8Array(new ArrayBuffer(binCount));
          }
          analyser.getByteFrequencyData(freqBuf);

          let bassSum = 0;
          const bEnd = Math.min(6, binCount);
          for (let b = 1; b < bEnd; b++) bassSum += freqBuf[b];
          const bassRaw = bEnd > 1 ? bassSum / ((bEnd - 1) * 255) : 0;

          let midSum = 0;
          const mStart = Math.min(6, binCount);
          const mEnd = Math.min(16, binCount);
          for (let b = mStart; b < mEnd; b++) midSum += freqBuf[b];
          const midRaw = mEnd > mStart ? midSum / ((mEnd - mStart) * 255) : 0;

          if (bassRaw > 0.015 || midRaw > 0.015) {
            hasSignal = true;
            env.bassAvg = env.bassAvg * 0.96 + bassRaw * 0.04;
            env.midAvg = env.midAvg * 0.96 + midRaw * 0.04;

            const bassTarget = Math.min(1, bassRaw * 1.15);
            const midTarget = Math.min(1, midRaw * 1.2);
            env.bassSmooth += (bassTarget - env.bassSmooth) * 0.18;
            env.midSmooth += (midTarget - env.midSmooth) * 0.18;

            const onset = bassRaw - Math.max(env.prevBass, env.bassAvg * 1.12);
            if (onset > 0.055) {
              env.beatPulse = Math.max(env.beatPulse, Math.min(1, onset * 5.2));
            }
            env.prevBass = bassRaw;
          }
        }
      }

      if (!hasSignal) {
        env.bassSmooth *= 0.9;
        env.midSmooth *= 0.9;
        env.prevBass *= 0.85;
      }
      env.beatPulse *= Math.pow(0.06, dt);

      const speed = hasSignal
        ? Math.min(1.12, 0.72 + env.bassSmooth * 0.16 + env.beatPulse * 0.18)
        : 0.78;

      frameRef.current = (frameRef.current + dt * COMP_FR * speed) % COMP_OP;
      drawFrame(frameRef.current, env.bassSmooth, env.midSmooth, env.beatPulse);
      rafId = requestAnimationFrame(tick);
    };

    const syncLoop = () => {
      const shouldRun = isPlaying && !reducedEffects && !document.hidden;
      if (shouldRun && !active) {
        active = true;
        lastTs = 0;
        rafId = requestAnimationFrame(tick);
      } else if (!shouldRun && active) {
        active = false;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        drawFrame(frameRef.current, 0, 0, 0);
      }
    };

    syncLoop();

    const ro = new ResizeObserver(() => {
      resize();
      if (!active) drawFrame(frameRef.current, 0, 0, 0);
    });
    ro.observe(canvas);

    const mo = new MutationObserver(() => {
      if (isDarkThemeActive() !== isDarkRef.current) {
        rebuildSprites();
        if (!active) drawFrame(frameRef.current, 0, 0, 0);
      }
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    document.addEventListener('visibilitychange', syncLoop);

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      mo.disconnect();
      document.removeEventListener('visibilitychange', syncLoop);
    };
  }, [isPlaying, getAnalyser, reducedEffects]);

  return <canvas ref={canvasRef} className="vk-mix-canvas" aria-hidden="true" />;
});
