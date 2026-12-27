import type { FckCensorSettings, ManualOverride, VkTrack } from '../shared/types';

interface RemoteEntryPatch {
  key: string;
  title?: string;
  artist?: string;
  url?: string;
  cover?: string;
  covers?: string[];
  ly?: string;
}

interface NameEntry {
  t: string; // normalized title
  a: string[]; // normalized artist tokens
  d: number; // duration sec
  u: string; // replacement audio url
  T?: string; // display title
  A?: string[]; // display artists
  cv?: string; // cover url
  al?: string; // album
  ly?: string; // lyrics url
}

const BRACKET_CREDIT = /\((?:feat|ft|featuring|prod|with)\b[^)]*\)|\[(?:feat|ft|featuring|prod|with)\b[^\]]*\]/gi;
const TAIL_CREDIT = /\s+(?:feat|ft|featuring)\.?\s+.+$/i;
const NON_WORD = /[^\p{L}\p{N}]+/gu;

export function normTitle(value: string | undefined | null): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(BRACKET_CREDIT, ' ')
    .replace(TAIL_CREDIT, '')
    .replace(NON_WORD, ' ')
    .trim();
}

export function normArtist(value: string | undefined | null): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(NON_WORD, ' ')
    .trim();
}

export function splitArtists(value: string | undefined | null): string[] {
  if (typeof value !== 'string') return [];
  const rawParts = value.split(/\s*(?:,|&|feat\.?|ft\.?|featuring|×|\sx\s)\s*/i);
  const out = new Set<string>();
  const whole = normArtist(value);
  if (whole) out.add(whole);
  for (const part of rawParts) {
    const n = normArtist(part);
    if (n) out.add(n);
  }
  return Array.from(out);
}

export function buildMaskRegex(title: string): RegExp | null {
  if (typeof title !== 'string' || !title.includes('*')) return null;
  const clean = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(BRACKET_CREDIT, ' ')
    .replace(TAIL_CREDIT, '');
  const parts = clean.split(/\*+/);
  if (parts.join('').replace(NON_WORD, '').length < 2) return null;
  const source = parts
    .map((p) => p.replace(NON_WORD, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\p{L}\\p{N}]+')
    .replace(/ +/g, ' ')
    .trim();
  try {
    return new RegExp(`^${source}$`, 'u');
  } catch {
    return null;
  }
}

export class FckCensorMatcher {
  private byKey = new Map<string, RemoteEntryPatch>();
  private byTitle = new Map<string, NameEntry[]>();
  private byArtist = new Map<string, NameEntry[]>();
  private byManual = new Map<string, ManualOverride>();

  rebuildIndex(storage: Record<string, unknown>): void {
    this.byKey.clear();
    this.byTitle.clear();
    this.byArtist.clear();
    this.byManual.clear();

    // 1. Manual user overrides
    const manual = storage.vkx_manual_overrides;
    if (Array.isArray(manual)) {
      for (const item of manual) {
        if (item && typeof item === 'object' && typeof (item as ManualOverride).key === 'string') {
          this.byManual.set((item as ManualOverride).key, item as ManualOverride);
        }
      }
    }

    // 2. Direct key-based entries from FckCensor list
    const remoteEntries = storage.remote_entries;
    if (Array.isArray(remoteEntries)) {
      for (const entry of remoteEntries) {
        if (!entry) continue;
        if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[1] && typeof entry[1] === 'object') {
          const patch = entry[1] as Record<string, unknown>;
          this.byKey.set(entry[0], {
            key: entry[0],
            title: typeof patch.title === 'string' ? patch.title : undefined,
            artist: typeof patch.artist === 'string' ? patch.artist : undefined,
            url: typeof patch.url === 'string' ? patch.url : undefined,
            cover: typeof patch.cover === 'string' ? patch.cover : undefined,
            covers: Array.isArray(patch.covers) ? (patch.covers as string[]) : undefined,
            ly: typeof patch.ly === 'string' ? patch.ly : undefined,
          });
        } else if (typeof entry === 'object' && typeof (entry as { key?: unknown }).key === 'string') {
          const e = entry as RemoteEntryPatch;
          this.byKey.set(e.key, e);
        }
      }
    }

    // 3. Name-based entries built by FckCensor background.js
    const remoteNames = storage.remote_names;
    if (Array.isArray(remoteNames)) {
      for (const raw of remoteNames) {
        if (!raw || typeof raw !== 'object') continue;
        const n = raw as Partial<NameEntry>;
        if (typeof n.t !== 'string' || !n.t || !Array.isArray(n.a) || n.a.length === 0) continue;
        const item: NameEntry = {
          t: n.t,
          a: n.a.map((x) => normArtist(String(x))).filter(Boolean),
          d: Number(n.d) || 0,
          u: typeof n.u === 'string' ? n.u : '',
          T: typeof n.T === 'string' ? n.T : undefined,
          A: Array.isArray(n.A) ? n.A.map(String) : undefined,
          cv: typeof n.cv === 'string' ? n.cv : undefined,
          al: typeof n.al === 'string' ? n.al : undefined,
          ly: typeof n.ly === 'string' ? n.ly : undefined,
        };
        if (item.a.length === 0) continue;

        let tBucket = this.byTitle.get(item.t);
        if (!tBucket) {
          tBucket = [];
          this.byTitle.set(item.t, tBucket);
        }
        tBucket.push(item);

        for (const artist of item.a) {
          let aBucket = this.byArtist.get(artist);
          if (!aBucket) {
            aBucket = [];
            this.byArtist.set(artist, aBucket);
          }
          aBucket.push(item);
        }
      }
    }
  }

  private findBestNameMatch(track: VkTrack): NameEntry | null {
    const trackArtists = splitArtists(track.artist);
    if (trackArtists.length === 0) return null;
    const artistSet = new Set(trackArtists);

    const hasArtistOverlap = (entry: NameEntry): boolean =>
      entry.a.some((ea) => artistSet.has(ea));

    const pickByDuration = (candidates: NameEntry[]): NameEntry | null => {
      if (candidates.length === 0) return null;
      if (track.duration <= 0) return candidates[0];
      let best: NameEntry | null = null;
      let bestDiff = Infinity;
      for (const c of candidates) {
        if (c.d <= 0) {
          if (!best) best = c;
          continue;
        }
        const diff = Math.abs(c.d - track.duration);
        if (diff <= 15 && diff < bestDiff) {
          bestDiff = diff;
          best = c;
        }
      }
      return best ?? (candidates[0].d <= 0 ? candidates[0] : null);
    };

    // Exact normalized title match
    const tNorm = normTitle(track.title);
    if (tNorm) {
      const bucket = this.byTitle.get(tNorm);
      if (bucket) {
        const filtered = bucket.filter(hasArtistOverlap);
        const hit = pickByDuration(filtered);
        if (hit) return hit;
      }
    }

    // Masked title restoration (e.g. "П***ц")
    if (track.title.includes('*')) {
      const rx = buildMaskRegex(track.title);
      if (rx) {
        const matches: NameEntry[] = [];
        const seen = new Set<NameEntry>();
        for (const a of trackArtists) {
          const bucket = this.byArtist.get(a);
          if (!bucket) continue;
          for (const entry of bucket) {
            if (seen.has(entry)) continue;
            if (rx.test(entry.t)) {
              seen.add(entry);
              matches.push(entry);
            }
          }
        }
        const hit = pickByDuration(matches);
        if (hit) return hit;
      }
    }

    return null;
  }

  applyToTrack(
    track: VkTrack,
    settings: FckCensorSettings,
    resolveMediaUrl: (u: string) => string
  ): VkTrack {
    // 1. Manual user overrides always take highest priority
    const manual = this.byManual.get(track.key);
    if (manual) {
      return {
        ...track,
        title: manual.title || track.title,
        artist: manual.artist || track.artist,
        coverUrl: manual.coverUrl || track.coverUrl,
        url: manual.audioUrl ? resolveMediaUrl(manual.audioUrl) : track.url,
        isReplaced: true,
        isRestricted: false,
      };
    }

    if (!settings.enabled) return track;

    // 2. Exact VK key replacement
    const exact = this.byKey.get(track.key);
    if (exact) {
      const cover = exact.cover || exact.covers?.[0] || track.coverUrl;
      return {
        ...track,
        title: !settings.lite && exact.title ? exact.title : track.title,
        artist: !settings.lite && exact.artist ? exact.artist : track.artist,
        coverUrl: !settings.lite ? cover : track.coverUrl,
        url: exact.url || track.url,
        lyricsUrl: exact.ly || track.lyricsUrl,
        isReplaced: Boolean(exact.url || (!settings.lite && (exact.title || exact.artist || exact.cover))),
        isRestricted: exact.url ? false : track.isRestricted,
      };
    }

    // 3. Name + artist (+ masked ***) match from FckCensor database
    if (settings.nameMatch) {
      const hit = this.findBestNameMatch(track);
      if (hit) {
        const hasAudio = Boolean(hit.u);
        return {
          ...track,
          title: !settings.lite && hit.T ? hit.T : track.title,
          coverUrl: !settings.lite && hit.cv ? hit.cv : track.coverUrl,
          url: hasAudio ? hit.u : track.url,
          lyricsUrl: hit.ly || track.lyricsUrl,
          isReplaced: Boolean(hasAudio || (!settings.lite && hit.T && hit.T !== track.title)),
          isRestricted: hasAudio ? false : track.isRestricted,
        };
      }
    }

    return track;
  }
}

export function runMatcherSelfTest(): boolean {
  const matcher = new FckCensorMatcher();
  matcher.rebuildIndex({
    remote_names: [
      {
        t: 'привет мир',
        a: ['тест артист'],
        d: 180,
        u: 'https://example.com/uncensored.mp3',
        T: 'Привет мир',
        cv: 'https://example.com/cover.jpg',
        ly: 'https://example.com/lyrics.lrc',
      },
      {
        t: 'плохое слово',
        a: ['артист два'],
        d: 200,
        u: 'https://example.com/restored.mp3',
        T: 'Плохое слово',
      },
    ],
    vkx_manual_overrides: [
      {
        key: '10_20',
        title: 'Ручная замена',
        audioUrl: 'C:\\music\\local.mp3',
      },
    ],
  });

  const cfg: FckCensorSettings = {
    enabled: true,
    markReplaced: true,
    nameMatch: true,
    insertTracks: true,
    lite: false,
    yandexToken: '',
    listUrl: '',
    refreshHours: 6,
  };

  // Test 1: Normal title+artist uncensoring
  const r1 = matcher.applyToTrack(
    {
      key: '1_2',
      ownerId: 1,
      audioId: 2,
      title: 'Привет мир (feat. Someone)',
      artist: 'Тест Артист',
      duration: 181,
      coverUrl: '',
      url: '',
      isReplaced: false,
      isRestricted: true,
    },
    cfg,
    (u) => u
  );
  if (!r1.isReplaced || r1.url !== 'https://example.com/uncensored.mp3' || r1.isRestricted) return false;

  // Test 2: Masked title restoration
  const r2 = matcher.applyToTrack(
    {
      key: '3_4',
      ownerId: 3,
      audioId: 4,
      title: 'П****е слово',
      artist: 'Артист Два',
      duration: 199,
      coverUrl: '',
      url: '',
      isReplaced: false,
      isRestricted: true,
    },
    cfg,
    (u) => u
  );
  if (!r2.isReplaced || r2.title !== 'Плохое слово' || r2.url !== 'https://example.com/restored.mp3') return false;

  // Test 3: Manual override priority
  const r3 = matcher.applyToTrack(
    {
      key: '10_20',
      ownerId: 10,
      audioId: 20,
      title: 'Старое',
      artist: 'Исполнитель',
      duration: 120,
      coverUrl: '',
      url: '',
      isReplaced: false,
      isRestricted: true,
    },
    cfg,
    (u) => `vkd-media://local/${Buffer.from(u).toString('base64url')}`
  );
  if (!r3.isReplaced || r3.title !== 'Ручная замена' || !r3.url.startsWith('vkd-media://')) return false;

  return true;
}
