const colorCache = new Map<string, string | null>();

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
