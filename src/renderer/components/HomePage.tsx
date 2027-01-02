import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  AppPage,
  CustomPlaylist,
  VkCatalogBlock,
  VkCatalogResult,
  VkCatalogSectionMeta,
  VkCatalogSubmix,
  VkMixCategory,
  VkPlaylist,
  VkTrack,
  WaveConfig,
} from '../../shared/types';
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconHeart,
  IconHeartFilled,
  IconMore,
  IconMusic,
  IconPause,
  IconPlay,
  IconPlus,
  IconRadio,
  IconRefresh,
  IconSliders,
  IconThumbDown,
  IconTrackNote,
} from './Icons';
import { ArtistLinks } from './ArtistLinks';
import { toCachedCoverUrl } from '../utils/coverCache';
import { PlaylistCoverOverlay } from './PlaylistCoverOverlay';
import { SmoothCover } from './SmoothCover';
import { VkMixCanvas } from './VkMixCanvas';
import type { ListeningStats } from './StatsPage';
import { describeMixSettings } from './WaveSettingsModal';
import genreBlueBg from '../assets/vk-cards/genre-blue.jpg';
import moodHolidayBg from '../assets/vk-cards/mood-holiday.jpg';
import moodPartyBg from '../assets/vk-cards/mood-party.jpg';
import moodHappyBg from '../assets/vk-cards/mood-happy.jpg';
import moodActiveBg from '../assets/vk-cards/mood-active.jpg';
import moodSadBg from '../assets/vk-cards/mood-sad.jpg';
import moodCalmBg from '../assets/vk-cards/mood-calm.jpg';
import moodWorkoutBg from '../assets/vk-cards/mood-workout.jpg';
import moodMorningBg from '../assets/vk-cards/mood-morning.jpg';
import moodLoveBg from '../assets/vk-cards/mood-love.jpg';
import moodWorkBg from '../assets/vk-cards/mood-work.jpg';
import moodSleepBg from '../assets/vk-cards/mood-sleep.jpg';
import moodEveningBg from '../assets/vk-cards/mood-evening.jpg';

type HomeTab = 'main' | 'overview' | 'books' | 'radio';

interface HomeCatalogCache {
  ownerId: number | null;
  activeTab: HomeTab;
  sections: VkCatalogSectionMeta[];
  byTab: Record<HomeTab, VkCatalogResult | null>;
}

const emptyByTab = (): Record<HomeTab, VkCatalogResult | null> => ({
  main: null,
  overview: null,
  books: null,
  radio: null,
});

let homeCatalogCache: HomeCatalogCache = {
  ownerId: null,
  activeTab: 'main',
  sections: [],
  byTab: emptyByTab(),
};

function getCacheForOwner(ownerId: number | null): HomeCatalogCache {
  if (homeCatalogCache.ownerId !== ownerId) {
    homeCatalogCache = {
      ownerId,
      activeTab: 'main',
      sections: [],
      byTab: emptyByTab(),
    };
  }
  return homeCatalogCache;
}

interface Props {
  cacheOwnerId: number | null;
  mixCategories: VkMixCategory[];
  mixSettings: Record<string, string[]>;
  activeMixSettings: Record<string, string[]> | null;
  activeSubmixKey: string | null;
  activeSubmixTitle: string | null;
  waveLoading: boolean;
  myTracks: VkTrack[];
  libraryKeys: Set<string>;
  isTrackInLibrary?: (track: VkTrack) => boolean;
  playingPlaylistKey: string | null;
  dislikedKeys: Set<string>;
  downloadingKeys: Set<string>;
  playlists: VkPlaylist[];
  customPlaylists: CustomPlaylist[];
  recoms: VkTrack[];
  popular: VkTrack[];
  history: VkTrack[];
  downloads: VkTrack[];
  stats: ListeningStats;
  currentTrack: VkTrack | null;
  isPlaying: boolean;
  markReplaced: boolean;
  getAnalyser?: () => AnalyserNode | null;
  reducedEffects?: boolean;
  onStartMix: (settings: Record<string, string[]>, customLabel?: string) => void;
  onStartSubmix: (submix: VkCatalogSubmix) => void;
  onStartWavePreset: (cfg: WaveConfig, label: string) => void;
  onResetMixSettings: () => void;
  onTogglePlayPause: () => void;
  onOpenWaveModal: () => void;
  onOpenRecomsSettings?: () => void;
  onNavigate: (page: AppPage) => void;
  onOpenPlaylist: (pl: VkPlaylist) => void;
  onPlayPlaylistNow: (pl: VkPlaylist) => void;
  onOpenCatalogBlock: (block: VkCatalogBlock) => void;
  savedPlaylistKeys?: Set<string>;
  onToggleSavePlaylist?: (pl: VkPlaylist) => void;
  onSharePlaylist?: (pl: VkPlaylist) => void;
  onOpenCustomPlaylist: (plId: string) => void;
  onPlayList: (tracks: VkTrack[], idx: number) => void;
  onOpenArtist: (name: string, id?: string) => void;
  onDownload: (track: VkTrack) => void;
  onDislike: (track: VkTrack) => void;
  onStartRadio: (track: VkTrack) => void;
  onToggleLibrary: (track: VkTrack) => void;
  onSearchQuery: (query: string) => void;
  onContextMenu: (track: VkTrack, x: number, y: number) => void;
}

const GENRE_CARDS: Array<{ slug: string; title: string }> = [
  { slug: 'pop', title: 'Поп' },
  { slug: 'hiphop', title: 'Хип-хоп' },
  { slug: 'rock', title: 'Рок' },
  { slug: 'electronic', title: 'Электроника' },
  { slug: 'indie', title: 'Инди' },
  { slug: 'metal', title: 'Метал' },
  { slug: 'folk', title: 'Фолк' },
  { slug: 'phonk', title: 'Фонк' },
  { slug: 'jazz', title: 'Джаз' },
  { slug: 'funk', title: 'Фанк' },
  { slug: 'ambient', title: 'Эмбиент' },
  { slug: 'punk', title: 'Панк' },
];

const artistAvatarCache = new Map<string, string>();

const MOOD_CARDS: Array<{
  id: string;
  title: string;
  gradient: string;
  bgImg: string;
  vibe?: string;
  lang?: string;
  waveMood?: WaveConfig['mood'];
}> = [
  { id: 'holiday', title: 'Новый год', gradient: 'linear-gradient(120deg, #4b8ff8 0%, #6cb8ff 100%)', bgImg: moodHolidayBg, waveMood: 'holiday' },
  { id: 'party', title: 'Вечеринка', gradient: 'linear-gradient(120deg, #ec44a4 0%, #ff7ec7 100%)', bgImg: moodPartyBg, waveMood: 'party' },
  { id: 'happy', title: 'Радостно', gradient: 'linear-gradient(120deg, #f5b93a 0%, #ffd96a 100%)', bgImg: moodHappyBg, vibe: 'happy' },
  { id: 'active', title: 'Активно', gradient: 'linear-gradient(120deg, #f26d21 0%, #ff9d42 100%)', bgImg: moodActiveBg, vibe: 'active' },
  { id: 'sad', title: 'Грустно', gradient: 'linear-gradient(120deg, #0b8cf6 0%, #3ab5ff 100%)', bgImg: moodSadBg, vibe: 'sad' },
  { id: 'calm', title: 'Спокойно', gradient: 'linear-gradient(120deg, #a875e6 0%, #cc9eff 100%)', bgImg: moodCalmBg, vibe: 'calm' },
  { id: 'workout', title: 'Тренировка', gradient: 'linear-gradient(120deg, #e52d36 0%, #ff5a60 100%)', bgImg: moodWorkoutBg, vibe: 'active' },
  { id: 'morning', title: 'Утро', gradient: 'linear-gradient(120deg, #f28c5c 0%, #ffb488 100%)', bgImg: moodMorningBg, vibe: 'happy' },
  { id: 'love', title: 'Любовь', gradient: 'linear-gradient(120deg, #f26ea9 0%, #ffa0ca 100%)', bgImg: moodLoveBg, vibe: 'love' },
  { id: 'work', title: 'Работа', gradient: 'linear-gradient(120deg, #4b74f5 0%, #7a9cff 100%)', bgImg: moodWorkBg, vibe: 'calm' },
  { id: 'sleep', title: 'Сон', gradient: 'linear-gradient(120deg, #0e4a87 0%, #1d6ab3 100%)', bgImg: moodSleepBg, vibe: 'calm' },
  { id: 'evening', title: 'Вечер', gradient: 'linear-gradient(120deg, #744ce6 0%, #9b77ff 100%)', bgImg: moodEveningBg, vibe: 'calm' },
];

export function SmartCarousel({
  children,
  scrollRef: externalRef,
  className = '',
  step = 460,
}: {
  children: React.ReactNode;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  className?: string;
  step?: number;
}) {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const ref = externalRef ?? internalRef;
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setCanLeft(el.scrollLeft > 2);
      setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    const t = window.setTimeout(update, 220);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, [ref, children]);

  return (
    <div className="vk-algo-carousel-wrap">
      {canLeft && (
        <button
          type="button"
          className="vk-carousel-nav prev"
          aria-label="Назад"
          onClick={() => ref.current?.scrollBy({ left: -step, behavior: 'smooth' })}
        >
          <IconChevronLeft size={18} />
        </button>
      )}
      <div className={`vk-algo-carousel ${className}`} ref={ref}>
        {children}
      </div>
      {canRight && (
        <button
          type="button"
          className="vk-carousel-nav next"
          aria-label="Вперёд"
          onClick={() => ref.current?.scrollBy({ left: step, behavior: 'smooth' })}
        >
          <IconChevronRight size={18} />
        </button>
      )}
    </div>
  );
}

function fmtDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function primaryArtistOf(artist: string): string {
  return artist.split(/\s*(?:,|&|feat\.?|ft\.?|×)\s*/i)[0]?.trim() || artist.trim();
}

function onCardKey(fn: () => void) {
  return (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  };
}

export function TiltedCollage({
  tracks,
  gradient,
  fallbackIcon,
  latestOnLeft = false,
}: {
  tracks: VkTrack[];
  gradient: string;
  fallbackIcon?: React.ReactNode;
  latestOnLeft?: boolean;
}) {
  const covers = tracks
    .map((t) => t.thumbUrl || t.coverUrl)
    .filter(Boolean)
    .filter((u, idx, arr) => arr.indexOf(u) === idx)
    .slice(0, 3);

  const leftSrc = latestOnLeft ? covers[0] : covers[1];
  const centerSrc = latestOnLeft ? covers[1] : covers[0];
  const rightSrc = covers[2];

  return (
    <div className="vk-sq-art" style={{ background: gradient }}>
      {covers.length >= 3 ? (
        <div className="vk-sq-tilt-wrap three">
          <SmoothCover className="vk-sq-tilt t-left" src={leftSrc} keepPrevious fallback={null} />
          <SmoothCover className="vk-sq-tilt t-center" src={centerSrc} keepPrevious fallback={null} />
          <SmoothCover className="vk-sq-tilt t-right" src={rightSrc} keepPrevious fallback={null} />
        </div>
      ) : covers.length === 2 ? (
        <div className="vk-sq-tilt-wrap">
          <SmoothCover className="vk-sq-tilt a" src={covers[0]} keepPrevious fallback={null} />
          <SmoothCover className="vk-sq-tilt b" src={covers[1]} keepPrevious fallback={null} />
        </div>
      ) : covers.length === 1 ? (
        <SmoothCover className="vk-sq-tilt single" src={covers[0]} keepPrevious fallback={null} />
      ) : (
        <div className="vk-sq-fallback">{fallbackIcon ?? <IconMusic size={34} />}</div>
      )}
    </div>
  );
}

export const HomePage = memo(function HomePage({
  cacheOwnerId,
  mixCategories,
  mixSettings,
  activeMixSettings,
  activeSubmixKey,
  activeSubmixTitle,
  waveLoading,
  myTracks,
  libraryKeys,
  isTrackInLibrary,
  playingPlaylistKey,
  dislikedKeys,
  downloadingKeys,
  playlists,
  customPlaylists,
  recoms,
  popular,
  history,
  downloads,
  stats,
  currentTrack,
  isPlaying,
  markReplaced,
  getAnalyser,
  reducedEffects,
  onStartMix,
  onStartSubmix,
  onStartWavePreset,
  onResetMixSettings,
  onTogglePlayPause,
  onOpenWaveModal,
  onOpenRecomsSettings,
  onNavigate,
  onOpenPlaylist,
  onPlayPlaylistNow,
  onOpenCatalogBlock,
  savedPlaylistKeys,
  onToggleSavePlaylist,
  onSharePlaylist,
  onOpenCustomPlaylist,
  onPlayList,
  onOpenArtist,
  onDownload,
  onDislike,
  onStartRadio,
  onToggleLibrary,
  onSearchQuery,
  onContextMenu,
}: Props) {
  const initialCache = getCacheForOwner(cacheOwnerId);
  const [homeTab, setHomeTabState] = useState<HomeTab>(initialCache.activeTab);
  const [tabDir, setTabDir] = useState<'left' | 'right'>('right');
  const [catalogSections, setCatalogSections] = useState<VkCatalogSectionMeta[]>(initialCache.sections);
  const [catalogByTab, setCatalogByTab] = useState<Record<HomeTab, VkCatalogResult | null>>(initialCache.byTab);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const tabBtnRefs = useRef<Partial<Record<HomeTab, HTMLButtonElement | null>>>({});
  const [thumbStyle, setThumbStyle] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });
  const [favRadios, setFavRadios] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('vexa_fav_radios');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const toggleFavRadio = useCallback((radioKey: string) => {
    setFavRadios((prev) => {
      const next = prev.includes(radioKey)
        ? prev.filter((k) => k !== radioKey)
        : [radioKey, ...prev];
      try {
        localStorage.setItem('vexa_fav_radios', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);
  const setHomeTab = useCallback((next: HomeTab) => {
    const order: HomeTab[] = ['main', 'overview', 'books', 'radio'];
    setHomeTabState((prev) => {
      if (prev === next) return prev;
      setTabDir(order.indexOf(next) >= order.indexOf(prev) ? 'right' : 'left');
      return next;
    });
    homeCatalogCache.activeTab = next;
  }, []);

  // Reset cache if logged-in account changes
  const prevOwnerRef = useRef<number | null>(cacheOwnerId);
  useEffect(() => {
    if (prevOwnerRef.current !== cacheOwnerId) {
      prevOwnerRef.current = cacheOwnerId;
      const fresh = getCacheForOwner(cacheOwnerId);
      setHomeTabState(fresh.activeTab);
      setCatalogSections(fresh.sections);
      setCatalogByTab({ ...fresh.byTab });
      setCatalogError(null);
    }
  }, [cacheOwnerId]);

  const sectionIdForTab = useMemo(() => {
    const find = (needle: string) =>
      catalogSections.find((s) => s.title.toLowerCase().includes(needle))?.id ?? null;
    return {
      overview: find('обзор'),
      books: find('книг'),
      radio: find('радио'),
    };
  }, [catalogSections]);

  useLayoutEffect(() => {
    const updateThumb = () => {
      const btn = tabBtnRefs.current[homeTab];
      const box = switcherRef.current;
      if (!btn || !box) return;
      setThumbStyle({
        left: btn.offsetLeft,
        width: btn.offsetWidth,
        ready: true,
      });
    };
    updateThumb();
    const box = switcherRef.current;
    if (!box) return;
    const ro = new ResizeObserver(updateThumb);
    ro.observe(box);
    window.addEventListener('resize', updateThumb);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateThumb);
    };
  }, [homeTab, sectionIdForTab.books, sectionIdForTab.radio]);

  const loadCatalogTab = useCallback(
    async (tab: HomeTab, force = false) => {
      const ownerAtStart = cacheOwnerId;
      const cache = getCacheForOwner(ownerAtStart);
      if (!force && cache.byTab[tab]) return;

      let sectionId: string | undefined;
      if (tab !== 'main') {
        const sid = sectionIdForTab[tab];
        if (!sid) return;
        sectionId = sid;
      }

      setCatalogLoading(true);
      setCatalogError(null);
      try {
        const res = await window.vkDesktop.getCatalog(sectionId);
        if (homeCatalogCache.ownerId !== ownerAtStart) return;
        homeCatalogCache.byTab = { ...homeCatalogCache.byTab, [tab]: res };
        setCatalogByTab({ ...homeCatalogCache.byTab });
        if (tab === 'main' && res.sections.length > 0) {
          homeCatalogCache.sections = res.sections;
          setCatalogSections(res.sections);
        }
        if (res.error) setCatalogError(res.error);
      } catch (err) {
        if (homeCatalogCache.ownerId === ownerAtStart) {
          setCatalogError(err instanceof Error ? err.message : 'Ошибка загрузки каталога VK');
        }
      } finally {
        if (homeCatalogCache.ownerId === ownerAtStart) {
          setCatalogLoading(false);
        }
      }
    },
    [cacheOwnerId, sectionIdForTab]
  );

  useEffect(() => {
    void loadCatalogTab('main', false);
  }, [cacheOwnerId, loadCatalogTab]);

  useEffect(() => {
    if (homeTab !== 'main' && sectionIdForTab[homeTab]) {
      void loadCatalogTab(homeTab, false);
    }
  }, [homeTab, sectionIdForTab, loadCatalogTab]);

  const activeCatalog = catalogByTab[homeTab];
  const blocks = activeCatalog?.blocks ?? [];
  const mainCatalog = catalogByTab.main;
  const submixes = mainCatalog?.submixes ?? [];

  const isAnyMixActive = Boolean(activeMixSettings || activeSubmixKey);
  const isHeroPlaying = Boolean(isAnyMixActive && isPlaying);
  const activeChips = useMemo(
    () => describeMixSettings(activeMixSettings ?? mixSettings, mixCategories),
    [activeMixSettings, mixSettings, mixCategories]
  );

  const handleHeroPlay = () => {
    if (isAnyMixActive) {
      onTogglePlayPause();
    } else {
      onStartMix(mixSettings);
    }
  };

  // Build "Микс по артистам" from user's top artists (stats + history + myTracks)
  const topArtistMixes = useMemo(() => {
    const scoreMap = new Map<string, { name: string; id?: string; score: number; companions: string[]; coverUrl: string }>();
    const bump = (name: string, id: string | undefined, weight: number, coverUrl: string, allNames: string[]) => {
      const clean = name.trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      const existing = scoreMap.get(key) ?? { name: clean, id, score: 0, companions: [], coverUrl: '' };
      existing.score += weight;
      if (!existing.id && id) existing.id = id;
      if (!existing.coverUrl && coverUrl) existing.coverUrl = coverUrl;
      for (const other of allNames) {
        const oc = other.trim();
        if (!oc || oc.toLowerCase() === key) continue;
        if (!existing.companions.some((c) => c.toLowerCase() === oc.toLowerCase()) && existing.companions.length < 3) {
          existing.companions.push(oc);
        }
      }
      scoreMap.set(key, existing);
    };

    Object.values(stats.artists || {}).forEach((a) => {
      bump(a.name, undefined, (a.count || 0) * 5, '', []);
    });
    history.slice(0, 60).forEach((t, i) => {
      const refs = t.artists ?? [];
      const names = refs.length > 0 ? refs.map((r) => r.name) : [primaryArtistOf(t.artist)];
      names.forEach((n, ni) => bump(n, refs[ni]?.id, Math.max(1, 3 - i / 25), t.coverUrl, names));
    });
    myTracks.slice(0, 100).forEach((t) => {
      const refs = t.artists ?? [];
      const names = refs.length > 0 ? refs.map((r) => r.name) : [primaryArtistOf(t.artist)];
      names.forEach((n, ni) => bump(n, refs[ni]?.id, 1, t.coverUrl, names));
    });

    return [...scoreMap.values()].sort((a, b) => b.score - a.score).slice(0, 8);
  }, [stats.artists, history, myTracks]);

  const [artistAvatars, setArtistAvatars] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of artistAvatarCache.entries()) out[k] = v;
    return out;
  });

  useEffect(() => {
    if (homeTab !== 'main' || topArtistMixes.length === 0) return;
    const missing = topArtistMixes.filter((a) => !artistAvatarCache.has(a.name.toLowerCase()));
    if (missing.length === 0) return;
    let cancelled = false;
    void Promise.all(
      missing.slice(0, 8).map(async (a) => {
        const key = a.name.toLowerCase();
        try {
          const list = await window.vkDesktop.searchArtists(a.name);
          const hit = list.find((x) => x.name.toLowerCase() === key) ?? list[0];
          const url = hit?.photoUrl || '';
          artistAvatarCache.set(key, url);
          return [key, url] as const;
        } catch {
          return [key, ''] as const;
        }
      })
    ).then((pairs) => {
      if (cancelled) return;
      setArtistAvatars((prev) => {
        const next = { ...prev };
        for (const [k, v] of pairs) {
          if (v) next[k] = v;
        }
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [homeTab, topArtistMixes]);

  const renderTrackRow = (t: VkTrack, list: VkTrack[], idx: number, rank?: number) => {
    const isCur = currentTrack?.key === t.key;
    const isRadio = Boolean(t.isRadio);
    const inLib = isTrackInLibrary ? isTrackInLibrary(t) : libraryKeys.has(t.key);
    const isDl = downloadingKeys.has(t.key);
    return (
      <div
        key={`${t.key}-${idx}`}
        className={`similar-item ${isCur ? 'active' : ''}`}
        onClick={() => onPlayList(list, idx)}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(t, e.clientX, e.clientY);
        }}
      >
        {rank !== undefined && <span className="chart-rank">{rank}</span>}
        <div className="similar-cover-wrap">
          {t.coverUrl ? (
            <img src={toCachedCoverUrl(t.thumbUrl || t.coverUrl)} alt="" loading="lazy" decoding="async" />
          ) : (
            <div className="tr-cover-empty"><IconTrackNote size={21} /></div>
          )}
          <span className="similar-cover-play">
            {isCur && isPlaying ? <IconPause size={14} /> : <IconPlay size={14} />}
          </span>
        </div>
        <div className="similar-meta">
          <div className="similar-title">
            <span>{t.title}</span>
            {markReplaced && t.isReplaced && (
              <span className="replaced-pill" title="Подменён FckCensor">⇄</span>
            )}
          </div>
          {isRadio ? (
            <span className="similar-artist">{t.artist}</span>
          ) : (
            <ArtistLinks
              track={t}
              className="similar-artist-list"
              linkClassName="similar-artist"
              stopPropagation
              onArtistClick={onOpenArtist}
            />
          )}
        </div>

        <span className="similar-dur">{isRadio ? 'LIVE' : fmtDur(t.duration)}</span>

        <div className="similar-hover-actions" onClick={(e) => e.stopPropagation()}>
          {!isRadio && (
            <button
              type="button"
              className="similar-qa-btn"
              title="Скачать на ПК"
              disabled={isDl}
              onClick={() => onDownload(t)}
            >
              {isDl ? <span className="spinner spinner-xs" /> : <IconDownload size={14} />}
            </button>
          )}
          {!isRadio && (
            <button
              type="button"
              className="similar-qa-btn"
              title="Не нравится (скрыть)"
              onClick={() => onDislike(t)}
            >
              <IconThumbDown size={14} />
            </button>
          )}
          {!isRadio && (
            <button
              type="button"
              className="similar-qa-btn"
              title="Микс по треку"
              onClick={() => onStartRadio(t)}
            >
              <IconRadio size={14} />
            </button>
          )}
          {!isRadio && (
            <button
              type="button"
              className={`similar-qa-btn ${inLib ? 'in-lib' : ''}`}
              title={inLib ? 'Удалить из «Моей музыки»' : 'Добавить в «Мою музыку»'}
              onClick={() => onToggleLibrary(t)}
            >
              {inLib ? <IconCheck size={14} /> : <IconPlus size={14} />}
            </button>
          )}
          <button
            type="button"
            className="similar-qa-btn"
            title="Ещё"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onContextMenu(t, rect.right, rect.bottom + 6);
            }}
          >
            <IconMore size={14} />
          </button>
        </div>

        <button
          className="similar-more"
          title="Ещё"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            onContextMenu(t, rect.right, rect.bottom + 6);
          }}
        >
          <IconMore size={14} />
        </button>
      </div>
    );
  };

  const renderGenresBlock = () => (
    <section className="home-block vk-moods-panel vk-genres-panel" key="vk-genres-section">
      <div className="home-block-head">
        <h2>Жанры</h2>
      </div>
      <SmartCarousel className="vk-moods-carousel" step={500}>
        <div className="vk-moods-2row">
          {GENRE_CARDS.map((g) => {
            const isAct = activeSubmixKey === `wave_preset:${g.slug}`;
            return (
              <button
                key={g.slug}
                type="button"
                className={`vk-mood-card vk-genre-card ${isAct ? 'active' : ''}`}
                style={{ background: 'linear-gradient(120deg, #1b96ff 0%, #52b7ff 100%)' }}
                disabled={waveLoading}
                onClick={() =>
                  onStartWavePreset({ mood: 'any', familiarity: 'any', language: 'any', genre: g.slug, label: g.title }, `Жанр: ${g.title}`)
                }
              >
                <img className="vk-mood-bg-img" src={genreBlueBg} alt="" aria-hidden="true" draggable={false} />
                <span className="vk-mood-title">{g.title}</span>
                <span className="vk-mood-play" aria-hidden="true">
                  <IconPlay size={14} />
                </span>
              </button>
            );
          })}
        </div>
      </SmartCarousel>
    </section>
  );

  const renderMoodsBlock = () => (
    <section className="home-block vk-moods-panel" key="vk-moods-section">
      <div className="home-block-head">
        <h2>Настроения и занятия</h2>
      </div>
      <SmartCarousel className="vk-moods-carousel" step={500}>
        <div className="vk-moods-2row">
          {MOOD_CARDS.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`vk-mood-card ${activeSubmixTitle === m.title ? 'active' : ''}`}
              style={{ background: m.gradient }}
              disabled={waveLoading}
              onClick={() => {
                if (m.vibe) {
                  onStartMix({ vibes: [m.vibe] }, m.title);
                } else if (m.lang) {
                  onStartMix({ langs: [m.lang] }, m.title);
                } else if (m.waveMood) {
                  onStartWavePreset(
                    { mood: m.waveMood, familiarity: 'any', language: 'any', label: m.title },
                    m.title
                  );
                }
              }}
            >
              <img className="vk-mood-bg-img" src={m.bgImg} alt="" aria-hidden="true" draggable={false} />
              <span className="vk-mood-title">{m.title}</span>
              <span className="vk-mood-play" aria-hidden="true">
                <IconPlay size={14} />
              </span>
            </button>
          ))}
        </div>
      </SmartCarousel>
    </section>
  );

  const renderArtistMixBlock = () => {
    if (topArtistMixes.length === 0) return null;
    return (
      <section className="home-block vk-artist-mix-panel" key="vk-artist-mix-section">
        <div className="home-block-head">
          <h2>Микс по артистам</h2>
        </div>
        <SmartCarousel className="vk-amix-carousel" step={460}>
          <div className="vk-amix-row">
            {topArtistMixes.map((a) => {
              const realPhoto = artistAvatars[a.name.toLowerCase()] || a.coverUrl;
              const isAmixActive =
                activeSubmixKey === `wave_preset:${a.name}` ||
                activeSubmixTitle === `В стиле ${a.name}`;
              const isAmixPlaying = isAmixActive && isPlaying;
              return (
                <div
                  key={a.name}
                  className={`vk-amix-card ${isAmixPlaying ? 'is-playing' : ''}`}
                  role="button"
                  tabIndex={0}
                  onKeyDown={onCardKey(() =>
                    onStartWavePreset(
                      { mood: 'any', familiarity: 'any', language: 'any', seedArtist: a.name, label: `Микс: ${a.name}` },
                      `В стиле ${a.name}`
                    )
                  )}
                  onClick={() =>
                    onStartWavePreset(
                      { mood: 'any', familiarity: 'any', language: 'any', seedArtist: a.name, label: `Микс: ${a.name}` },
                      `В стиле ${a.name}`
                    )
                  }
                >
                  <div className="vk-amix-ribs" aria-hidden="true" />
                  <div className="vk-amix-head">
                    <button
                      type="button"
                      className="vk-amix-name"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenArtist(a.name, a.id);
                      }}
                    >
                      {a.name}
                    </button>
                    <div className="vk-amix-sub">
                      {a.companions.length > 0 ? `${a.companions.join(', ')}...` : 'Похожие исполнители'}
                    </div>
                  </div>
                  <div className="vk-amix-photo-wrap">
                    {realPhoto ? (
                      <img className="vk-amix-photo" src={realPhoto} alt={a.name} loading="lazy" decoding="async" />
                    ) : (
                      <span className="vk-amix-photo fallback">{a.name.slice(0, 1).toUpperCase()}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`algo-play-btn ${isAmixPlaying ? 'playing' : ''}`}
                    title={isAmixPlaying ? `Пауза «В стиле ${a.name}»` : `Слушать «В стиле ${a.name}»`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isAmixActive) {
                        onTogglePlayPause();
                      } else {
                        onStartWavePreset(
                          { mood: 'any', familiarity: 'any', language: 'any', seedArtist: a.name, label: `Микс: ${a.name}` },
                          `В стиле ${a.name}`
                        );
                      }
                    }}
                  >
                    {isAmixPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
                  </button>
                </div>
              );
            })}
          </div>
        </SmartCarousel>
      </section>
    );
  };

  const renderCatalogBlock = (blk: VkCatalogBlock, idx: number) => {
    const heading = blk.title || (blk.dataType === 'audios' ? 'Треки' : 'Подборка');

    // 1. "Собрано алгоритмами" (Плейлист дня 1..5 carousel matching VK Music screenshot #1)
    if (blk.dataType === 'playlists' && blk.layout === 'recomms_slider') {
      return (
        <Fragment key={`${blk.id}-${idx}`}>
          <section className="home-block vk-algo-panel">
            <div className="home-block-head vk-algo-panel-head">
              <div>
                <h2>{heading}</h2>
                {blk.subtitle && <p className="home-block-sub">{blk.subtitle}</p>}
              </div>
              <button
                className="vk-algo-tune-link"
                onClick={() => (onOpenRecomsSettings ? onOpenRecomsSettings() : onOpenWaveModal())}
              >
                <span>Настроить рекомендации</span>
                <IconChevronRight size={14} />
              </button>
            </div>
            <SmartCarousel step={460}>
              {blk.playlists.map((pl) => {
                const bgColor = pl.mainColor || '#0077ff';
                const isPlPlaying = playingPlaylistKey === pl.key && isPlaying;
                const isBakedCover = pl.playlistId === -21 && Boolean(pl.coverUrl);
                const bakedSub = (pl.authorName || pl.subtitle || '').trim();
                return (
                  <div
                    key={pl.key}
                    className={`vk-algo-card ${isPlPlaying ? 'is-playing' : ''}`}
                    style={{
                      background: pl.coverUrl
                        ? bgColor
                        : `linear-gradient(135deg, ${bgColor}, #1e293b)`,
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={onCardKey(() => onOpenPlaylist(pl))}
                    onClick={() => onOpenPlaylist(pl)}
                  >
                    {pl.coverUrl && (
                      <img className="vk-algo-bg-img" src={toCachedCoverUrl(pl.thumbUrl || pl.coverUrl)} alt={pl.title} loading="lazy" decoding="async" />
                    )}
                    {isBakedCover ? (
                      bakedSub ? (
                        <div className="vk-algo-content baked-sub-only">
                          <div className="algo-sub">{bakedSub}</div>
                        </div>
                      ) : null
                    ) : (
                      <>
                        <div
                          className="vk-algo-scrim"
                          style={{
                            background: `linear-gradient(160deg, ${bgColor}d9 0%, ${bgColor}73 55%, rgba(0,0,0,0.46) 100%)`,
                          }}
                        />
                        <div className="vk-algo-content">
                          <div className="algo-title">{pl.title}</div>
                          <div className="algo-sub">{pl.authorName || pl.subtitle || `${pl.totalCount || 0} треков`}</div>
                        </div>
                      </>
                    )}
                    <button
                      className={`algo-play-btn ${isPlPlaying ? 'playing' : ''}`}
                      title={isPlPlaying ? `Пауза «${pl.title}»` : `Слушать «${pl.title}»`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayPlaylistNow(pl);
                      }}
                    >
                      {isPlPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
                    </button>
                  </div>
                );
              })}
            </SmartCarousel>
          </section>
          {homeTab === 'main' && renderGenresBlock()}
        </Fragment>
      );
    }

    // 2. Crop slider (if VK sends any)
    if (blk.dataType === 'playlists' && blk.layout === 'crop_slider') {
      return (
        <section className="home-block" key={`${blk.id}-${idx}`}>
          <div className="home-block-head">
            <div>
              <h2>{heading}</h2>
              {blk.subtitle && <p className="home-block-sub">{blk.subtitle}</p>}
            </div>
          </div>
          <div className="vk-crop-grid">
            {blk.playlists.slice(0, 12).map((pl) => {
              const bgColor = pl.mainColor || '#2563eb';
              const isPlPlaying = playingPlaylistKey === pl.key && isPlaying;
              return (
                <div
                  key={pl.key}
                  className={`vk-crop-card ${isPlPlaying ? 'is-playing' : ''}`}
                  style={{ background: `linear-gradient(135deg, ${bgColor}, #0f172a)` }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={onCardKey(() => onOpenPlaylist(pl))}
                  onClick={() => onOpenPlaylist(pl)}
                >
                  {pl.coverUrl && <img className="vk-crop-bg-img" src={pl.thumbUrl || pl.coverUrl} alt="" loading="lazy" decoding="async" />}
                  <div className="vk-crop-scrim" />
                  <button
                    className={`vk-crop-play ${isPlPlaying ? 'playing' : ''}`}
                    title={isPlPlaying ? `Пауза «${pl.title}»` : `Слушать «${pl.title}»`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayPlaylistNow(pl);
                    }}
                  >
                    {isPlPlaying ? <IconPause size={14} /> : <IconPlay size={14} />}
                  </button>
                  <span className="vk-crop-title">{pl.title}</span>
                </div>
              );
            })}
          </div>
        </section>
      );
    }

    // 3. "Слушайте друг друга" + "Микс по артистам" right after (matching screenshot #4)
    if (blk.dataType === 'recommended_playlists') {
      const visibleFriends = blk.recommendedPlaylists.slice(0, 3);
      return (
        <Fragment key={`${blk.id}-${idx}`}>
          <section className="home-block">
            <div className="home-block-head">
              <div>
                <div className="vk-only-label">ТОЛЬКО В VK МУЗЫКЕ</div>
                <h2>{heading}</h2>
              </div>
              <button
                className="home-round-btn"
                title="Посмотреть все"
                onClick={() => onOpenCatalogBlock(blk)}
              >
                <IconChevronRight size={15} />
              </button>
            </div>
            <div className="vk-friend-grid">
              {visibleFriends.map((rp) => {
                const pct = rp.percentage > 0 ? `${Math.round(rp.percentage * 100)}%` : '';
                return (
                  <div key={rp.playlist.key} className="vk-friend-card">
                    <div
                      className="vk-friend-head"
                      style={{
                        background: `linear-gradient(135deg, ${rp.color || '#2563eb'} 0%, #0f172a 125%)`,
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={onCardKey(() => onOpenPlaylist(rp.playlist))}
                      onClick={() => onOpenPlaylist(rp.playlist)}
                    >
                      {rp.coverUrl && <img className="vk-friend-head-bg" src={rp.playlist.thumbUrl || rp.coverUrl} alt="" loading="lazy" decoding="async" />}
                      <div className="vk-friend-head-inner">
                        <div className="vk-friend-pct">
                          {pct && <b>{pct}</b>}
                          {pct && ' · '}
                          {rp.percentageTitle}
                        </div>
                        <div className="vk-friend-title-row">
                          <div className="vk-friend-meta">
                            <div className="vk-friend-title">{rp.playlist.title}</div>
                            <div className="vk-friend-owner">
                              {rp.ownerPhoto && <img src={rp.ownerPhoto} alt="" loading="lazy" decoding="async" />}
                              <span>{rp.ownerName || 'Пользователь VK'}</span>
                            </div>
                          </div>
                          <button
                            className={`algo-play-btn sm ${playingPlaylistKey === rp.playlist.key && isPlaying ? 'playing' : ''}`}
                            title={playingPlaylistKey === rp.playlist.key && isPlaying ? `Пауза «${rp.playlist.title}»` : `Слушать «${rp.playlist.title}»`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (playingPlaylistKey === rp.playlist.key) onTogglePlayPause();
                              else onPlayPlaylistNow(rp.playlist);
                            }}
                          >
                            {playingPlaylistKey === rp.playlist.key && isPlaying ? <IconPause size={15} /> : <IconPlay size={15} />}
                          </button>
                        </div>
                      </div>
                    </div>
                    {rp.tracks.length > 0 && (
                      <div className="vk-friend-tracks">
                        {rp.tracks.map((t, ti) => renderTrackRow(t, rp.tracks, ti))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
          {homeTab === 'main' && renderArtistMixBlock()}
        </Fragment>
      );
    }

    // 4. Radio stations grid ("Радио" tab with pinned favorites section)
    if (blk.dataType === 'audios' && blk.layout === 'radio_stations') {
      const favSet = new Set(favRadios);
      const pinnedStations = blk.tracks.filter((s) => favSet.has(s.key));
      const renderRadioCard = (st: VkTrack, list: VkTrack[], ti: number) => {
        const isCur = currentTrack?.key === st.key;
        const isFav = favSet.has(st.key);
        const bg = st.subtitle && /^#?[0-9a-f]{3,8}$/i.test(st.subtitle)
          ? (st.subtitle.startsWith('#') ? st.subtitle : `#${st.subtitle}`)
          : '#2563eb';
        return (
          <div
            key={`${st.key}-${ti}`}
            className={`vk-radio-card ${isCur ? 'active' : ''}`}
            style={{ background: `linear-gradient(135deg, ${bg} 0%, #0f172a 135%)` }}
            role="button"
            tabIndex={0}
            onKeyDown={onCardKey(() => onPlayList(list, ti))}
            onClick={() => onPlayList(list, ti)}
          >
            <div className="vk-radio-logo-wrap">
              {st.coverUrl ? (
                <img src={st.thumbUrl || st.coverUrl} alt="" loading="lazy" decoding="async" />
              ) : (
                <IconRadio size={26} />
              )}
            </div>
            <div className="vk-radio-meta">
              <span className="vk-radio-live">LIVE</span>
              <div className="vk-radio-title">{st.title}</div>
            </div>
            <button
              type="button"
              className={`vk-radio-fav-btn ${isFav ? 'active' : ''}`}
              title={isFav ? 'Убрать из избранных' : 'Закрепить в избранном'}
              onClick={(e) => {
                e.stopPropagation();
                toggleFavRadio(st.key);
              }}
            >
              {isFav ? <IconHeartFilled size={14} /> : <IconHeart size={14} />}
            </button>
            <span className="vk-radio-play-btn">
              {isCur && isPlaying ? <IconPause size={16} /> : <IconPlay size={16} />}
            </span>
          </div>
        );
      };
      return (
        <Fragment key={`${blk.id}-${idx}`}>
          {pinnedStations.length > 0 && (
            <section className="home-block">
              <div className="home-block-head">
                <div>
                  <h2>Избранные радиостанции</h2>
                </div>
              </div>
              <div className="vk-radio-grid">
                {pinnedStations.map((st, ti) => renderRadioCard(st, pinnedStations, ti))}
              </div>
            </section>
          )}
          <section className="home-block">
            <div className="home-block-head">
              <div>
                <h2>{heading}</h2>
                {blk.subtitle && <p className="home-block-sub">{blk.subtitle}</p>}
              </div>
            </div>
            <div className="vk-radio-grid">
              {blk.tracks.map((st, ti) => renderRadioCard(st, blk.tracks, ti))}
            </div>
          </section>
        </Fragment>
      );
    }

    // 4b. Audio blocks ("Похоже на прослушанное" + "Настроения и занятия" right after)
    if (blk.dataType === 'audios') {
      const visibleTracks =
        blk.layout === 'podcast_episodes'
          ? blk.tracks
          : blk.tracks.filter((t) => !dislikedKeys.has(t.key));
      if (visibleTracks.length === 0) return null;
      return (
        <Fragment key={`${blk.id}-${idx}`}>
          <section className="home-block">
            <div className="home-block-head">
              <div>
                <h2>{heading}</h2>
                {blk.subtitle && <p className="home-block-sub">{blk.subtitle}</p>}
              </div>
              {visibleTracks.length > 0 && (
                <button
                  className="home-round-btn"
                  title="Посмотреть все"
                  onClick={() => onOpenCatalogBlock({ ...blk, tracks: visibleTracks })}
                >
                  <IconChevronRight size={15} />
                </button>
              )}
            </div>
            <div className="similar-grid">
              {visibleTracks.slice(0, 9).map((t, ti) => renderTrackRow(t, visibleTracks, ti))}
            </div>
          </section>
          {homeTab === 'main' && heading.toLowerCase().includes('похоже') && renderMoodsBlock()}
        </Fragment>
      );
    }

    // 5. Audiobooks ("Книги и шоу" tab)
    if (blk.dataType === 'playlists' && blk.layout === 'audiobooks') {
      return (
        <section className="home-block" key={`${blk.id}-${idx}`}>
          <div className="home-block-head">
            <div>
              <h2>{heading}</h2>
              {blk.subtitle && <p className="home-block-sub">{blk.subtitle}</p>}
            </div>
          </div>
          <div className="vk-ed-grid">
            {blk.playlists.slice(0, 12).map((pl) => (
              <div
                key={pl.key}
                className="pl-card vk-pl-card vk-book-card shine-card"
                role="button"
                tabIndex={0}
                onKeyDown={onCardKey(() => onSearchQuery(`${pl.title} ${pl.authorName}`.trim()))}
                onClick={() => onSearchQuery(`${pl.title} ${pl.authorName}`.trim())}
              >
                <div className="vk-pl-cover-wrap">
                  {pl.coverUrl ? (
                    <img className="pl-cover" src={pl.thumbUrl || pl.coverUrl} alt="" loading="lazy" decoding="async" />
                  ) : (
                    <div className="pl-cover tr-cover-empty"><IconMusic size={34} /></div>
                  )}
                  <span className="vk-book-badge">Книга</span>
                </div>
                <div className="pl-title">{pl.title}</div>
                <div className="pl-sub">{pl.authorName || pl.subtitle || ''}</div>
                {pl.authorName && pl.subtitle && <div className="pl-sub muted">{pl.subtitle}</div>}
              </div>
            ))}
          </div>
        </section>
      );
    }

    // 5. Podcasts (centered rounded cards matching screenshot #5)
    if (blk.dataType === 'playlists' && blk.layout === 'podcast_cards') {
      return (
        <section className="home-block" key={`${blk.id}-${idx}`}>
          <div className="home-block-head">
            <div>
              <h2>{heading}</h2>
              {blk.subtitle && <p className="home-block-sub">{blk.subtitle}</p>}
            </div>
            <button
              className="home-round-btn"
              title="Посмотреть все"
              onClick={() => onOpenCatalogBlock(blk)}
            >
              <IconChevronRight size={15} />
            </button>
          </div>
          <div className="podcast-v-grid">
            {blk.playlists.slice(0, 6).map((pl) => (
              <div
                key={pl.key}
                className="podcast-v-card shine-card"
                role="button"
                tabIndex={0}
                onKeyDown={onCardKey(() => onOpenPlaylist(pl))}
                onClick={() => onOpenPlaylist(pl)}
              >
                <div className="podcast-v-cover">
                  {pl.coverUrl ? (
                    <img src={pl.thumbUrl || pl.coverUrl} alt="" loading="lazy" decoding="async" />
                  ) : (
                    <div className="tr-cover-empty"><IconMusic size={32} /></div>
                  )}
                </div>
                <div className="podcast-v-title">{pl.title}</div>
                <div className="podcast-v-desc">{pl.subtitle || pl.authorName}</div>
              </div>
            ))}
          </div>
        </section>
      );
    }

    // 6. Standard editorial playlists / new albums (single horizontal row + "Посмотреть все")
    if (blk.dataType === 'playlists') {
      return (
        <section className="home-block" key={`${blk.id}-${idx}`}>
          <div className="home-block-head">
            <div>
              <h2>{heading}</h2>
              {blk.subtitle && <p className="home-block-sub">{blk.subtitle}</p>}
            </div>
            <button
              className="home-round-btn"
              title="Посмотреть все"
              onClick={() => onOpenCatalogBlock(blk)}
            >
              <IconChevronRight size={15} />
            </button>
          </div>
          <SmartCarousel className="vk-ed-carousel" step={480}>
            {blk.playlists.map((pl) => {
              const isPlPlaying = playingPlaylistKey === pl.key && isPlaying;
              return (
                <div
                  key={pl.key}
                  className={`pl-card vk-pl-card vk-ed-carousel-card shine-card ${isPlPlaying ? 'is-playing' : ''}`}
                  role="button"
                  tabIndex={0}
                  onKeyDown={onCardKey(() => onOpenPlaylist(pl))}
                  onClick={() => onOpenPlaylist(pl)}
                >
                  <div className="vk-pl-cover-wrap">
                    {pl.coverUrl ? (
                      <img className="pl-cover" src={toCachedCoverUrl(pl.thumbUrl || pl.coverUrl)} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <div className="pl-cover tr-cover-empty"><IconMusic size={34} /></div>
                    )}
                    <PlaylistCoverOverlay
                      playlist={pl}
                      isPlaying={isPlPlaying}
                      isSaved={savedPlaylistKeys?.has(pl.key) ?? Boolean(pl.isFollowing)}
                      onPlayNow={onPlayPlaylistNow}
                      onToggleSave={onToggleSavePlaylist}
                      onShare={onSharePlaylist}
                    />
                  </div>
                  <div className="pl-title">{pl.title}</div>
                  <div className="pl-sub">{pl.authorName || pl.subtitle || `${pl.totalCount || 0} треков`}</div>
                </div>
              );
            })}
          </SmartCarousel>
        </section>
      );
    }

    return null;
  };

  const yearPlaylist = useMemo(
    () => playlists.find((p) => /(?:мой|итоги)\s*20\d\d/i.test(p.title)) ?? null,
    [playlists]
  );
  const libraryShelfPlaylists = useMemo(
    () => playlists.filter((p) => p.key !== yearPlaylist?.key).slice(0, 14),
    [playlists, yearPlaylist]
  );

  return (
    <div className="page home-page" key="page-home">
      {/* Top centered floating pill switcher */}
      <div className="home-switcher-wrap">
        <div className="home-switcher" role="tablist" ref={switcherRef}>
          {thumbStyle.ready && (
            <span
              className="home-switcher-thumb"
              aria-hidden="true"
              style={{
                transform: `translateX(${thumbStyle.left}px)`,
                width: `${thumbStyle.width}px`,
              }}
            />
          )}
          <button
            ref={(el) => { tabBtnRefs.current.main = el; }}
            role="tab"
            aria-selected={homeTab === 'main'}
            className={`home-switch-btn ${homeTab === 'main' ? 'active' : ''}`}
            onClick={() => setHomeTab('main')}
          >
            Главная
          </button>
          <button
            ref={(el) => { tabBtnRefs.current.overview = el; }}
            role="tab"
            aria-selected={homeTab === 'overview'}
            className={`home-switch-btn ${homeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setHomeTab('overview')}
          >
            Обзор
          </button>
          {sectionIdForTab.books && (
            <button
              ref={(el) => { tabBtnRefs.current.books = el; }}
              role="tab"
              aria-selected={homeTab === 'books'}
              className={`home-switch-btn ${homeTab === 'books' ? 'active' : ''}`}
              onClick={() => setHomeTab('books')}
            >
              Книги и шоу
            </button>
          )}
          {sectionIdForTab.radio && (
            <button
              ref={(el) => { tabBtnRefs.current.radio = el; }}
              role="tab"
              aria-selected={homeTab === 'radio'}
              className={`home-switch-btn ${homeTab === 'radio' ? 'active' : ''}`}
              onClick={() => setHomeTab('radio')}
            >
              Радио
            </button>
          )}
        </div>
        <button
          className={`home-refresh-btn ${catalogLoading ? 'spinning' : ''}`}
          title="Обновить каталог VK"
          disabled={catalogLoading}
          onClick={() => void loadCatalogTab(homeTab, true)}
        >
          <IconRefresh size={14} />
        </button>
      </div>

      <div key={homeTab} className={`home-sections home-tab-pane dir-${tabDir}`}>
        {homeTab === 'main' && (
          <>
            {/* 1. Centered VK Mix Hero Banner with official VK Lottie animation */}
            <section className={`vk-hero-center ${isHeroPlaying ? 'playing' : ''}`}>
              <VkMixCanvas
                isPlaying={isHeroPlaying}
                getAnalyser={getAnalyser}
                reducedEffects={reducedEffects}
              />
              <div className="vk-hero-inner">
                <button
                  type="button"
                  className={`vk-mix-play-circle ${waveLoading ? 'is-loading' : isHeroPlaying ? 'is-playing' : 'is-paused'}`}
                  disabled={waveLoading}
                  title={isHeroPlaying ? 'Пауза' : 'Слушать VK Микс'}
                  aria-label={isHeroPlaying ? 'Пауза' : 'Слушать VK Микс'}
                  onClick={handleHeroPlay}
                >
                  {waveLoading ? (
                    <svg className="vk-mix-spinner" viewBox="0 0 28 28" aria-hidden="true">
                      <circle cx="14" cy="14" r="10.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="48 22" />
                    </svg>
                  ) : isHeroPlaying ? (
                    <IconPause size={22} />
                  ) : (
                    <IconPlay size={22} />
                  )}
                </button>

                <h1 className="vk-hero-title">
                  {activeSubmixTitle ? activeSubmixTitle : 'Слушать VK Микс'}
                </h1>
                <p className="vk-hero-sub">Музыкальные рекомендации для вас</p>

                <button
                  type="button"
                  className="vk-mix-tune-pill"
                  onClick={onOpenWaveModal}
                  title="Настроить VK Микс"
                >
                  <IconSliders size={15} />
                  <span>Настроить</span>
                </button>

                {activeChips.length > 0 && (
                  <div className="wave-active-chips center">
                    {activeChips.map((chip) => (
                      <span key={chip} className="wave-active-chip">{chip}</span>
                    ))}
                    <button
                      className="wave-chip-clear"
                      onClick={onResetMixSettings}
                      title="Сбросить настройки VK Микс"
                    >
                      Сбросить
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* 2. "В стиле ..." submix pills row */}
            {submixes.length > 0 && (
              <div className="style-pills-row">
                {submixes.map((sm) => {
                  const key = `${sm.mixId}:${sm.entityId}`;
                  const isActive = activeSubmixKey === key;
                  return (
                    <button
                      key={key}
                      className={`style-pill ${isActive ? 'active' : ''}`}
                      disabled={waveLoading}
                      onClick={() => onStartSubmix(sm)}
                    >
                      {sm.imageUrl ? (
                        <img src={sm.imageUrl} alt="" loading="lazy" decoding="async" />
                      ) : (
                        <span className="style-pill-avatar">{sm.title.slice(0, 1)}</span>
                      )}
                      <span>{sm.title}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* 3. VK Music Library Quick Shelf Carousel */}
            <SmartCarousel className="vk-sq-row" step={460}>
              <button className="vk-sq-card" onClick={() => onNavigate('stats')}>
                {yearPlaylist?.coverUrl ? (
                  <div className="vk-sq-art">
                    <img
                      className="vk-sq-cover"
                      src={toCachedCoverUrl(yearPlaylist.thumbUrl || yearPlaylist.coverUrl)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                  </div>
                ) : (
                  <div className="vk-sq-art vk-sq-year">
                    <span className="vk-sq-year-num">26</span>
                  </div>
                )}
                <div className="vk-sq-title">Итоги 2026</div>
                <div className="vk-sq-sub">
                  {stats.totalPlays > 0 ? `${stats.totalPlays} прослуш.` : 'Уже здесь'}
                </div>
              </button>

              <div
                className="vk-sq-card"
                role="button"
                tabIndex={0}
                onKeyDown={onCardKey(() => onNavigate('my'))}
                onClick={() => onNavigate('my')}
              >
                <TiltedCollage
                  tracks={myTracks}
                  gradient="linear-gradient(135deg, #f472b6 0%, #c026d3 100%)"
                />
                <div className="vk-sq-title">Мои треки</div>
                <div className="vk-sq-sub">{myTracks.length} всего</div>
              </div>

              <div
                className="vk-sq-card"
                role="button"
                tabIndex={0}
                onKeyDown={onCardKey(() => onNavigate('history'))}
                onClick={() => onNavigate('history')}
              >
                <TiltedCollage
                  tracks={history}
                  latestOnLeft
                  gradient="linear-gradient(135deg, #67e8f9 0%, #0ea5e9 100%)"
                />
                <div className="vk-sq-title">Недавнее</div>
                <div className="vk-sq-sub">{history.length > 0 ? `${history.length} треков` : 'История'}</div>
              </div>

              {libraryShelfPlaylists.map((pl) => {
                const isPlPlaying = playingPlaylistKey === pl.key && isPlaying;
                return (
                  <div
                    key={pl.key}
                    className={`vk-sq-card ${isPlPlaying ? 'is-playing' : ''}`}
                    role="button"
                    tabIndex={0}
                    onKeyDown={onCardKey(() => onOpenPlaylist(pl))}
                    onClick={() => onOpenPlaylist(pl)}
                  >
                    <div className="vk-sq-art vk-pl-cover-wrap">
                      {pl.coverUrl ? (
                        <img
                          className="vk-sq-cover"
                          src={toCachedCoverUrl(pl.thumbUrl || pl.coverUrl)}
                          alt=""
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <div className="vk-sq-fallback"><IconMusic size={32} /></div>
                      )}
                      <PlaylistCoverOverlay
                        playlist={pl}
                        isPlaying={isPlPlaying}
                        isSaved={savedPlaylistKeys?.has(pl.key) ?? Boolean(pl.isFollowing)}
                        onPlayNow={onPlayPlaylistNow}
                        onToggleSave={onToggleSavePlaylist}
                        onShare={onSharePlaylist}
                      />
                    </div>
                    <div className="vk-sq-title">{pl.title}</div>
                    <div className="vk-sq-sub">{pl.totalCount || 0} треков</div>
                  </div>
                );
              })}

              {customPlaylists.slice(0, 6).map((cp) => (
                <div
                  key={`sq-cp-${cp.id}`}
                  className="vk-sq-card"
                  role="button"
                  tabIndex={0}
                  onKeyDown={onCardKey(() => onOpenCustomPlaylist(cp.id))}
                  onClick={() => onOpenCustomPlaylist(cp.id)}
                >
                  <div className="vk-sq-art">
                    {cp.tracks[0]?.coverUrl ? (
                      <img
                        className="vk-sq-cover"
                        src={toCachedCoverUrl(cp.tracks[0].thumbUrl || cp.tracks[0].coverUrl)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div className="vk-sq-fallback"><IconMusic size={32} /></div>
                    )}
                  </div>
                  <div className="vk-sq-title">{cp.title}</div>
                  <div className="vk-sq-sub">{cp.tracks.length} треков</div>
                </div>
              ))}

              {downloads.length > 0 && (
                <div
                  className="vk-sq-card"
                  role="button"
                  tabIndex={0}
                  onKeyDown={onCardKey(() => onNavigate('downloads'))}
                  onClick={() => onNavigate('downloads')}
                >
                  <TiltedCollage
                    tracks={downloads}
                    gradient="linear-gradient(135deg, #64748b 0%, #334155 100%)"
                    fallbackIcon={<IconDownload size={32} />}
                  />
                  <div className="vk-sq-title">Скачанные</div>
                  <div className="vk-sq-sub">{downloads.length} офлайн</div>
                </div>
              )}
            </SmartCarousel>
          </>
        )}

        {/* Real Server-Driven VK Catalog Blocks */}
        {catalogLoading && blocks.length === 0 ? (
          <div className="home-catalog-skeleton" aria-hidden="true">
            <div className="home-skel-panel">
              <div className="skel-box home-skel-title" />
              <div className="home-skel-algo-row">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div className="skel-box home-skel-algo-card" key={i} />
                ))}
              </div>
            </div>
            <div className="home-skel-track-grid">
              {Array.from({ length: 6 }).map((_, i) => (
                <div className="artist-skel-pop-item" key={i}>
                  <div className="skel-box artist-skel-thumb" />
                  <div className="artist-skel-lines">
                    <div className="skel-box artist-skel-line lg" />
                    <div className="skel-box artist-skel-line sm" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : blocks.length > 0 ? (
          blocks.map((blk, idx) => renderCatalogBlock(blk, idx))
        ) : (
          <>
            {catalogError && (
              <div className="alert-err">
                Каталог VK недоступен ({catalogError}). Показаны стандартные разделы VK API.
              </div>
            )}
            {homeTab === 'main' && renderGenresBlock()}
            {homeTab === 'main' && renderMoodsBlock()}
            {homeTab === 'main' && renderArtistMixBlock()}
            {popular.length > 0 && (
              <section className="home-block">
                <div className="home-block-head">
                  <h2>Чарты VK Музыки</h2>
                  <button className="btn" onClick={() => onNavigate('popular')}>Все чарты ›</button>
                </div>
                <div className="overview-chart-grid">
                  {popular.slice(0, 12).map((t, i) => renderTrackRow(t, popular, i, i + 1))}
                </div>
              </section>
            )}
            {recoms.length > 0 && (
              <section className="home-block">
                <div className="home-block-head">
                  <h2>Рекомендации</h2>
                  <button className="btn" onClick={() => onNavigate('recoms')}>Все ›</button>
                </div>
                <div className="similar-grid">
                  {recoms.slice(0, 9).map((t, i) => renderTrackRow(t, recoms, i))}
                </div>
              </section>
            )}
            {(playlists.length > 0 || customPlaylists.length > 0) && (
              <section className="home-block">
                <div className="home-block-head">
                  <h2>Плейлисты</h2>
                  <button className="btn" onClick={() => onNavigate('playlists')}>Все ›</button>
                </div>
                <div className="vk-ed-grid">
                  {customPlaylists.slice(0, 4).map((cp) => {
                    const cKey = `cpl:${cp.id}`;
                    const isPlPlaying = playingPlaylistKey === cKey && isPlaying;
                    return (
                      <div
                        key={cp.id}
                        role="button"
                        tabIndex={0}
                        className={`pl-card vk-pl-card shine-card ${isPlPlaying ? 'is-playing' : ''}`}
                        onKeyDown={onCardKey(() => onOpenCustomPlaylist(cp.id))}
                        onClick={() => onOpenCustomPlaylist(cp.id)}
                      >
                        <div className="vk-pl-cover-wrap">
                          {cp.tracks[0]?.coverUrl ? (
                            <img className="pl-cover" src={cp.tracks[0].thumbUrl || cp.tracks[0].coverUrl} alt="" loading="lazy" decoding="async" />
                          ) : (
                            <div className="pl-cover tr-cover-empty"><IconMusic size={34} /></div>
                          )}
                          {cp.tracks.length > 0 && (
                            <button
                              type="button"
                              className={`quick-play-fab ${isPlPlaying ? 'playing' : ''}`}
                              title={isPlPlaying ? `Пауза «${cp.title}»` : `Слушать «${cp.title}»`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (playingPlaylistKey === cKey) onTogglePlayPause();
                                else onPlayList(cp.tracks, 0);
                              }}
                            >
                              {isPlPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
                            </button>
                          )}
                        </div>
                        <div className="pl-title">{cp.title}</div>
                        <div className="pl-sub">{cp.tracks.length} треков</div>
                      </div>
                    );
                  })}
                  {playlists.slice(0, 8).map((pl) => {
                    const isPlPlaying = playingPlaylistKey === pl.key && isPlaying;
                    return (
                      <div
                        key={pl.key}
                        role="button"
                        tabIndex={0}
                        className={`pl-card vk-pl-card shine-card ${isPlPlaying ? 'is-playing' : ''}`}
                        onKeyDown={onCardKey(() => onOpenPlaylist(pl))}
                        onClick={() => onOpenPlaylist(pl)}
                      >
                        <div className="vk-pl-cover-wrap">
                          {pl.coverUrl ? (
                            <img className="pl-cover" src={toCachedCoverUrl(pl.thumbUrl || pl.coverUrl)} alt="" loading="lazy" decoding="async" />
                          ) : (
                            <div className="pl-cover tr-cover-empty"><IconMusic size={34} /></div>
                          )}
                          <PlaylistCoverOverlay
                            playlist={pl}
                            isPlaying={isPlPlaying}
                            isSaved={savedPlaylistKeys?.has(pl.key) ?? Boolean(pl.isFollowing)}
                            onPlayNow={onPlayPlaylistNow}
                            onToggleSave={onToggleSavePlaylist}
                            onShare={onSharePlaylist}
                          />
                        </div>
                        <div className="pl-title">{pl.title}</div>
                        <div className="pl-sub">{pl.totalCount || 0} треков</div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
});
