import type { SyncedLyricLine, VkLyricsResult } from '../../shared/types';

const OFFSET_MAP_KEY = 'vkx_lyric_offsets';
const CUSTOM_LYRICS_KEY = 'vkx_custom_lyrics';

export function findActiveLyricIndex(
  timestamps: SyncedLyricLine[],
  currentMs: number,
  offsetMs = 0
): number {
  if (!timestamps || timestamps.length === 0) return -1;
  const t = currentMs + offsetMs;
  if (t < timestamps[0].begin - 120) return -1;

  let lo = 0;
  let hi = timestamps.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (timestamps[mid].begin <= t + 140) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function isInstrumentalGap(
  timestamps: SyncedLyricLine[],
  activeIdx: number,
  currentMs: number,
  offsetMs = 0
): boolean {
  if (!timestamps || timestamps.length === 0) return false;
  const t = currentMs + offsetMs;
  if (activeIdx < 0) return timestamps[0].begin > 3500 && t > 300;
  const cur = timestamps[activeIdx];
  const next = timestamps[activeIdx + 1];
  if (!next) return false;
  const gap = next.begin - cur.begin;
  return gap > 6500 && t > cur.begin + 3800 && t < next.begin - 900;
}

export function getSavedLyricOffset(trackKey: string): number {
  try {
    const raw = localStorage.getItem(OFFSET_MAP_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    const val = Number(map[trackKey]);
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export function saveLyricOffset(trackKey: string, offsetMs: number): void {
  try {
    const raw = localStorage.getItem(OFFSET_MAP_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    if (offsetMs === 0) delete map[trackKey];
    else map[trackKey] = Math.round(offsetMs);
    localStorage.setItem(OFFSET_MAP_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function getCustomLyrics(trackKey: string): string | null {
  try {
    const raw = localStorage.getItem(CUSTOM_LYRICS_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string>;
    return typeof map[trackKey] === 'string' && map[trackKey].trim() ? map[trackKey] : null;
  } catch {
    return null;
  }
}

export function saveCustomLyrics(trackKey: string, text: string): void {
  try {
    const raw = localStorage.getItem(CUSTOM_LYRICS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    if (!text.trim()) delete map[trackKey];
    else map[trackKey] = text;
    localStorage.setItem(CUSTOM_LYRICS_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function deleteCustomLyrics(trackKey: string): void {
  saveCustomLyrics(trackKey, '');
}

export function parseCustomLrcText(raw: string): VkLyricsResult {
  const rows = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
  let offsetMs = 0;
  for (const r of rows) {
    const om = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(r.trim());
    if (om) {
      offsetMs = Number(om[1]) || 0;
      break;
    }
  }

  const timeCap = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const timed: Array<{ begin: number; line: string }> = [];
  const plainLines: string[] = [];

  for (const row of rows) {
    const trimmed = row.trim();
    if (!trimmed || /^\[(?:ar|ti|al|by|offset|re|ve|length):/i.test(trimmed)) continue;
    const marks = [...trimmed.matchAll(timeCap)];
    const clean = trimmed.replace(timeCap, '').replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
    if (clean) plainLines.push(clean);
    if (marks.length === 0) continue;
    for (const m of marks) {
      const frac = m[3] || '';
      const fracMs = frac.length === 1 ? Number(frac) * 100 : frac.length === 2 ? Number(frac) * 10 : frac ? Number(frac.slice(0, 3)) : 0;
      const ms = Number(m[1]) * 60_000 + Number(m[2]) * 1000 + fracMs + offsetMs;
      timed.push({ begin: Math.max(0, Math.round(ms)), line: clean });
    }
  }

  timed.sort((a, b) => a.begin - b.begin);
  const timestamps: SyncedLyricLine[] = [];
  for (let i = 0; i < timed.length; i++) {
    if (!timed[i].line) continue;
    let end = timed[i].begin + 4000;
    for (let j = i + 1; j < timed.length; j++) {
      if (timed[j].begin > timed[i].begin) {
        end = timed[j].begin;
        break;
      }
    }
    timestamps.push({ begin: timed[i].begin, end, line: timed[i].line });
  }

  return {
    lines: plainLines.length > 0 ? plainLines : null,
    timestamps: timestamps.length >= 2 ? timestamps : [],
    source: timestamps.length >= 2 ? 'Свой LRC' : 'Свой текст',
  };
}
