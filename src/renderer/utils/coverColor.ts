const colorCache = new Map<string, string | null>();
const paletteCache = new Map<string, [string, string, string, string] | null>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  const hex = (v: number) => v.toString(16).padStart(2, '0');
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

export async function extractCoverAccent(imageUrl: string): Promise<string | null> {
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return null;
  if (colorCache.has(imageUrl)) return colorCache.get(imageUrl) ?? null;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';

    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      if (val !== null) {
        if (colorCache.size >= 200) {
          const oldest = colorCache.keys().next().value;
          if (oldest !== undefined) colorCache.delete(oldest);
        }
        colorCache.set(imageUrl, val);
      }
      resolve(val);
    };

    const timer = window.setTimeout(() => {
      img.src = '';
      finish(null);
    }, 3000);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let bestScore = -1;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let weightSum = 0;

        // Score vibrant mid-tone pixels heavily
        const buckets = new Map<number, { r: number; g: number; b: number; w: number }>();
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;

          const [h, s, l] = rgbToHsl(r, g, b);
          sumR += r;
          sumG += g;
          sumB += b;
          weightSum += 1;

          if (l < 12 || l > 88 || s < 16) continue;
          const lumWeight = 1 - Math.abs(l - 50) / 50;
          const w = (s / 100) * 1.4 + lumWeight * 0.6;
          const bucket = Math.floor(h / 18); // 20 hue buckets
          const cur = buckets.get(bucket) ?? { r: 0, g: 0, b: 0, w: 0 };
          cur.r += r * w;
          cur.g += g * w;
          cur.b += b * w;
          cur.w += w;
          buckets.set(bucket, cur);
        }

        let pickR = 0;
        let pickG = 0;
        let pickB = 0;
        for (const bkt of buckets.values()) {
          if (bkt.w > bestScore) {
            bestScore = bkt.w;
            pickR = bkt.r / bkt.w;
            pickG = bkt.g / bkt.w;
            pickB = bkt.b / bkt.w;
          }
        }

        if (bestScore <= 0) {
          if (weightSum === 0) {
            finish(null);
            return;
          }
          pickR = sumR / weightSum;
          pickG = sumG / weightSum;
          pickB = sumB / weightSum;
        }

        const [h, s] = rgbToHsl(pickR, pickG, pickB);
        const clampedS = Math.max(55, Math.min(82, s < 20 ? 55 : s * 1.08));
        const clampedL = 59; // Balanced readability for both dark & light themes
        finish(hslToHex(h, clampedS, clampedL));
      } catch {
        finish(null);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };

    img.src = window.vkDesktop?.proxyImageUrl ? window.vkDesktop.proxyImageUrl(imageUrl) : imageUrl;
  });
}

export async function extractCoverPalette(
  imageUrl: string
): Promise<[string, string, string, string] | null> {
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return null;
  if (paletteCache.has(imageUrl)) return paletteCache.get(imageUrl) ?? null;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';

    let settled = false;
    const finish = (val: [string, string, string, string] | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      if (val !== null) {
        if (paletteCache.size >= 150) {
          const oldest = paletteCache.keys().next().value;
          if (oldest !== undefined) paletteCache.delete(oldest);
        }
        paletteCache.set(imageUrl, val);
      }
      resolve(val);
    };

    const timer = window.setTimeout(() => {
      img.src = '';
      finish(null);
    }, 3000);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        const buckets = new Map<number, { r: number; g: number; b: number; w: number }>();
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          if (data[i + 3] < 180) continue;
          sumR += r;
          sumG += g;
          sumB += b;
          count += 1;

          const [h, s, l] = rgbToHsl(r, g, b);
          if (l < 8 || l > 92) continue;
          const satW = Math.max(0.15, s / 100);
          const lumW = 1 - Math.abs(l - 48) / 52;
          const w = satW * 1.6 + lumW * 0.5;
          const bucket = Math.floor(h / 18);
          const cur = buckets.get(bucket) ?? { r: 0, g: 0, b: 0, w: 0 };
          cur.r += r * w;
          cur.g += g * w;
          cur.b += b * w;
          cur.w += w;
          buckets.set(bucket, cur);
        }

        const sorted = [...buckets.values()].sort((a, b) => b.w - a.w);
        const picked: Array<[number, number, number]> = [];
        for (const bkt of sorted) {
          const [h, s] = rgbToHsl(bkt.r / bkt.w, bkt.g / bkt.w, bkt.b / bkt.w);
          const farEnough = picked.every(([ph]) => {
            const diff = Math.abs(ph - h);
            return Math.min(diff, 360 - diff) >= 32;
          });
          if (farEnough) {
            picked.push([h, Math.max(46, Math.min(82, s * 1.08)), 44]);
            if (picked.length === 4) break;
          }
        }

        if (picked.length === 0) {
          if (count === 0) {
            finish(null);
            return;
          }
          const [h, s] = rgbToHsl(sumR / count, sumG / count, sumB / count);
          picked.push([h, Math.max(38, Math.min(72, s)), 42]);
        }

        const [baseH, baseS] = picked[0];
        const offsets = [0, 38, -42, 145];
        while (picked.length < 4) {
          const idx = picked.length;
          picked.push([
            (baseH + offsets[idx] + 360) % 360,
            Math.max(40, Math.min(78, baseS - (idx === 3 ? 6 : 0))),
            idx === 2 ? 32 : 40,
          ]);
        }

        finish([
          hslToHex(picked[0][0], picked[0][1], picked[0][2]),
          hslToHex(picked[1][0], picked[1][1], picked[1][2]),
          hslToHex(picked[2][0], picked[2][1], picked[2][2]),
          hslToHex(picked[3][0], picked[3][1], picked[3][2]),
        ]);
      } catch {
        finish(null);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };

    img.src = window.vkDesktop?.proxyImageUrl ? window.vkDesktop.proxyImageUrl(imageUrl) : imageUrl;
  });
}
