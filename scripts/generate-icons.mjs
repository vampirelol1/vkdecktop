import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(__dirname, '..', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });

// CRC32 lookup table for PNG chunks
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, combined, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min = 0, max = 1) {
  return Math.max(min, Math.min(max, v));
}

function blendPixel(rgba, w, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w) return;
  const idx = (y * w + x) * 4;
  if (idx < 0 || idx + 3 >= rgba.length) return;
  const srcA = clamp(a);
  if (srcA <= 0) return;
  const dstA = rgba[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (denom === 0) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function createAppIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.0 / size;
  const samples = 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size;
          const v = (y + (sy + 0.5) / samples) / size;
          const d = sdRoundedBox(u, v, 0.5, 0.5, 0.44, 0.44, 0.22);
          if (d <= aa) {
            const alpha = clamp(1 - (d / aa));
            // Gradient from VK blue (#4e90e6) to deep indigo (#1b3b75)
            const t = clamp((u * 0.45 + v * 0.55));
            let r = Math.round(78 * (1 - t) + 25 * t);
            let g = Math.round(144 * (1 - t) + 52 * t);
            let b = Math.round(230 * (1 - t) + 128 * t);

            // Subtle inner dark disk
            const distCenter = Math.hypot(u - 0.5, v - 0.5);
            if (distCenter < 0.31) {
              const ringAlpha = distCenter > 0.285 ? 0.28 : 0.22;
              r = Math.round(r * (1 - ringAlpha) + 10 * ringAlpha);
              g = Math.round(g * (1 - ringAlpha) + 18 * ringAlpha);
              b = Math.round(b * (1 - ringAlpha) + 34 * ringAlpha);
            }

            // Crisp white music note + wave bars motif
            const bar1 = sdRoundedBox(u, v, 0.34, 0.54, 0.036, 0.14, 0.036) < 0;
            const bar2 = sdRoundedBox(u, v, 0.46, 0.48, 0.036, 0.21, 0.036) < 0;
            const bar3 = sdRoundedBox(u, v, 0.58, 0.52, 0.036, 0.17, 0.036) < 0;
            const bar4 = sdRoundedBox(u, v, 0.70, 0.55, 0.036, 0.11, 0.036) < 0;

            if (bar1 || bar2 || bar3 || bar4) {
              r = 255;
              g = 255;
              b = 255;
            }

            // Subtle top highlight
            const highlight = Math.max(0, 1 - v * 2.8) * 0.16;
            r = Math.min(255, Math.round(r + 255 * highlight));
            g = Math.min(255, Math.round(g + 255 * highlight));
            b = Math.min(255, Math.round(b + 255 * highlight));

            rSum += r * alpha;
            gSum += g * alpha;
            bSum += b * alpha;
            aSum += alpha;
          }
        }
      }

      const n = samples * samples;
      const a = aSum / n;
      if (a > 0) {
        const idx = (y * size + x) * 4;
        rgba[idx] = Math.round(rSum / aSum);
        rgba[idx + 1] = Math.round(gSum / aSum);
        rgba[idx + 2] = Math.round(bSum / aSum);
        rgba[idx + 3] = Math.round(a * 255);
      }
    }
  }

  return encodePng(size, size, rgba);
}

function createControlIcon(size, drawFn) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size;
          const v = (y + (sy + 0.5) / samples) / size;
          if (drawFn(u, v)) hit++;
        }
      }
      if (hit > 0) {
        blendPixel(rgba, size, x, y, 240, 244, 250, hit / (samples * samples));
      }
    }
  }
  return encodePng(size, size, rgba);
}

function encodeIco(pngBuffers) {
  // Standard ICO container wrapping PNG payloads (supported natively on Windows Vista+)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = icon
  header.writeUInt16LE(pngBuffers.length, 4);

  const dirEntries = [];
  let offset = 6 + pngBuffers.length * 16;
  for (const item of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry[0] = item.size >= 256 ? 0 : item.size;
    entry[1] = item.size >= 256 ? 0 : item.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(item.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += item.data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngBuffers.map((p) => p.data)]);
}

const icon256 = createAppIcon(256);
const icon64 = createAppIcon(64);
const icon32 = createAppIcon(32);

fs.writeFileSync(path.join(assetsDir, 'icon.png'), icon256);
fs.writeFileSync(path.join(assetsDir, 'tray.png'), icon32);
fs.writeFileSync(
  path.join(assetsDir, 'icon.ico'),
  encodeIco([
    { size: 256, data: icon256 },
    { size: 64, data: icon64 },
    { size: 32, data: icon32 },
  ])
);

fs.writeFileSync(
  path.join(assetsDir, 'play.png'),
  createControlIcon(32, (u, v) => pointInTriangle(u, v, 0.30, 0.20, 0.30, 0.80, 0.78, 0.50))
);

fs.writeFileSync(
  path.join(assetsDir, 'pause.png'),
  createControlIcon(
    32,
    (u, v) =>
      sdRoundedBox(u, v, 0.36, 0.50, 0.08, 0.28, 0.025) < 0 ||
      sdRoundedBox(u, v, 0.64, 0.50, 0.08, 0.28, 0.025) < 0
  )
);

fs.writeFileSync(
  path.join(assetsDir, 'next.png'),
  createControlIcon(
    32,
    (u, v) =>
      pointInTriangle(u, v, 0.22, 0.22, 0.22, 0.78, 0.62, 0.50) ||
      sdRoundedBox(u, v, 0.70, 0.50, 0.055, 0.27, 0.02) < 0
  )
);

fs.writeFileSync(
  path.join(assetsDir, 'prev.png'),
  createControlIcon(
    32,
    (u, v) =>
      pointInTriangle(u, v, 0.78, 0.22, 0.78, 0.78, 0.38, 0.50) ||
      sdRoundedBox(u, v, 0.30, 0.50, 0.055, 0.27, 0.02) < 0
  )
);

console.log('Generated icons in', assetsDir);
