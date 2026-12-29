import type { VkTrack } from '../../shared/types';

export interface LibraryIndex {
  keys: Set<string>;
  byKey: Map<string, VkTrack>;
  bySig: Map<string, VkTrack[]>;
}

const FEAT_STRIP_RE = /\s*(?:\(|\[)?\s*(?:feat\.?|ft\.?|featuring)\s+[^)\]]*(?:\)|\])?/gi;
const BRACKET_NOISE_RE = /\s*(?:\([^)]*(?:explicit|clean|prod|bonus|remaster|version|radio edit|edit)[^)]*\)|\[[^\]]*(?:explicit|clean|prod|bonus|remaster|version|radio edit|edit)[^\]]*\])/gi;

export function normalizeTrackText(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(BRACKET_NOISE_RE, ' ')
    .replace(FEAT_STRIP_RE, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function primaryArtistName(artist: string): string {
  const first = (artist || '').split(/\s*(?:,|&|feat\.?|ft\.?|×|\sx\s)\s*/i)[0];
  return first ? first.trim() : (artist || '').trim();
}

export function trackSignature(artist: string, title: string): string {
  const a = normalizeTrackText(primaryArtistName(artist));
  const t = normalizeTrackText(title);
  if (!a || !t) return '';
  return `${a}::${t}`;
}

export function buildLibraryIndex(tracks: VkTrack[]): LibraryIndex {
  const keys = new Set<string>();
  const byKey = new Map<string, VkTrack>();
  const bySig = new Map<string, VkTrack[]>();

  for (const tr of tracks) {
    if (!tr.key) continue;
    keys.add(tr.key);
    byKey.set(tr.key, tr);
    const sig = trackSignature(tr.artist, tr.title);
    if (sig) {
      const bucket = bySig.get(sig);
      if (bucket) bucket.push(tr);
      else bySig.set(sig, [tr]);
    }
  }

  return { keys, byKey, bySig };
}

export function findLibraryMatch(track: VkTrack | null | undefined, index: LibraryIndex): VkTrack | null {
  if (!track) return null;
  const direct = index.byKey.get(track.key);
  if (direct) return direct;

  const sig = trackSignature(track.artist, track.title);
  if (!sig) return null;
  const candidates = index.bySig.get(sig);
  if (!candidates || candidates.length === 0) return null;

  const normTitle = normalizeTrackText(track.title);
  for (const c of candidates) {
    if (track.duration > 0 && c.duration > 0) {
      if (Math.abs(track.duration - c.duration) <= 10) return c;
    } else if (normalizeTrackText(c.title) === normTitle) {
      return c;
    }
  }
  return null;
}

export function isTrackInLibrary(track: VkTrack | null | undefined, index: LibraryIndex): boolean {
  return findLibraryMatch(track, index) !== null;
}
