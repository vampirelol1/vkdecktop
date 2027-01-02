import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { DEFAULT_SETTINGS, EQ_PRESETS } from '../shared/defaults';
import type {
  AppPage,
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  AuthState,
  AutoThemeMode,
  CustomPlaylist,
  DiscordStatus,
  EqSettings,
  FckCensorSettings,
  FckCensorState,
  ManualOverride,
  PinnedPlaylistItem,
  SettingsPatch,
  SleepTimerMode,
  ThemeInfo,
  VisualizerMode,
  VkArtistProfile,
  VkArtistSummary,
  VkCatalogSubmix,
  VkLyricsResult,
  VkMixCategory,
  VkPlaylist,
  VkCatalogRecommendedPlaylist,
  VkTrack,
  WaveConfig,
} from '../shared/types';
import { ArtistLinks } from './components/ArtistLinks';
import { ArtistPage, type ArtistSubview } from './components/ArtistPage';
import { AudioVisualizer } from './components/AudioVisualizer';
import { EqualizerModal } from './components/EqualizerModal';
import { FocusNowPlaying } from './components/FocusNowPlaying';
import { HomePage, SmartCarousel, TiltedCollage } from './components/HomePage';
import {
  M3Button,
  M3ListGroup,
  M3SectionHeader,
  M3SegmentedButtons,
  M3SwitchBanner,
  M3SwitchRow,
} from './components/M3Controls';
import { SettingsPage, type SettingsCategory } from './components/SettingsPage';
import { VkGarland } from './components/VkGarland';
import {
  IconBarChart,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconDiscord,
  IconDownload,
  IconFolder,
  IconFolderPlus,
  IconHeart,
  IconHeartFilled,
  IconHistory,
  IconHome,
  IconLogOut,
  IconLyrics,
  IconMaximize,
  IconMiniPlayer,
  IconMoon,
  IconMusic,
  IconMute,
  IconNext,
  IconPalette,
  IconPause,
  IconPin,
  IconPlay,
  IconPlaylists,
  IconPrev,
  IconQueue,
  IconRefresh,
  IconRepeat,
  IconSearch,
  IconSettings,
  IconShield,
  IconShuffle,
  IconSliders,
  IconSnippet,
  IconThumbDown,
  IconTrackNote,
  IconTrash,
  IconUpload,
  IconVolume,
} from './components/Icons';
import { LoginScreen } from './components/LoginScreen';
import { MiniPlayer } from './components/MiniPlayer';
import { NowPlayingDrawer, type DrawerTab } from './components/NowPlayingDrawer';
import { OverrideModal } from './components/OverrideModal';
import { PlayerSeekRow } from './components/PlayerSeekRow';
import { PlaylistCoverOverlay } from './components/PlaylistCoverOverlay';
import { RecommendationsSettingsPage } from './components/RecommendationsSettingsPage';
import { SmoothCover } from './components/SmoothCover';
import { SnippetModal } from './components/SnippetModal';
import { EMPTY_STATS, StatsPage, type ListeningStats, type PlayLogEntry } from './components/StatsPage';
import { TrackContextMenu, type ContextMenuState } from './components/TrackContextMenu';
import { TrackInfoModal } from './components/TrackInfoModal';
import { TrackList } from './components/TrackList';
import { TooltipLayer } from './components/TooltipLayer';
import { WaveSettingsModal, describeMixSettings } from './components/WaveSettingsModal';
import { useAudioEngine } from './player/useAudioEngine';
import { extractCoverPalette } from './utils/coverColor';
import { prefetchQueueCovers, preloadCover } from './utils/coverCache';
import { buildLibraryIndex, findLibraryMatch, isTrackInLibrary } from './utils/libraryMatch';
import { getAlternateLayoutQuery } from './utils/layoutFix';
import {
  findActiveLyricIndex,
  getSavedLyricOffset,
} from './utils/lyricsHelper';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 МБ';
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} МБ`;
}

function resolveShellTheme(themeId: string): 'dark' | 'graphite' | 'midnight' | 'aurora' | 'light' {
  if (themeId === 'vkx-graphite' || themeId === 'vkx-amoled') return 'graphite';
  if (themeId === 'vkx-midnight') return 'midnight';
  if (themeId === 'vkx-aurora') return 'aurora';
  if (themeId === 'vkx-light' || themeId === 'vkx-paper') return 'light';
  return 'dark';
}

const ACCENT_PRESETS = ['#3f8ae0', '#5894f0', '#7c6cf0', '#ec4899', '#e5534b', '#3fb950', '#f0883e'];
const HISTORY_KEY = 'vkx_history';
const SEARCH_HISTORY_KEY = 'vkx_search_history';
const STATS_KEY = 'vkx_stats';
const CUSTOM_PLAYLISTS_KEY = 'vkx_custom_playlists';
const DISLIKED_KEY = 'vexa_disliked_tracks';
const DISLIKED_META_KEY = 'vexa_disliked_meta';
const MY_TRACKS_CACHE_KEY = 'vexa_my_tracks_cache_v1';
const ALBUM_GENRES_CACHE_KEY = 'vexa_album_genres_v2';

function readCachedAlbumGenres(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(ALBUM_GENRES_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, string[]>;
  } catch {
    return {};
  }
}

function writeCachedAlbumGenres(map: Record<string, string[]>): void {
  try {
    localStorage.setItem(ALBUM_GENRES_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

function primaryArtistKey(artist: string): string {
  return (artist || '').split(/\s*(?:,|&|feat\.?|ft\.?|×)\s*/i)[0]?.trim().toLowerCase() ?? '';
}

function readCachedMyTracks(ownerId?: number | null): VkTrack[] {
  try {
    const raw = localStorage.getItem(MY_TRACKS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { ownerId?: number | null; tracks?: unknown };
    if (!Array.isArray(parsed.tracks) || parsed.tracks.length === 0) return [];
    if (ownerId && parsed.ownerId && parsed.ownerId !== ownerId) return [];
    return parsed.tracks as VkTrack[];
  } catch {
    return [];
  }
}

function writeCachedMyTracks(ownerId: number | null | undefined, tracks: VkTrack[]): void {
  if (!ownerId || tracks.length === 0) return;
  if (tracks.length > 3500) return;
  try {
    // Strip transient stream URLs so the cache stays compact and fast to parse
    const compact = tracks.map(({ url: _u, ...rest }) => {
      void _u;
      return rest;
    });
    localStorage.setItem(MY_TRACKS_CACHE_KEY, JSON.stringify({ ownerId, tracks: compact }));
  } catch {
    // Ignore quota errors
  }
}

type DislikedMetaMap = Record<string, { title: string; artist: string }>;
type SearchTab = 'all' | 'tracks' | 'lyrics' | 'artists' | 'collections';
type CatalogBlockView = {
  id: string;
  title: string;
  subtitle?: string;
  sectionId?: string;
  dataType: 'audios' | 'playlists' | 'recommended_playlists';
  layout?: string;
  tracks: VkTrack[];
  playlists: VkPlaylist[];
  recommendedPlaylists: VkCatalogRecommendedPlaylist[];
};
type NavSnapshot = {
  page: AppPage;
  playlist: VkPlaylist | null;
  customPlId: string | null;
  artist: { name: string; id?: string } | null;
  artistSubview: ArtistSubview;
  searchTab: SearchTab;
  catalogBlock: CatalogBlockView | null;
};

function formatHoursShort(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  if (mins < 60) return `${mins} мин`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${h} ч ${rem} мин`;
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface Toast {
  id: number;
  kind: 'ok' | 'err' | 'info';
  text: string;
}

type SortMode = 'default' | 'date' | 'title' | 'artist' | 'year' | 'replaced';

const SORT_OPTIONS: Array<{ value: SortMode; label: string }> = [
  { value: 'default', label: 'по умолчанию' },
  { value: 'date', label: 'по дате добавления' },
  { value: 'title', label: 'по названию' },
  { value: 'artist', label: 'по исполнителю' },
  { value: 'year', label: 'по году' },
  { value: 'replaced', label: 'только FckCensor ⇄' },
];

const artistProfileCache = new Map<string, { data: VkArtistProfile; ts: number }>();
const ARTIST_CACHE_TTL_MS = 5 * 60_000;

function VkSortDropdown({
  value,
  onChange,
}: {
  value: SortMode;
  onChange: (next: SortMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: globalThis.MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const activeLabel = SORT_OPTIONS.find((o) => o.value === value)?.label ?? 'по умолчанию';
  return (
    <div className="vk-sort-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`vk-sort-trigger ${open ? 'open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{activeLabel}</span>
        <span className="vk-sort-caret" aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div className="vk-sort-menu" role="listbox">
          {SORT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={opt.value === value}
              className={`vk-sort-opt ${opt.value === value ? 'active' : ''}`}
              onClick={() => {
                onChange(opt.value);
                setOpen(false);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface ActiveMixSession {
  mixId: string;
  entityId?: string;
  title?: string;
  settings?: Record<string, string[]>;
  waveConfig?: WaveConfig;
}

const MIX_SETTINGS_KEY = 'vexa_vk_mix_v1';
const ACTIVE_MIX_SESSION_KEY = 'vexa_active_mix_session_v1';
const PINNED_PLAYLISTS_KEY = 'vexa_pinned_playlists_v1';
const PLAY_LOG_KEY = 'vexa_play_log_v1';

export function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const settingsRef = useRef<AppSettings | null>(null);
  useEffect(() => { settingsRef.current = settings; }, [settings]);
  const [pinnedPlaylists, setPinnedPlaylists] = useState<PinnedPlaylistItem[]>(() => {
    const raw = readJsonStorage<PinnedPlaylistItem[]>(PINNED_PLAYLISTS_KEY, []);
    return Array.isArray(raw) ? raw.slice(0, 6) : [];
  });
  const [playLog, setPlayLog] = useState<PlayLogEntry[]>(() => {
    const raw = readJsonStorage<PlayLogEntry[]>(PLAY_LOG_KEY, []);
    return Array.isArray(raw) ? raw.slice(-2000) : [];
  });
  const [themes, setThemes] = useState<ThemeInfo[]>([]);
  const [auth, setAuth] = useState<AuthState>({ authenticated: false, loading: true, user: null, profile: 'kate' });
  const [page, setPage] = useState<AppPage>('home');
  const [maximized, setMaximized] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [miniMode, setMiniMode] = useState(false);
  const [mixTitle, setMixTitle] = useState('Настроить VK Микс');
  const [mixCategories, setMixCategories] = useState<VkMixCategory[]>([]);
  const [mixSettings, setMixSettings] = useState<Record<string, string[]>>(() =>
    readJsonStorage<Record<string, string[]>>(MIX_SETTINGS_KEY, {})
  );
  const [activeMixSession, setActiveMixSession] = useState<ActiveMixSession | null>(() =>
    readJsonStorage<ActiveMixSession | null>(ACTIVE_MIX_SESSION_KEY, null)
  );
  const [waveLoading, setWaveLoading] = useState(false);
  const [waveModalOpen, setWaveModalOpen] = useState(false);
  const activeMixRef = useRef<ActiveMixSession | null>(activeMixSession);
  const mixTopUpInFlightRef = useRef(false);
  const mixTopUpBlockedAtIdxRef = useRef<number>(-1);
  const engineQueueKeysRef = useRef<string[]>([]);
  const waveReqIdRef = useRef(0);
  useEffect(() => {
    activeMixRef.current = activeMixSession;
    try {
      if (activeMixSession) {
        localStorage.setItem(ACTIVE_MIX_SESSION_KEY, JSON.stringify(activeMixSession));
      } else {
        localStorage.removeItem(ACTIVE_MIX_SESSION_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [activeMixSession]);
  const [coverPalette, setCoverPalette] = useState<[string, string, string, string] | null>(null);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory>('root');
  const [myQuickChip, setMyQuickChip] = useState<string>('all');
  const [albumGenresMap, setAlbumGenresMap] = useState<Record<string, string[]>>(() => readCachedAlbumGenres());
  const albumGenresMapRef = useRef<Record<string, string[]>>(albumGenresMap);
  albumGenresMapRef.current = albumGenresMap;
  const albumGenresInFlightRef = useRef(false);
  const albumGenresAttemptedRef = useRef<Set<string>>(new Set());
  const genresResolvedCountRef = useRef(0);
  const mixServedKeysRef = useRef<Set<string>>(new Set());
  const autoplayPrefetchInFlightRef = useRef(false);
  const autoplayPrefetchSeedRef = useRef('');
  const [snippetTrack, setSnippetTrack] = useState<VkTrack | null>(null);
  const [liveSearchOpen, setLiveSearchOpen] = useState(false);
  const [liveSearchLoading, setLiveSearchLoading] = useState(false);
  const [liveArtists, setLiveArtists] = useState<VkArtistSummary[]>([]);
  const [liveTracks, setLiveTracks] = useState<VkTrack[]>([]);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const liveSearchWrapRef = useRef<HTMLDivElement | null>(null);
  const liveSearchReqRef = useRef(0);
  const lastBroadcastKeyRef = useRef<string | null>(null);
  const [stats, setStats] = useState<ListeningStats>(() => {
    const saved = readJsonStorage<Partial<ListeningStats> | null>(STATS_KEY, null);
    if (
      !saved ||
      !Array.isArray(saved.hours) ||
      saved.hours.length !== 24 ||
      !saved.tracks ||
      typeof saved.tracks !== 'object' ||
      !saved.artists ||
      typeof saved.artists !== 'object'
    ) {
      return EMPTY_STATS;
    }
    return {
      ...EMPTY_STATS,
      ...saved,
      hours: saved.hours,
      tracks: saved.tracks,
      artists: saved.artists,
    };
  });
  const [lyrics, setLyrics] = useState<VkLyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricOffsetMs, setLyricOffsetMs] = useState(0);

  // Artist Card state
  const [activeArtist, setActiveArtist] = useState<{ name: string; id?: string } | null>(null);
  const [artistProfile, setArtistProfile] = useState<VkArtistProfile | null>(null);
  const [artistLoading, setArtistLoading] = useState(false);
  const [artistStack, setArtistStack] = useState<Array<{ name: string; id?: string; subview?: ArtistSubview }>>([]);
  const [artistSubview, setArtistSubview] = useState<ArtistSubview>('main');
  const [artistReturnPage, setArtistReturnPage] = useState<AppPage>('home');
  const activeArtistRef = useRef<{ name: string; id?: string } | null>(null);
  const activePlaylistRef = useRef<VkPlaylist | null>(null);

  // Disliked tracks (persistent exclusion from VK Mix & similar lists)
  const [dislikedKeys, setDislikedKeys] = useState<Set<string>>(() => {
    const arr = readJsonStorage<string[]>(DISLIKED_KEY, []);
    return new Set(Array.isArray(arr) ? arr : []);
  });
  const [dislikedMeta, setDislikedMeta] = useState<DislikedMetaMap>(() =>
    readJsonStorage<DislikedMetaMap>(DISLIKED_META_KEY, {})
  );
  const dislikedKeysRef = useRef<Set<string>>(dislikedKeys);
  useEffect(() => {
    dislikedKeysRef.current = dislikedKeys;
  }, [dislikedKeys]);

  // Navigation history (Mouse4/Mouse5 + playlist Back return page + Home scroll restore)
  const [playlistReturnPage, setPlaylistReturnPage] = useState<AppPage>('playlists');
  const homeScrollTopRef = useRef(0);
  const prevPageRef = useRef<AppPage>(page);
  const navBackRef = useRef<NavSnapshot[]>([]);
  const navForwardRef = useRef<NavSnapshot[]>([]);
  const lastNavSnapshotRef = useRef<NavSnapshot | null>(null);
  const isNavRestoringRef = useRef(false);

  // Misc UI polish states
  const [showCustomCss, setShowCustomCss] = useState(false);
  const [volHover, setVolHover] = useState<{ ratio: number; pct: number } | null>(null);
  const [volDragging, setVolDragging] = useState(false);
  const [volWheelTip, setVolWheelTip] = useState(false);
  const volSliderRef = useRef<HTMLInputElement | null>(null);
  const volTipTimerRef = useRef<number | null>(null);
  const [playlistFilterText, setPlaylistFilterText] = useState('');
  const [playlistSortMode, setPlaylistSortMode] = useState<SortMode>('default');
  const [searchArtists, setSearchArtists] = useState<VkArtistSummary[]>([]);
  const [searchAlbums, setSearchAlbums] = useState<VkPlaylist[]>([]);
  const [searchPlaylists, setSearchPlaylists] = useState<VkPlaylist[]>([]);
  const [searchCollectionsLoading, setSearchCollectionsLoading] = useState(false);
  const [searchTab, setSearchTab] = useState<SearchTab>('all');
  const [searchLyricsTracks, setSearchLyricsTracks] = useState<VkTrack[]>([]);
  const [searchLyricsOffset, setSearchLyricsOffset] = useState(0);
  const [searchLyricsHasMore, setSearchLyricsHasMore] = useState(false);
  const [searchLyricsLoading, setSearchLyricsLoading] = useState(false);
  const [searchLayoutHint, setSearchLayoutHint] = useState<{
    original: string;
    corrected: string;
    autoApplied: boolean;
  } | null>(null);

  // Custom local playlists state
  const [customPlaylists, setCustomPlaylists] = useState<CustomPlaylist[]>(() =>
    readJsonStorage<CustomPlaylist[]>(CUSTOM_PLAYLISTS_KEY, [])
  );
  const [activeCustomPlId, setActiveCustomPlId] = useState<string | null>(null);
  const [newPlName, setNewPlName] = useState('');
  const [showNewPlForm, setShowNewPlForm] = useState(false);

  // Drag & Drop import state
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const stageRef = useRef<HTMLElement | null>(null);
  const artistReqIdRef = useRef(0);
  const playlistReqIdRef = useRef(0);
  const lyricsReqIdRef = useRef(0);
  const searchReqIdRef = useRef(0);
  const submittedSearchQueryRef = useRef('');
  const authEpochRef = useRef(0);
  const eqTimerRef = useRef<number | null>(null);
  const sidebarTimerRef = useRef<number | null>(null);
  const crossfadeTimerRef = useRef<number | null>(null);
  const [downloadingKeys, setDownloadingKeys] = useState<Set<string>>(() => new Set());
  const [infoTrack, setInfoTrack] = useState<VkTrack | null>(null);
  const [downloadsFilter, setDownloadsFilter] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');
  const [editingPlId, setEditingPlId] = useState<string | null>(null);
  const [editingPlTitle, setEditingPlTitle] = useState('');

  // Library state
  const [myTracks, setMyTracks] = useState<VkTrack[]>([]);
  const myTracksRef = useRef<VkTrack[]>(myTracks);
  const authUserIdRef = useRef<number | null>(auth.user?.id ?? null);
  const warmedTopCoversRef = useRef<string>('');
  useEffect(() => { myTracksRef.current = myTracks; }, [myTracks]);
  useEffect(() => { authUserIdRef.current = auth.user?.id ?? null; }, [auth.user?.id]);
  const [myOffset, setMyOffset] = useState(0);
  const [myHasMore, setMyHasMore] = useState(false);
  const [myLoading, setMyLoading] = useState(false);
  const [myError, setMyError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('default');

  const [playlists, setPlaylists] = useState<VkPlaylist[]>([]);
  const [playingPlaylistKey, setPlayingPlaylistKey] = useState<string | null>(null);
  const [activePlaylist, setActivePlaylist] = useState<VkPlaylist | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<VkTrack[]>([]);
  const [playlistOffset, setPlaylistOffset] = useState(0);
  const [playlistHasMore, setPlaylistHasMore] = useState(false);
  const [playlistLoading, setPlaylistLoading] = useState(false);

  const [recoms, setRecoms] = useState<VkTrack[]>([]);
  const [recomsOffset, setRecomsOffset] = useState(0);
  const [recomsHasMore, setRecomsHasMore] = useState(false);
  const [recomsLoading, setRecomsLoading] = useState(false);

  const [popular, setPopular] = useState<VkTrack[]>([]);
  const [popularOffset, setPopularOffset] = useState(0);
  const [popularHasMore, setPopularHasMore] = useState(false);
  const [popularLoading, setPopularLoading] = useState(false);

  const [activeCatalogBlock, setActiveCatalogBlock] = useState<CatalogBlockView | null>(null);
  const [catalogBlockLoading, setCatalogBlockLoading] = useState(false);
  const [catalogBlockFilter, setCatalogBlockFilter] = useState('');
  const catalogBlockReqRef = useRef(0);

  const [downloads, setDownloads] = useState<VkTrack[]>([]);
  const [history, setHistory] = useState<VkTrack[]>(() => readJsonStorage<VkTrack[]>(HISTORY_KEY, []));
  const [searchHistory, setSearchHistory] = useState<string[]>(() =>
    readJsonStorage<string[]>(SEARCH_HISTORY_KEY, [])
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<VkTrack[]>([]);
  const [searchOffset, setSearchOffset] = useState(0);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);

  // Batch download state
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number; ok: number } | null>(null);
  const batchCancelRef = useRef(false);

  // Drawers, Modals & Popovers
  const [drawerTab, setDrawerTab] = useState<DrawerTab>(null);
  const [overrideTarget, setOverrideTarget] = useState<VkTrack | null>(null);
  const [eqOpen, setEqOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toastIdRef = useRef(1);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const sleepWrapRef = useRef<HTMLDivElement | null>(null);
  const volTimerRef = useRef<number | null>(null);

  // FckCensor state
  const [fck, setFck] = useState<FckCensorState | null>(null);
  const [overrides, setOverrides] = useState<ManualOverride[]>([]);
  const [fckUpdating, setFckUpdating] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');

  // Discord RPC state
  const [discord, setDiscord] = useState<DiscordStatus>({ state: 'disabled' });
  const [clientIdDraft, setClientIdDraft] = useState('');
  const [cssDraft, setCssDraft] = useState('');

  // App Auto-Updater state
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [updateState, setUpdateState] = useState<
    'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'installing' | 'error'
  >('idle');
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const startupUpdateCheckedRef = useRef(false);

  const pushToast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const persistVolume = useCallback((vol: number) => {
    if (volTimerRef.current !== null) window.clearTimeout(volTimerRef.current);
    volTimerRef.current = window.setTimeout(() => {
      volTimerRef.current = null;
      void window.vkDesktop.updateSettings({ volume: vol });
    }, 300);
  }, []);

  const recordHistory = useCallback((track: VkTrack) => {
    setHistory((prev) => {
      const next = [track, ...prev.filter((t) => t.key !== track.key)].slice(0, 100);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
    setStats((prev) => {
      const existingTrack = prev.tracks[track.key];
      const primaryArtist = track.artist.split(/\s*(?:,|&|feat\.?|ft\.?)\s*/i)[0]?.trim() || track.artist;
      const existingArtist = prev.artists[primaryArtist];
      const next: ListeningStats = {
        ...prev,
        totalPlays: prev.totalPlays + 1,
        replacedPlays: prev.replacedPlays + (track.isReplaced ? 1 : 0),
        tracks: {
          ...prev.tracks,
          [track.key]: {
            track,
            count: (existingTrack?.count ?? 0) + 1,
            seconds: existingTrack?.seconds ?? 0,
          },
        },
        artists: {
          ...prev.artists,
          [primaryArtist]: {
            name: primaryArtist,
            count: (existingArtist?.count ?? 0) + 1,
            seconds: existingArtist?.seconds ?? 0,
          },
        },
      };
      try {
        localStorage.setItem(STATS_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
    setPlayLog((prev) => {
      const next = [...prev, { ts: Date.now(), track, seconds: Math.max(0, Math.round(track.duration || 0)) }].slice(-2000);
      try {
        localStorage.setItem(PLAY_LOG_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota
      }
      return next;
    });
  }, []);

  const togglePinPlaylist = useCallback((item: PinnedPlaylistItem) => {
    setPinnedPlaylists((prev) => {
      const exists = prev.some((p) => p.key === item.key);
      const next = exists
        ? prev.filter((p) => p.key !== item.key)
        : [item, ...prev].slice(0, 6);
      try {
        localStorage.setItem(PINNED_PLAYLISTS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      pushToast(exists ? 'Откреплено из бокового меню' : 'Закреплено в боковом меню', 'info');
      return next;
    });
  }, [pushToast]);

  const isPlaylistPinned = useCallback(
    (key: string) => pinnedPlaylists.some((p) => p.key === key),
    [pinnedPlaylists]
  );

  const handleBulkAddToQueue = useCallback((tracks: VkTrack[]) => {
    engine.appendToQueue(tracks);
    pushToast(`Добавлено в очередь: ${tracks.length}`, 'ok');
  }, [pushToast]);

  const handleBulkAddToCustomPlaylist = useCallback((plId: string, tracks: VkTrack[]) => {
    saveCustomPlaylists(
      customPlaylists.map((p) => {
        if (p.id !== plId) return p;
        const existing = new Set(p.tracks.map((t) => t.key));
        const fresh = tracks.filter((t) => !existing.has(t.key));
        return { ...p, tracks: [...p.tracks, ...fresh] };
      })
    );
    pushToast(`Добавлено в подборку: ${tracks.length}`, 'ok');
  }, [customPlaylists, pushToast]);

  const handleBulkAddToVkPlaylist = useCallback(async (pl: VkPlaylist, tracks: VkTrack[]) => {
    let ok = 0;
    for (const tr of tracks.slice(0, 30)) {
      const res = await window.vkDesktop.addToVkPlaylist(pl.playlistId, pl.ownerId, tr);
      if (res.ok) ok += 1;
    }
    pushToast(`Добавлено в «${pl.title}»: ${ok} из ${Math.min(30, tracks.length)}`, ok > 0 ? 'ok' : 'err');
    if (ok > 0) void loadPlaylists();
  }, [pushToast]);

  const handleBulkAddOrDelete = useCallback(async (tracks: VkTrack[], mode: 'library' | 'external' | 'offline') => {
    let ok = 0;
    for (const tr of tracks.slice(0, 40)) {
      await handleAddOrDelete(tr, mode);
      ok += 1;
    }
    if (ok > 0) pushToast(`Обработано треков: ${ok}`, 'ok');
  }, []);

  const saveSearchQuery = useCallback((query: string) => {
    const q = query.trim();
    if (!q) return;
    setSearchHistory((prev) => {
      const next = [q, ...prev.filter((item) => item.toLowerCase() !== q.toLowerCase())].slice(0, 8);
      try {
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  }, []);

  const handleAutoWave = useCallback(async (lastTrack: VkTrack): Promise<VkTrack[]> => {
    const curMix = activeMixRef.current;
    const disliked = dislikedKeysRef.current;
    const excludeSet = new Set<string>([
      ...engineQueueKeysRef.current.slice(-100),
      ...Array.from(mixServedKeysRef.current).slice(-220),
      ...history.slice(0, 60).map((t) => t.key),
      ...Array.from(disliked).slice(-120),
    ]);
    const excludeKeys = Array.from(excludeSet).slice(-260);
    if (curMix) {
      const res = curMix.waveConfig
        ? await window.vkDesktop.getWaveTracks(curMix.waveConfig, excludeKeys)
        : await window.vkDesktop.getStreamMixAudios(curMix.settings, 10, {
            mixId: curMix.mixId,
            entityId: curMix.entityId,
            excludeKeys,
          });
      const fresh = res.tracks.filter((t) => !disliked.has(t.key) && !excludeSet.has(t.key));
      fresh.forEach((t) => mixServedKeysRef.current.add(t.key));
      if (mixServedKeysRef.current.size > 350) {
        mixServedKeysRef.current = new Set(Array.from(mixServedKeysRef.current).slice(-260));
      }
      return fresh;
    }
    // #1 Autoplay similar tracks when queue ends (Spotify/Apple Music style)
    if (
      settingsRef.current?.autoplaySimilar === false ||
      !lastTrack ||
      lastTrack.isRadio ||
      lastTrack.localPath
    ) {
      return [];
    }
    excludeSet.add(lastTrack.key);
    let res = await window.vkDesktop.getSimilarTracks(lastTrack.key);
    let fresh = res.tracks.filter((t) => !excludeSet.has(t.key) && !disliked.has(t.key)).slice(0, 15);
    if (fresh.length === 0) {
      res = await window.vkDesktop.getRecommendations(Math.floor(Math.random() * 60));
      fresh = res.tracks.filter((t) => !excludeSet.has(t.key) && !disliked.has(t.key)).slice(0, 15);
    }
    if (fresh.length > 0) {
      fresh.forEach((t) => mixServedKeysRef.current.add(t.key));
      pushToast(`∞ Автопродолжение: +${fresh.length} похожих треков`, 'info');
    }
    return fresh;
  }, [history, pushToast]);

  const currentEq: EqSettings = settings?.equalizer ?? DEFAULT_SETTINGS.equalizer;
  const visualizerEnabled = settings?.visualizer !== false;
  const visualizerMode: VisualizerMode = settings?.visualizerMode ?? 'bars';
  const markReplaced = fck?.settings.markReplaced !== false;
  const engine = useAudioEngine(
    settings?.volume,
    currentEq,
    persistVolume,
    recordHistory,
    settings?.crossfadeSec ?? 0,
    handleAutoWave,
    Boolean(activeMixSession) || settings?.autoplaySimilar !== false,
    Boolean(settings?.normalizeVolume),
    focusOpen || drawerTab === 'lyrics'
  );

  useEffect(() => {
    engineQueueKeysRef.current = engine.state.queue.map((t) => t.key);
  }, [engine.state.queue]);

  // Proactive infinite VK Mix top-up: keep at least 12 upcoming tracks buffered (up to 120 in queue)
  useEffect(() => {
    if (!activeMixSession || !auth.authenticated) return;
    const remaining = engine.state.queue.length - 1 - engine.state.currentIndex;
    if (engine.state.queue.length === 0 || engine.state.queue.length >= 120 || remaining >= 12) return;
    if (mixTopUpInFlightRef.current) return;
    if (mixTopUpBlockedAtIdxRef.current === engine.state.currentIndex) return;

    const reqId = waveReqIdRef.current;
    const curIdx = engine.state.currentIndex;
    const mixKey = `${activeMixSession.mixId}:${activeMixSession.entityId || ''}:${activeMixSession.title || ''}`;
    const excludeKeys = Array.from(
      new Set([
        ...engine.state.queue.map((t) => t.key).slice(-100),
        ...Array.from(mixServedKeysRef.current).slice(-220),
        ...history.slice(0, 60).map((t) => t.key),
        ...Array.from(dislikedKeysRef.current).slice(-120),
      ])
    ).slice(-260);
    mixTopUpInFlightRef.current = true;
    const fetchPromise = activeMixSession.waveConfig
      ? window.vkDesktop.getWaveTracks(activeMixSession.waveConfig, excludeKeys)
      : window.vkDesktop.getStreamMixAudios(activeMixSession.settings, 12, {
          mixId: activeMixSession.mixId,
          entityId: activeMixSession.entityId,
          excludeKeys,
        });
    void fetchPromise
      .then((res) => {
        const cur = activeMixRef.current;
        const curKey = cur ? `${cur.mixId}:${cur.entityId || ''}:${cur.title || ''}` : '';
        if (waveReqIdRef.current !== reqId || curKey !== mixKey) return;
        const fresh = res.tracks.filter((t) => !dislikedKeysRef.current.has(t.key));
        if (fresh.length > 0) {
          fresh.forEach((t) => mixServedKeysRef.current.add(t.key));
          mixTopUpBlockedAtIdxRef.current = -1;
          engine.appendToQueue(fresh);
        } else {
          mixTopUpBlockedAtIdxRef.current = curIdx;
        }
      })
      .catch(() => {
        mixTopUpBlockedAtIdxRef.current = curIdx;
      })
      .finally(() => {
        mixTopUpInFlightRef.current = false;
      });
  }, [
    activeMixSession,
    auth.authenticated,
    history,
    engine.state.queue.length,
    engine.state.currentIndex,
    engine.appendToQueue,
  ]);

  // Proactive autoplay similar prefetch before reaching the final track
  useEffect(() => {
    if (activeMixSession || !auth.authenticated) return;
    if (settings?.autoplaySimilar === false) return;
    if (engine.state.repeat === 'all' || engine.state.repeat === 'one') return;
    const queue = engine.state.queue;
    if (queue.length === 0 || queue.length >= 120) return;
    const remaining = queue.length - 1 - engine.state.currentIndex;
    if (remaining > 2) return;
    const lastTrack = queue[queue.length - 1];
    if (!lastTrack || lastTrack.isRadio || lastTrack.localPath) return;
    const seed = `${lastTrack.key}:${queue.length}`;
    if (autoplayPrefetchInFlightRef.current || autoplayPrefetchSeedRef.current === seed) return;
    autoplayPrefetchInFlightRef.current = true;
    autoplayPrefetchSeedRef.current = seed;
    void handleAutoWave(lastTrack)
      .then((fresh) => {
        if (fresh.length > 0) {
          engine.appendToQueue(fresh);
        }
      })
      .catch(() => {
        // Ignore transient prefetch failure
      })
      .finally(() => {
        autoplayPrefetchInFlightRef.current = false;
      });
  }, [
    activeMixSession,
    auth.authenticated,
    settings?.autoplaySimilar,
    engine.state.repeat,
    engine.state.queue,
    engine.state.currentIndex,
    engine.appendToQueue,
    handleAutoWave,
  ]);

  // Initial load & listeners
  useEffect(() => {
    void window.vkDesktop.getSettings().then((s) => {
      setSettings(s);
      setCssDraft(s.customCss || '');
      setClientIdDraft(s.discordRpc.clientId || '');
    });
    void window.vkDesktop.listThemes().then(setThemes);
    void window.vkDesktop.getAuth().then(setAuth);
    void window.vkDesktop.isMaximized().then(setMaximized);
    void window.vkDesktop.isAlwaysOnTop().then(setPinned);
    void window.vkDesktop.listDownloadedTracks().then(setDownloads);
    void window.vkDesktop.fckGetState().then((f) => {
      setFck(f);
      setTokenDraft(f.settings.yandexToken || '');
    });
    void window.vkDesktop.fckListOverrides().then(setOverrides);
    void window.vkDesktop.getDiscordStatus().then(setDiscord);

    const offSettings = window.vkDesktop.onSettingsChange(setSettings);
    const offAuth = window.vkDesktop.onAuthChange(setAuth);
    const offMax = window.vkDesktop.onMaximizedChange(setMaximized);
    const offFck = window.vkDesktop.onFckStateChange(setFck);
    const offDiscord = window.vkDesktop.onDiscordStatus(setDiscord);

    return () => {
      if (volTimerRef.current !== null) window.clearTimeout(volTimerRef.current);
      if (volTipTimerRef.current !== null) window.clearTimeout(volTipTimerRef.current);
      if (eqTimerRef.current !== null) window.clearTimeout(eqTimerRef.current);
      if (crossfadeTimerRef.current !== null) window.clearTimeout(crossfadeTimerRef.current);
      offSettings();
      offAuth();
      offMax();
      offFck();
      offDiscord();
    };
  }, []);

  // Close sleep timer popover on outside click
  useEffect(() => {
    if (!sleepMenuOpen) return;
    const onDown = (e: globalThis.MouseEvent) => {
      if (sleepWrapRef.current && !sleepWrapRef.current.contains(e.target as Node)) {
        setSleepMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [sleepMenuOpen]);

  // Theme + Dynamic Cover Accent + Custom CSS sync
  useEffect(() => {
    if (!settings) return;
    document.documentElement.setAttribute('data-theme', resolveShellTheme(settings.activeTheme));
    document.documentElement.setAttribute(
      'data-theme-variant',
      settings.activeTheme === 'vkx-paper' ? 'paper' : ''
    );
    const effectiveAccent = settings.accentColor || '#3f8ae0';
    document.documentElement.style.setProperty('--accent', effectiveAccent);
    let styleEl = document.getElementById('vkx-custom-css') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'vkx-custom-css';
      document.head.appendChild(styleEl);
    }
    const ext = themes.find((t) => t.id === settings.activeTheme && !t.builtIn);
    styleEl.textContent = [ext?.css || '', settings.customCss || ''].filter(Boolean).join('\n');
  }, [settings, themes]);

  // Automatic theme switching (System Windows 11 Light/Dark or Day/Night schedule)
  useEffect(() => {
    if (!settings || themes.length === 0) return;
    const mode = settings.autoThemeMode || 'off';
    if (mode === 'off') return;

    const lightId = settings.autoThemeLight || 'vkx-light';
    const darkId = settings.autoThemeDark || 'vkx-dark';
    const dayHour = typeof settings.autoThemeDayHour === 'number' ? settings.autoThemeDayHour : 7;
    const nightHour = typeof settings.autoThemeNightHour === 'number' ? settings.autoThemeNightHour : 21;

    const pickTarget = (isDark: boolean): string | null => {
      const want = isDark ? darkId : lightId;
      return themes.some((t) => t.id === want) ? want : null;
    };

    const applyIfNeeded = (isDark: boolean) => {
      const target = pickTarget(isDark);
      if (target && target !== settings.activeTheme) {
        void window.vkDesktop.updateSettings({ activeTheme: target }).then(setSettings);
      }
    };

    if (mode === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      applyIfNeeded(mq.matches);
      const onChange = (ev: MediaQueryListEvent) => applyIfNeeded(ev.matches);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }

    if (mode === 'schedule') {
      const checkSchedule = () => {
        const h = new Date().getHours();
        const isDay =
          dayHour < nightHour ? h >= dayHour && h < nightHour : h >= dayHour || h < nightHour;
        applyIfNeeded(!isDay);
      };
      checkSchedule();
      const id = window.setInterval(checkSchedule, 30_000);
      return () => window.clearInterval(id);
    }
  }, [
    settings?.autoThemeMode,
    settings?.autoThemeLight,
    settings?.autoThemeDark,
    settings?.autoThemeDayHour,
    settings?.autoThemeNightHour,
    settings?.activeTheme,
    themes,
  ]);

  // Extract 4-color gradient mesh palette only when fullscreen player is open
  useEffect(() => {
    const thumbOrCover = engine.state.currentTrack?.thumbUrl || engine.state.currentTrack?.coverUrl || '';
    if (!thumbOrCover) {
      setCoverPalette(null);
      return;
    }
    if (!focusOpen) return;
    let cancelled = false;
    void extractCoverPalette(thumbOrCover).then((pal) => {
      if (!cancelled && pal) setCoverPalette(pal);
    });
    return () => { cancelled = true; };
  }, [focusOpen, engine.state.currentTrack?.thumbUrl, engine.state.currentTrack?.coverUrl]);

  // Close live search popup automatically when switching pages
  useEffect(() => {
    setLiveSearchOpen(false);
  }, [page]);

  // #4 VK Music Status Broadcast (audio.setBroadcast)
  useEffect(() => {
    const enabled = Boolean(settings?.broadcastStatus);
    const tr = engine.state.currentTrack;
    const shouldBroadcast =
      enabled &&
      auth.authenticated &&
      engine.state.isPlaying &&
      Boolean(tr && !tr.localPath && !tr.isRadio);

    if (shouldBroadcast && tr) {
      if (lastBroadcastKeyRef.current !== tr.key) {
        lastBroadcastKeyRef.current = tr.key;
        void window.vkDesktop.setBroadcast(tr.key);
      }
    } else if (lastBroadcastKeyRef.current !== null) {
      lastBroadcastKeyRef.current = null;
      if (auth.authenticated) {
        void window.vkDesktop.setBroadcast(null);
      }
    }
  }, [
    settings?.broadcastStatus,
    auth.authenticated,
    engine.state.currentTrack?.key,
    engine.state.isPlaying,
  ]);

  // #9 Instant Live Search dropdown (debounced 260ms)
  useEffect(() => {
    if (!auth.authenticated || !liveSearchOpen) return;
    const q = searchQuery.trim();
    if (q.length < 2) {
      setLiveArtists([]);
      setLiveTracks([]);
      setLiveSearchLoading(false);
      return;
    }
    const reqId = ++liveSearchReqRef.current;
    setLiveSearchLoading(true);
    const timer = window.setTimeout(() => {
      void Promise.all([
        window.vkDesktop.searchArtists(q),
        window.vkDesktop.search(q, 0),
      ])
        .then(([artists, tracksRes]) => {
          if (liveSearchReqRef.current !== reqId) return;
          setLiveArtists(artists.slice(0, 3));
          setLiveTracks(tracksRes.tracks.slice(0, 5));
        })
        .catch(() => {
          if (liveSearchReqRef.current !== reqId) return;
          setLiveArtists([]);
          setLiveTracks([]);
        })
        .finally(() => {
          if (liveSearchReqRef.current === reqId) setLiveSearchLoading(false);
        });
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchQuery, liveSearchOpen, auth.authenticated]);

  useEffect(() => {
    if (!liveSearchOpen) return;
    const onDown = (e: globalThis.MouseEvent) => {
      if (liveSearchWrapRef.current && !liveSearchWrapRef.current.contains(e.target as Node)) {
        setLiveSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [liveSearchOpen]);

  // Prefetch next 2 and previous 1 track covers in the background for instant 0ms swaps
  useEffect(() => {
    prefetchQueueCovers(engine.state.queue, engine.state.currentIndex, focusOpen);
  }, [engine.state.queue, engine.state.currentIndex, focusOpen]);

  // Single shared lyrics fetch for Drawer, Focus Mode & Mini-Player (custom LRC takes priority)
  const loadLyricsForTrack = useCallback((track: VkTrack | null) => {
    const reqId = ++lyricsReqIdRef.current;
    if (!track || track.isRadio) {
      setLyrics(null);
      setLyricsLoading(false);
      setLyricOffsetMs(0);
      return;
    }
    setLyricOffsetMs(getSavedLyricOffset(track.key));
    setLyricsLoading(true);
    setLyrics(null);
    void window.vkDesktop.getLyrics(track).then((res) => {
      if (lyricsReqIdRef.current === reqId) {
        setLyrics(res);
        setLyricsLoading(false);
      }
    });
  }, []);

  useEffect(() => {
    loadLyricsForTrack(engine.state.currentTrack);
  }, [
    engine.state.currentTrack?.key,
    engine.state.currentTrack?.lyricsUrl,
    engine.state.currentTrack?.isReplaced,
    loadLyricsForTrack,
  ]);

  // App version & automatic update check on startup
  useEffect(() => {
    if (window.vkDesktop.getAppVersion) {
      void window.vkDesktop.getAppVersion().then((v) => setAppVersion(v));
    }
  }, []);

  const handleCheckUpdate = useCallback(async (silent = false) => {
    if (!window.vkDesktop.checkAppUpdate) {
      if (!silent) pushToast('Автообновление доступно только в Tauri-сборке', 'info');
      return;
    }
    setUpdateState('checking');
    setUpdateError(null);
    const res = await window.vkDesktop.checkAppUpdate();
    if (res.currentVersion) setAppVersion(res.currentVersion);
    if (res.error) {
      setUpdateState('error');
      setUpdateError(res.error);
      if (!silent) pushToast(`Не удалось проверить обновления: ${res.error}`, 'err');
      return;
    }
    if (res.available && res.version) {
      setUpdateInfo(res);
      setUpdateState('available');
      pushToast(`Доступно обновление Vexa v${res.version}`, 'ok');
    } else {
      setUpdateInfo(res);
      setUpdateState('up-to-date');
      if (!silent) pushToast('Установлена последняя версия Vexa', 'info');
    }
  }, [pushToast]);

  const handleInstallUpdate = useCallback(async () => {
    if (!window.vkDesktop.installAppUpdate) return;
    setUpdateError(null);
    setUpdateState('downloading');
    setUpdateProgress({ phase: 'downloading', downloaded: 0, total: 0, percent: 0 });
    const res = await window.vkDesktop.installAppUpdate((p) => {
      setUpdateProgress(p);
      setUpdateState(p.phase === 'downloading' ? 'downloading' : 'installing');
    });
    if (!res.ok) {
      setUpdateState('error');
      setUpdateError(res.error || 'Не удалось установить обновление');
      pushToast(res.error || 'Ошибка обновления', 'err');
    }
  }, [pushToast]);

  const hasSettings = Boolean(settings);
  const autoCheckUpdates = settings?.autoCheckUpdates !== false;
  useEffect(() => {
    if (!hasSettings || startupUpdateCheckedRef.current) return;
    if (!autoCheckUpdates || !window.vkDesktop.checkAppUpdate) return;
    const t = window.setTimeout(() => {
      if (startupUpdateCheckedRef.current) return;
      startupUpdateCheckedRef.current = true;
      void handleCheckUpdate(true);
    }, 3000);
    return () => window.clearTimeout(t);
  }, [hasSettings, autoCheckUpdates, handleCheckUpdate]);

  // Accumulate active listening duration every 5s
  useEffect(() => {
    if (!engine.state.isPlaying || !engine.state.currentTrack) return;
    const active = engine.state.currentTrack;
    const timer = window.setInterval(() => {
      const hour = new Date().getHours();
      setStats((prev) => {
        const hours = [...prev.hours];
        hours[hour] = (hours[hour] || 0) + 5;
        const primaryArtist = active.artist.split(/\s*(?:,|&|feat\.?|ft\.?)\s*/i)[0]?.trim() || active.artist;
        const tEntry = prev.tracks[active.key];
        const aEntry = prev.artists[primaryArtist];
        const next: ListeningStats = {
          ...prev,
          totalSeconds: prev.totalSeconds + 5,
          hours,
          tracks: tEntry
            ? { ...prev.tracks, [active.key]: { ...tEntry, seconds: tEntry.seconds + 5 } }
            : prev.tracks,
          artists: aEntry
            ? { ...prev.artists, [primaryArtist]: { ...aEntry, seconds: aEntry.seconds + 5 } }
            : prev.artists,
        };
        try {
          localStorage.setItem(STATS_KEY, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });
    }, 5000);
    return () => clearInterval(timer);
  }, [engine.state.isPlaying, engine.state.currentTrack]);

  // Global keyboard shortcuts (stable listener via ref, layout-independent e.code)
  const keyStateRef = useRef({
    engine,
    focusOpen,
    eqOpen,
    waveModalOpen,
    overrideTarget,
    infoTrack,
    sleepMenuOpen,
    contextMenu,
    liveSearchOpen,
    miniMode,
    pushToast,
    toggleMiniMode: () => {},
    toggleLikeCurrent: () => {},
    dislikeCurrent: () => {},
  });
  keyStateRef.current.engine = engine;
  keyStateRef.current.focusOpen = focusOpen;
  keyStateRef.current.eqOpen = eqOpen;
  keyStateRef.current.waveModalOpen = waveModalOpen;
  keyStateRef.current.overrideTarget = overrideTarget;
  keyStateRef.current.infoTrack = infoTrack;
  keyStateRef.current.sleepMenuOpen = sleepMenuOpen;
  keyStateRef.current.contextMenu = contextMenu;
  keyStateRef.current.liveSearchOpen = liveSearchOpen;
  keyStateRef.current.miniMode = miniMode;
  keyStateRef.current.pushToast = pushToast;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = keyStateRef.current;
      const target = e.target as HTMLElement | null;
      const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (inInput) return;

      if (e.code === 'Space' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        s.engine.togglePlayPause();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const dedupeTracks = (prev: VkTrack[], incoming: VkTrack[]): VkTrack[] => {
    const seen = new Set(prev.map((t) => t.key));
    const fresh = incoming.filter((t) => !seen.has(t.key));
    return [...prev, ...fresh];
  };

  const loadMyTracks = useCallback(async (append = false) => {
    if (append && myLoading) return;
    const epoch = authEpochRef.current;
    const hadCached = !append && myTracksRef.current.length > 0;
    if (!hadCached) setMyLoading(true);
    setMyError(null);
    const offset = append ? myOffset : 0;
    const res = await window.vkDesktop.getMyTracks(offset);
    if (authEpochRef.current !== epoch) return;

    if (append) {
      setMyTracks((prev) => {
        const next = dedupeTracks(prev, res.tracks);
        writeCachedMyTracks(authUserIdRef.current, next);
        return next;
      });
      setMyOffset(res.nextOffset);
      setMyHasMore(res.hasMore);
      if (res.error) setMyError(res.error);
      setMyLoading(false);
      return;
    }

    if (res.error) {
      setMyError(res.error);
      if (!hadCached) setMyTracks(res.tracks);
      setMyLoading(false);
      return;
    }

    let collected: VkTrack[] = res.tracks;
    if (!hadCached) {
      setMyTracks(collected);
      setMyOffset(res.nextOffset);
      setMyHasMore(res.hasMore);
      setMyLoading(false);
    }

    // Automatically fetch remaining library pages in the background;
    // when cache exists, swap in ONCE atomically so counts never jump 500 -> 1000 -> total.
    let nextOff = res.nextOffset;
    let more: boolean = res.hasMore && !res.error;
    let pages = 1;
    while (more && pages < 8 && authEpochRef.current === epoch) {
      await new Promise((r) => window.setTimeout(r, 60));
      if (authEpochRef.current !== epoch) return;
      const pageRes = await window.vkDesktop.getMyTracks(nextOff);
      if (authEpochRef.current !== epoch) return;
      if (pageRes.tracks.length === 0) break;
      collected = dedupeTracks(collected, pageRes.tracks);
      nextOff = pageRes.nextOffset;
      more = pageRes.hasMore && !pageRes.error;
      if (!hadCached) {
        setMyTracks(collected);
        setMyOffset(nextOff);
        setMyHasMore(more);
      }
      pages += 1;
    }

    if (authEpochRef.current !== epoch) return;
    if (collected.length > 0) {
      myTracksRef.current = collected;
      setMyTracks(collected);
      writeCachedMyTracks(authUserIdRef.current, collected);
    }
    setMyOffset(nextOff);
    setMyHasMore(more);
    setMyLoading(false);
  }, [myOffset, myLoading]);

  const loadPlaylists = useCallback(async () => {
    const epoch = authEpochRef.current;
    const res = await window.vkDesktop.getPlaylists();
    if (authEpochRef.current !== epoch) return;
    setPlaylists(res.playlists);
  }, []);

  const loadRecoms = useCallback(async (append = false) => {
    if (append && recomsLoading) return;
    const epoch = authEpochRef.current;
    setRecomsLoading(true);
    const offset = append ? recomsOffset : 0;
    const res = await window.vkDesktop.getRecommendations(offset);
    if (authEpochRef.current !== epoch) return;
    setRecoms((prev) => (append ? dedupeTracks(prev, res.tracks) : res.tracks));
    setRecomsOffset(res.nextOffset);
    setRecomsHasMore(res.hasMore);
    setRecomsLoading(false);
  }, [recomsOffset, recomsLoading]);

  const loadPopular = useCallback(async (append = false) => {
    if (append && popularLoading) return;
    const epoch = authEpochRef.current;
    setPopularLoading(true);
    const offset = append ? popularOffset : 0;
    const res = await window.vkDesktop.getPopular(offset);
    if (authEpochRef.current !== epoch) return;
    setPopular((prev) => (append ? dedupeTracks(prev, res.tracks) : res.tracks));
    setPopularOffset(res.nextOffset);
    setPopularHasMore(res.hasMore);
    setPopularLoading(false);
  }, [popularOffset, popularLoading]);

  const loadDownloads = useCallback(async () => {
    setDownloads(await window.vkDesktop.listDownloadedTracks());
  }, []);

  // Load library on sign-in, clear cached account data on logout
  useEffect(() => {
    authEpochRef.current += 1;
    if (!auth.authenticated) {
      setMyTracks([]);
      myTracksRef.current = [];
      setMyOffset(0);
      setMyHasMore(false);
      setMyLoading(false);
      setMyError(null);
      setPlaylists([]);
      setActivePlaylist(null);
      setPlaylistTracks([]);
      setPlaylistOffset(0);
      setPlaylistHasMore(false);
      setRecoms([]);
      setRecomsOffset(0);
      setRecomsHasMore(false);
      setRecomsLoading(false);
      setPopular([]);
      setPopularOffset(0);
      setPopularHasMore(false);
      setPopularLoading(false);
      setSearchQuery('');
      submittedSearchQueryRef.current = '';
      setSearchResults([]);
      setSearchArtists([]);
      setSearchAlbums([]);
      setSearchPlaylists([]);
      setSearchLyricsTracks([]);
      setSearchLyricsOffset(0);
      setSearchLyricsHasMore(false);
      setSearchLyricsLoading(false);
      setSearchLayoutHint(null);
      setSearchCollectionsLoading(false);
      setSearchTab('all');
      setSearchOffset(0);
      setSearchHasMore(false);
      setSearchLoading(false);
      setActiveArtist(null);
      setArtistProfile(null);
      setArtistStack([]);
      setArtistSubview('main');
      setArtistReturnPage('home');
      setActiveMixSession(null);
      activeMixRef.current = null;
      setMixCategories([]);
      return;
    }
    const cachedMy = readCachedMyTracks(auth.user?.id);
    if (cachedMy.length > 0) {
      myTracksRef.current = cachedMy;
      setMyTracks(cachedMy);
    }
    void loadMyTracks(false);
    void loadPlaylists();
    void loadRecoms(false);
    void loadPopular(false);
    void window.vkDesktop.getStreamMixSettings().then((res) => {
      if (res.title) setMixTitle(res.title);
      if (res.categories.length > 0) setMixCategories(res.categories);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.authenticated]);

  // Gentle idle pre-warm of top 12 unique thumbnails for «Мои треки» and «Недавнее»
  useEffect(() => {
    if (myTracks.length === 0 && history.length === 0) return;
    const key = `${myTracks[0]?.key || ''}:${history[0]?.key || ''}`;
    if (warmedTopCoversRef.current === key) return;
    const timer = window.setTimeout(() => {
      warmedTopCoversRef.current = key;
      const seen = new Set<string>();
      const warm = (list: VkTrack[]) => {
        let count = 0;
        for (const t of list) {
          if (count >= 12) break;
          const u = t.thumbUrl || t.coverUrl;
          if (!u || seen.has(u)) continue;
          seen.add(u);
          count += 1;
          void preloadCover(u);
        }
      };
      warm(myTracks);
      warm(history);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [myTracks, history]);

  const libraryIndex = useMemo(() => buildLibraryIndex(myTracks), [myTracks]);
  const myTrackKeys = libraryIndex.keys;
  const checkInLibrary = useCallback(
    (track: VkTrack | null | undefined) => isTrackInLibrary(track, libraryIndex),
    [libraryIndex]
  );
  const editableVkPlaylists = useMemo(() => playlists.filter((p) => p.canEdit), [playlists]);
  const playlistTotalSec = useMemo(
    () => playlistTracks.reduce((sum, t) => sum + (Number(t.duration) || 0), 0),
    [playlistTracks]
  );

  const filteredPlaylistTracks = useMemo(() => {
    let list = playlistTracks;
    const q = playlistFilterText.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
      );
    }
    if (playlistSortMode === 'replaced') {
      list = list.filter((t) => t.isReplaced);
    } else if (playlistSortMode === 'date') {
      list = [...list].sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
    } else if (playlistSortMode === 'title') {
      list = [...list].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    } else if (playlistSortMode === 'artist') {
      list = [...list].sort((a, b) => a.artist.localeCompare(b.artist, 'ru'));
    } else if (playlistSortMode === 'year') {
      list = [...list].sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    }
    return list;
  }, [playlistTracks, playlistFilterText, playlistSortMode]);

  const dislikedItems = useMemo(
    () =>
      Array.from(dislikedKeys).map((key) => ({
        key,
        title: dislikedMeta[key]?.title || `Трек ${key}`,
        artist: dislikedMeta[key]?.artist || 'Скрытый трек',
      })),
    [dislikedKeys, dislikedMeta]
  );

  useEffect(() => {
    if (page !== 'my' || myTracks.length === 0 || !window.vkDesktop.resolveAlbumGenres) return;
    if (albumGenresInFlightRef.current) return;
    if (genresResolvedCountRef.current >= myTracks.length) return;

    const currentMap = albumGenresMapRef.current;
    const candidates = new Map<
      string,
      { key: string; ownerId: number; albumId: number; accessKey?: string; score: number }
    >();
    const artistFreq = new Map<string, number>();
    for (const t of myTracks) {
      const ak = primaryArtistKey(t.artist);
      if (ak) artistFreq.set(ak, (artistFreq.get(ak) ?? 0) + 1);
    }
    for (const t of myTracks) {
      const alb = t.album;
      if (!alb || !alb.ownerId || !alb.id) continue;
      const key = `${alb.ownerId}_${alb.id}`;
      if (currentMap[key] || albumGenresAttemptedRef.current.has(key)) continue;
      const existing = candidates.get(key);
      const aScore = artistFreq.get(primaryArtistKey(t.artist)) ?? 1;
      if (existing) {
        existing.score += 1;
      } else {
        candidates.set(key, {
          key,
          ownerId: alb.ownerId,
          albumId: alb.id,
          accessKey: alb.accessKey || undefined,
          score: aScore,
        });
      }
    }
    const batch = [...candidates.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 100)
      .map(({ key, ownerId, albumId, accessKey }) => ({ key, ownerId, albumId, accessKey }));
    genresResolvedCountRef.current = myTracks.length;
    if (batch.length === 0) return;

    for (const item of batch) albumGenresAttemptedRef.current.add(item.key);
    albumGenresInFlightRef.current = true;
    void window.vkDesktop
      .resolveAlbumGenres(batch)
      .then((res) => {
        if (!res || Object.keys(res).length === 0) return;
        setAlbumGenresMap((prev) => {
          const next = { ...prev, ...res };
          writeCachedAlbumGenres(next);
          return next;
        });
      })
      .catch(() => {
        // Silently keep whatever genres are already cached
      })
      .finally(() => {
        albumGenresInFlightRef.current = false;
      });
  }, [page, myTracks]);

  const genreLookups = useMemo(() => {
    const artistGenreCounts = new Map<string, Map<string, number>>();
    for (const t of myTracks) {
      if (!t.album?.ownerId || !t.album?.id) continue;
      const gs = albumGenresMap[`${t.album.ownerId}_${t.album.id}`];
      if (!gs || gs.length === 0) continue;
      const ak = primaryArtistKey(t.artist);
      if (!ak) continue;
      let inner = artistGenreCounts.get(ak);
      if (!inner) {
        inner = new Map<string, number>();
        artistGenreCounts.set(ak, inner);
      }
      for (const g of gs) {
        const trimmed = g.trim();
        if (!trimmed || trimmed.toLowerCase() === 'другое') continue;
        inner.set(trimmed, (inner.get(trimmed) ?? 0) + 1);
      }
    }
    const artistFallback = new Map<string, string>();
    for (const [ak, counts] of artistGenreCounts.entries()) {
      const top = [...counts.entries()].sort(
        (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru')
      )[0];
      if (top) artistFallback.set(ak, top[0]);
    }
    return { artistFallback };
  }, [myTracks, albumGenresMap]);

  const getTrackGenres = useCallback(
    (t: VkTrack): string[] => {
      const out: string[] = [];
      const add = (g: string | undefined) => {
        if (!g) return;
        const trimmed = g.trim();
        if (!trimmed || trimmed.toLowerCase() === 'другое') return;
        if (!out.some((x) => x.toLowerCase() === trimmed.toLowerCase())) out.push(trimmed);
      };
      if (t.album?.ownerId && t.album?.id) {
        const gs = albumGenresMap[`${t.album.ownerId}_${t.album.id}`];
        if (gs) gs.forEach(add);
      }
      if (out.length === 0) {
        add(genreLookups.artistFallback.get(primaryArtistKey(t.artist)));
      }
      return out;
    },
    [albumGenresMap, genreLookups]
  );

  const myQuickChips = useMemo(() => {
    const chips: Array<{ id: string; label: string }> = [{ id: 'all', label: 'Все' }];
    if (myTracks.some((t) => t.isReplaced)) {
      chips.push({ id: 'replaced', label: '⇄ Подменённые' });
    }
    const genreCounts = new Map<string, number>();
    for (const t of myTracks) {
      for (const g of getTrackGenres(t)) {
        genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
      }
    }
    const minCount = myTracks.length >= 40 ? 5 : 1;
    const topGenres = [...genreCounts.entries()]
      .filter(([, c]) => c >= minCount)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru'))
      .slice(0, 6);
    for (const [name] of topGenres) {
      chips.push({ id: `genre:${name}`, label: name });
    }
    return chips;
  }, [myTracks, getTrackGenres]);

  const myAlbumsList = useMemo(
    () =>
      playlists.filter(
        (p) =>
          p.albumType === 'album' ||
          p.albumType === 'ep' ||
          p.albumType === 'main_only' ||
          p.ownerId < 0
      ),
    [playlists]
  );

  const filteredMyTracks = useMemo(() => {
    let list = myTracks;
    if (myQuickChip === 'replaced') {
      list = list.filter((t) => t.isReplaced);
    } else if (myQuickChip.startsWith('genre:')) {
      const target = myQuickChip.slice(6).toLowerCase();
      list = list.filter((t) => getTrackGenres(t).some((g) => g.toLowerCase() === target));
    }
    const q = filterText.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
      );
    }
    if (sortMode === 'replaced') {
      list = list.filter((t) => t.isReplaced);
    } else if (sortMode === 'date') {
      list = [...list].sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
    } else if (sortMode === 'title') {
      list = [...list].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    } else if (sortMode === 'artist') {
      list = [...list].sort((a, b) => a.artist.localeCompare(b.artist, 'ru'));
    } else if (sortMode === 'year') {
      list = [...list].sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    }
    return list;
  }, [myTracks, myQuickChip, filterText, sortMode, getTrackGenres]);

  const totalDownloadsSize = useMemo(
    () => downloads.reduce((sum, t) => sum + (t.fileSizeBytes || 0), 0),
    [downloads]
  );

  const filteredDownloads = useMemo(() => {
    const q = downloadsFilter.trim().toLowerCase();
    if (!q) return downloads;
    return downloads.filter((t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q));
  }, [downloads, downloadsFilter]);

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return history;
    return history.filter((t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q));
  }, [history, historyFilter]);

  const myLibraryStats = useMemo(() => {
    let totalSec = 0;
    let replaced = 0;
    for (const t of myTracks) {
      totalSec += Number(t.duration) || 0;
      if (t.isReplaced) replaced += 1;
    }
    return { totalSec, replaced };
  }, [myTracks]);

  const handleCopyLyrics = useCallback(() => {
    const text =
      lyrics && lyrics.timestamps.length >= 2
        ? lyrics.timestamps.map((t) => t.line).join('\n')
        : lyrics?.lines?.join('\n') || '';
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(() => pushToast('Текст песни скопирован', 'ok'));
  }, [lyrics, pushToast]);

  const startVkMix = useCallback(
    async (nextSettings: Record<string, string[]>, customLabel?: string) => {
      if (!auth.authenticated) {
        setPage('home');
        return;
      }
      const reqId = ++waveReqIdRef.current;
      mixTopUpInFlightRef.current = false;
      mixTopUpBlockedAtIdxRef.current = -1;
      setWaveLoading(true);
      try {
        const disliked = dislikedKeysRef.current;
        const excludeKeys = Array.from(
          new Set([
            ...Array.from(mixServedKeysRef.current).slice(-160),
            ...history.slice(0, 40).map((t) => t.key),
            ...Array.from(disliked).slice(-120),
          ])
        ).slice(-240);
        const res = await window.vkDesktop.getStreamMixAudios(nextSettings, 12, {
          mixId: 'common',
          excludeKeys,
        });
        if (waveReqIdRef.current !== reqId) return;
        const filtered = res.tracks.filter((t) => !disliked.has(t.key));
        filtered.forEach((t) => mixServedKeysRef.current.add(t.key));
        if (filtered.length === 0) {
          pushToast(res.error || 'Не удалось запустить VK Микс', 'err');
          return;
        }
        const session: ActiveMixSession = {
          mixId: 'common',
          settings: nextSettings,
          title: customLabel,
        };
        setActiveMixSession(session);
        activeMixRef.current = session;
        setPlayingPlaylistKey(null);
        engine.playFromList(filtered, 0);
      } catch (err) {
        if (waveReqIdRef.current === reqId) {
          pushToast(err instanceof Error ? err.message : 'Ошибка VK Микс', 'err');
        }
      } finally {
        if (waveReqIdRef.current === reqId) {
          setWaveLoading(false);
        }
      }
    },
    [auth.authenticated, engine, mixCategories, pushToast]
  );

  const startWavePreset = useCallback(
    async (cfg: WaveConfig, label: string) => {
      if (!auth.authenticated) {
        setPage('home');
        return;
      }
      const reqId = ++waveReqIdRef.current;
      mixTopUpInFlightRef.current = false;
      mixTopUpBlockedAtIdxRef.current = -1;
      setWaveLoading(true);
      try {
        const disliked = dislikedKeysRef.current;
        const excludeKeys = Array.from(
          new Set([
            ...Array.from(mixServedKeysRef.current).slice(-160),
            ...history.slice(0, 40).map((t) => t.key),
            ...Array.from(disliked).slice(-120),
          ])
        ).slice(-240);
        const res = await window.vkDesktop.getWaveTracks(cfg, excludeKeys);
        if (waveReqIdRef.current !== reqId) return;
        const filtered = res.tracks.filter((t) => !disliked.has(t.key));
        filtered.forEach((t) => mixServedKeysRef.current.add(t.key));
        if (filtered.length === 0) {
          pushToast(res.error || 'Не удалось подобрать треки', 'err');
          return;
        }
        const session: ActiveMixSession = {
          mixId: 'wave_preset',
          entityId: cfg.genre || cfg.mood || cfg.seedArtist || label,
          title: label,
          waveConfig: cfg,
        };
        setActiveMixSession(session);
        activeMixRef.current = session;
        setPlayingPlaylistKey(null);
        engine.playFromList(filtered, 0);
      } catch (err) {
        if (waveReqIdRef.current === reqId) {
          pushToast(err instanceof Error ? err.message : 'Ошибка запуска микса', 'err');
        }
      } finally {
        if (waveReqIdRef.current === reqId) {
          setWaveLoading(false);
        }
      }
    },
    [auth.authenticated, engine, pushToast]
  );

  const startSubmix = useCallback(
    async (submix: VkCatalogSubmix) => {
      if (!auth.authenticated) {
        setPage('home');
        return;
      }
      const reqId = ++waveReqIdRef.current;
      mixTopUpInFlightRef.current = false;
      mixTopUpBlockedAtIdxRef.current = -1;
      setWaveLoading(true);
      try {
        const disliked = dislikedKeysRef.current;
        const excludeKeys = Array.from(
          new Set([
            ...Array.from(mixServedKeysRef.current).slice(-160),
            ...history.slice(0, 40).map((t) => t.key),
            ...Array.from(disliked).slice(-120),
          ])
        ).slice(-240);
        const res = await window.vkDesktop.getStreamMixAudios(undefined, 12, {
          mixId: submix.mixId,
          entityId: submix.entityId,
          excludeKeys,
        });
        if (waveReqIdRef.current !== reqId) return;
        const filtered = res.tracks.filter((t) => !disliked.has(t.key));
        filtered.forEach((t) => mixServedKeysRef.current.add(t.key));
        if (filtered.length === 0) {
          pushToast(res.error || 'Не удалось запустить микс', 'err');
          return;
        }
        const session: ActiveMixSession = {
          mixId: submix.mixId,
          entityId: submix.entityId,
          title: submix.title,
        };
        setActiveMixSession(session);
        activeMixRef.current = session;
        setPlayingPlaylistKey(null);
        engine.playFromList(filtered, 0);
      } catch (err) {
        if (waveReqIdRef.current === reqId) {
          pushToast(err instanceof Error ? err.message : 'Ошибка запуска микса', 'err');
        }
      } finally {
        if (waveReqIdRef.current === reqId) {
          setWaveLoading(false);
        }
      }
    },
    [auth.authenticated, engine, pushToast]
  );

  const clearActiveWave = useCallback(() => {
    setActiveMixSession(null);
    activeMixRef.current = null;
    mixTopUpInFlightRef.current = false;
    mixTopUpBlockedAtIdxRef.current = -1;
  }, []);

  const playTracks = useCallback(
    (tracks: VkTrack[], startIndex: number, playlistKey?: string | null) => {
      clearActiveWave();
      setPlayingPlaylistKey(playlistKey ?? null);
      engine.playFromList(tracks, startIndex);
    },
    [clearActiveWave, engine]
  );

  const shuffleTracks = useCallback(
    (tracks: VkTrack[], playlistKey?: string | null) => {
      clearActiveWave();
      setPlayingPlaylistKey(playlistKey ?? null);
      engine.playShuffled(tracks);
    },
    [clearActiveWave, engine]
  );

  const playPlaylistNow = useCallback(
    async (pl: VkPlaylist) => {
      if (playingPlaylistKey === pl.key && engine.state.queue.length > 0) {
        engine.togglePlayPause();
        return;
      }
      const res = await window.vkDesktop.getPlaylistTracks(
        pl.ownerId,
        pl.playlistId,
        pl.accessHash,
        0
      );
      if (res.tracks.length > 0) {
        clearActiveWave();
        setPlayingPlaylistKey(pl.key);
        engine.playFromList(res.tracks, 0);
      } else {
        pushToast(res.error || 'В плейлисте нет доступных треков', 'info');
      }
    },
    [clearActiveWave, engine, playingPlaylistKey, pushToast]
  );

  const persistMixSettings = useCallback((next: Record<string, string[]>) => {
    setMixSettings(next);
    try {
      localStorage.setItem(MIX_SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  }, []);

  const resetMixSettings = useCallback(() => {
    persistMixSettings({});
    setActiveMixSession(null);
    activeMixRef.current = null;
    mixTopUpInFlightRef.current = false;
    pushToast('Настройки VK Микс сброшены', 'info');
  }, [persistMixSettings, pushToast]);

  const toggleMiniMode = useCallback(async () => {
    const next = await window.vkDesktop.setMiniMode(!miniMode);
    setMiniMode(next);
    if (next) {
      setFocusOpen(false);
      setEqOpen(false);
      setWaveModalOpen(false);
      setOverrideTarget(null);
      setInfoTrack(null);
      setContextMenu(null);
      setSleepMenuOpen(false);
    } else {
      setPinned(await window.vkDesktop.isAlwaysOnTop());
    }
  }, [miniMode]);
  keyStateRef.current.toggleMiniMode = () => void toggleMiniMode();

  const updateSettings = async (patch: SettingsPatch) => {
    const next = await window.vkDesktop.updateSettings(patch);
    setSettings(next);
    return next;
  };

  const updateEqualizerOptimistic = useCallback((nextEq: EqSettings) => {
    setSettings((prev) => (prev ? { ...prev, equalizer: nextEq } : prev));
    if (eqTimerRef.current !== null) window.clearTimeout(eqTimerRef.current);
    eqTimerRef.current = window.setTimeout(() => {
      eqTimerRef.current = null;
      void window.vkDesktop.updateSettings({ equalizer: nextEq }).then(setSettings);
    }, 180);
  }, []);

  const updateCrossfadeOptimistic = useCallback((nextSec: number) => {
    const safe = Math.max(0, Math.min(12, Math.round(nextSec)));
    setSettings((prev) => (prev ? { ...prev, crossfadeSec: safe } : prev));
    if (crossfadeTimerRef.current !== null) window.clearTimeout(crossfadeTimerRef.current);
    crossfadeTimerRef.current = window.setTimeout(() => {
      crossfadeTimerRef.current = null;
      void window.vkDesktop.updateSettings({ crossfadeSec: safe }).then(setSettings);
    }, 150);
  }, []);

  const runSearchLyrics = useCallback(async (query: string, append = false) => {
    if (append && searchLyricsLoading) return;
    const q = (append ? submittedSearchQueryRef.current : query).trim();
    if (!q) return;
    const reqId = searchReqIdRef.current;
    const epoch = authEpochRef.current;
    setSearchLyricsLoading(true);
    try {
      const res = await window.vkDesktop.searchLyrics(q, append ? searchLyricsOffset : 0);
      if (searchReqIdRef.current !== reqId || authEpochRef.current !== epoch) return;
      setSearchLyricsTracks((prev) => (append ? dedupeTracks(prev, res.tracks) : res.tracks));
      setSearchLyricsOffset(res.nextOffset);
      setSearchLyricsHasMore(res.hasMore);
    } catch {
      if (searchReqIdRef.current === reqId && !append) {
        setSearchLyricsTracks([]);
        setSearchLyricsHasMore(false);
      }
    } finally {
      if (searchReqIdRef.current === reqId && authEpochRef.current === epoch) {
        setSearchLyricsLoading(false);
      }
    }
  }, [searchLyricsLoading, searchLyricsOffset]);

  const runSearch = useCallback(
    async (query: string, append = false, skipAutoLayout = false) => {
      if (append && searchLoading) return;
      const q = (append ? submittedSearchQueryRef.current : query).trim();
      setPage('search');
      if (!q) return;
      const reqId = ++searchReqIdRef.current;
      const epoch = authEpochRef.current;
      const alt = !append && !skipAutoLayout ? getAlternateLayoutQuery(q) : null;
      if (!append) {
        submittedSearchQueryRef.current = q;
        saveSearchQuery(q);
        setSearchArtists([]);
        setSearchAlbums([]);
        setSearchPlaylists([]);
        setSearchLyricsTracks([]);
        setSearchLyricsOffset(0);
        setSearchLyricsHasMore(false);
        setSearchLyricsLoading(true);
        setSearchLayoutHint(null);
        setSearchCollectionsLoading(true);
        void window.vkDesktop.searchArtists(q, 10).then((artists) => {
          if (searchReqIdRef.current === reqId && authEpochRef.current === epoch) {
            setSearchArtists(artists);
          }
        });
        void window.vkDesktop
          .searchLyrics(q, 0)
          .then((lyRes) => {
            if (searchReqIdRef.current === reqId && authEpochRef.current === epoch) {
              setSearchLyricsTracks(lyRes.tracks ?? []);
              setSearchLyricsOffset(lyRes.nextOffset ?? 0);
              setSearchLyricsHasMore(Boolean(lyRes.hasMore));
            }
          })
          .catch(() => {})
          .finally(() => {
            if (searchReqIdRef.current === reqId && authEpochRef.current === epoch) {
              setSearchLyricsLoading(false);
            }
          });
        void window.vkDesktop
          .searchCollections(q, 0)
          .then((col) => {
            if (searchReqIdRef.current === reqId && authEpochRef.current === epoch) {
              setSearchAlbums(col.albums ?? []);
              setSearchPlaylists(col.playlists ?? []);
            }
          })
          .catch(() => {})
          .finally(() => {
            if (searchReqIdRef.current === reqId && authEpochRef.current === epoch) {
              setSearchCollectionsLoading(false);
            }
          });
      }
      setSearchLoading(true);
      const offset = append ? searchOffset : 0;
      const res = await window.vkDesktop.search(q, offset);
      if (searchReqIdRef.current !== reqId || authEpochRef.current !== epoch) return;

      if (!append && alt && res.tracks.length === 0) {
        const altRes = await window.vkDesktop.search(alt, 0);
        if (searchReqIdRef.current !== reqId || authEpochRef.current !== epoch) return;
        if (altRes.tracks.length > 0) {
          submittedSearchQueryRef.current = alt;
          setSearchLayoutHint({ original: q, corrected: alt, autoApplied: true });
          setSearchResults(altRes.tracks);
          setSearchOffset(altRes.nextOffset);
          setSearchHasMore(altRes.hasMore);
          setSearchLoading(false);
          void window.vkDesktop.searchArtists(alt, 10).then((artists) => {
            if (searchReqIdRef.current === reqId && authEpochRef.current === epoch) {
              setSearchArtists(artists);
            }
          });
          void window.vkDesktop.searchLyrics(alt, 0).then((lyRes) => {
            if (searchReqIdRef.current === reqId && authEpochRef.current === epoch) {
              setSearchLyricsTracks(lyRes.tracks ?? []);
              setSearchLyricsOffset(lyRes.nextOffset ?? 0);
              setSearchLyricsHasMore(Boolean(lyRes.hasMore));
            }
          });
          void window.vkDesktop.searchCollections(alt, 0).then((col) => {
            if (searchReqIdRef.current === reqId && authEpochRef.current === epoch) {
              setSearchAlbums(col.albums ?? []);
              setSearchPlaylists(col.playlists ?? []);
            }
          });
          return;
        }
      } else if (!append && alt && res.tracks.length < 4) {
        setSearchLayoutHint({ original: q, corrected: alt, autoApplied: false });
      }

      setSearchResults((prev) => (append ? dedupeTracks(prev, res.tracks) : res.tracks));
      setSearchOffset(res.nextOffset);
      setSearchHasMore(res.hasMore);
      setSearchLoading(false);
    },
    [searchOffset, searchLoading, saveSearchQuery]
  );

  const handleSearch = (e?: FormEvent, append = false) => {
    e?.preventDefault();
    void runSearch(searchQuery, append);
  };

  const openArtistCard = useCallback(
    async (artistName: string, artistId?: string, pushHistory = true, restoreSubview: ArtistSubview = 'main') => {
      const clean = artistName.trim();
      if (!clean) return;
      if (pushHistory && page === 'artist' && activeArtist && activeArtist.name.toLowerCase() !== clean.toLowerCase()) {
        setArtistStack((prev) => [...prev.slice(-8), { ...activeArtist, subview: artistSubview }]);
      } else if (page !== 'artist') {
        setArtistReturnPage(page);
        setArtistStack([]);
      }
      setArtistSubview(restoreSubview);
      const reqId = ++artistReqIdRef.current;
      const cacheKey = (artistId || clean).toLowerCase();
      const cached = artistProfileCache.get(cacheKey);
      const isFresh = Boolean(cached && Date.now() - cached.ts < ARTIST_CACHE_TTL_MS);
      setActiveArtist({ name: clean, id: artistId });
      setPage('artist');
      if (cached && isFresh) {
        setArtistProfile(cached.data);
        setArtistLoading(false);
        return;
      }
      setArtistProfile(cached?.data ?? null);
      setArtistLoading(!cached);
      const prof = await window.vkDesktop.getArtistProfile(clean, artistId);
      if (artistReqIdRef.current !== reqId) return;
      if (!prof.error) {
        if (artistProfileCache.size >= 40) {
          const oldest = artistProfileCache.keys().next().value;
          if (oldest) artistProfileCache.delete(oldest);
        }
        artistProfileCache.set(cacheKey, { data: prof, ts: Date.now() });
        if (prof.id) artistProfileCache.set(prof.id.toLowerCase(), { data: prof, ts: Date.now() });
      }
      setArtistProfile(prof);
      setArtistLoading(false);
    },
    [page, activeArtist, artistSubview]
  );

  const handleArtistBack = useCallback(() => {
    if (artistStack.length > 0) {
      const prev = artistStack[artistStack.length - 1];
      setArtistStack((s) => s.slice(0, -1));
      void openArtistCard(prev.name, prev.id, false, prev.subview ?? 'main');
    } else {
      setArtistSubview('main');
      setPage(artistReturnPage);
    }
  }, [artistStack, artistReturnPage, openArtistCard]);

  const handleStartArtistMix = useCallback(
    async (artistName: string, artistId?: string) => {
      if (artistId) {
        try {
          const disliked = dislikedKeysRef.current;
          const res = await window.vkDesktop.getStreamMixAudios(undefined, 8, {
            mixId: 'artist',
            entityId: artistId,
            excludeKeys: Array.from(disliked).slice(-150),
          });
          const filtered = res.tracks.filter((t) => !disliked.has(t.key));
          if (filtered.length > 0) {
            const session: ActiveMixSession = {
              mixId: 'artist',
              entityId: artistId,
              title: `Микс: ${artistName}`,
            };
            setActiveMixSession(session);
            activeMixRef.current = session;
            setPlayingPlaylistKey(null);
            engine.playFromList(filtered, 0);
            return;
          }
        } catch {
          // Fall back to wave preset below
        }
      }
      void startWavePreset(
        {
          mood: 'any',
          familiarity: 'any',
          language: 'any',
          seedArtist: artistName,
          label: `В стиле ${artistName}`,
        },
        `Микс: ${artistName}`
      );
    },
    [engine, pushToast, startWavePreset]
  );

  const handleArtistClick = useCallback(
    (artistName: string, artistId?: string) => {
      void openArtistCard(artistName, artistId, true);
    },
    [openArtistCard]
  );

  const startTrackRadio = useCallback(
    async (track: VkTrack) => {
      pushToast(`Запускаю микс по «${track.title}»...`, 'info');
      const res = await window.vkDesktop.getSimilarTracks(track.key);
      const filtered = res.tracks.filter((t) => t.key !== track.key && !dislikedKeysRef.current.has(t.key));
      if (filtered.length > 0) {
        setPlayingPlaylistKey(null);
        engine.playFromList([track, ...filtered], 0);
        pushToast(`Микс: ${filtered.length} похожих треков`, 'ok');
      } else {
        pushToast(res.error || 'Похожие треки не найдены', 'err');
      }
    },
    [engine, pushToast]
  );

  const handleDislikeTrack = useCallback(
    (track: VkTrack) => {
      if (track.isRadio || track.localPath) return;
      setDislikedKeys((prev) => {
        const next = new Set(prev);
        next.add(track.key);
        const trimmed = Array.from(next).slice(-300);
        try {
          localStorage.setItem(DISLIKED_KEY, JSON.stringify(trimmed));
        } catch {
          // Ignore storage errors
        }
        return new Set(trimmed);
      });
      setDislikedMeta((prev) => {
        const next: DislikedMetaMap = {
          ...prev,
          [track.key]: { title: track.title, artist: track.artist },
        };
        try {
          localStorage.setItem(DISLIKED_META_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
      const qIdx = engine.state.queue.findIndex((t) => t.key === track.key);
      if (qIdx >= 0) {
        engine.removeFromQueue(qIdx);
      }
      pushToast(`Скрыто: «${track.title}»`, 'info');
    },
    [engine, pushToast]
  );

  const handleRestoreDisliked = useCallback(
    (key: string) => {
      setDislikedKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        try {
          localStorage.setItem(DISLIKED_KEY, JSON.stringify(Array.from(next)));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
      setDislikedMeta((prev) => {
        const next = { ...prev };
        delete next[key];
        try {
          localStorage.setItem(DISLIKED_META_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
      pushToast('Трек возвращён в рекомендации', 'ok');
    },
    [pushToast]
  );

  const handleClearDisliked = useCallback(() => {
    setDislikedKeys(new Set());
    setDislikedMeta({});
    try {
      localStorage.removeItem(DISLIKED_KEY);
      localStorage.removeItem(DISLIKED_META_KEY);
    } catch {
      // Ignore storage errors
    }
    pushToast('Список скрытых треков очищен', 'info');
  }, [pushToast]);

  const saveCustomPlaylists = useCallback((next: CustomPlaylist[]) => {
    setCustomPlaylists(next);
    try {
      localStorage.setItem(CUSTOM_PLAYLISTS_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  }, []);

  const createCustomPlaylist = (e?: FormEvent) => {
    e?.preventDefault();
    const title = newPlName.trim();
    if (!title) return;
    const accent = ACCENT_PRESETS[customPlaylists.length % ACCENT_PRESETS.length];
    const next: CustomPlaylist = {
      id: `cpl_${Date.now()}`,
      title,
      accent,
      tracks: [],
      createdAt: Date.now(),
    };
    saveCustomPlaylists([next, ...customPlaylists]);
    setNewPlName('');
    setShowNewPlForm(false);
    pushToast(`Подборка «${title}» создана`, 'ok');
  };

  const addTrackToCustomPlaylist = (playlistId: string, track: VkTrack) => {
    const target = customPlaylists.find((p) => p.id === playlistId);
    if (!target) return;
    if (target.tracks.some((t) => t.key === track.key)) {
      pushToast('Трек уже в этой подборке', 'info');
      return;
    }
    const next = customPlaylists.map((p) =>
      p.id === playlistId ? { ...p, tracks: [track, ...p.tracks] } : p
    );
    saveCustomPlaylists(next);
    pushToast(`Добавлено в «${target.title}»`, 'ok');
  };

  const removeTrackFromCustomPlaylist = (playlistId: string, trackKey: string) => {
    const next = customPlaylists.map((p) =>
      p.id === playlistId ? { ...p, tracks: p.tracks.filter((t) => t.key !== trackKey) } : p
    );
    saveCustomPlaylists(next);
    pushToast('Удалено из подборки', 'info');
  };

  const deleteCustomPlaylist = (playlistId: string) => {
    saveCustomPlaylists(customPlaylists.filter((p) => p.id !== playlistId));
    if (activeCustomPlId === playlistId) setActiveCustomPlId(null);
    pushToast('Подборка удалена', 'info');
  };

  // Keep refs synced for Mouse4/Mouse5 snapshot restoration
  useEffect(() => {
    activeArtistRef.current = activeArtist;
  }, [activeArtist]);
  useEffect(() => {
    activePlaylistRef.current = activePlaylist;
  }, [activePlaylist]);

  // Save/restore Home scroll position & track navigation history for Mouse4/Mouse5
  useEffect(() => {
    const snap: NavSnapshot = {
      page,
      playlist: page === 'playlists' ? activePlaylist : null,
      customPlId: page === 'playlists' ? activeCustomPlId : null,
      artist: page === 'artist' ? activeArtist : null,
      artistSubview: page === 'artist' ? artistSubview : 'main',
      searchTab: page === 'search' ? searchTab : 'all',
      catalogBlock: page === 'catalog-block' ? activeCatalogBlock : null,
    };
    const prevSnap = lastNavSnapshotRef.current;
    if (prevSnap && !isNavRestoringRef.current) {
      const same =
        prevSnap.page === snap.page &&
        prevSnap.playlist?.key === snap.playlist?.key &&
        prevSnap.customPlId === snap.customPlId &&
        prevSnap.artist?.name === snap.artist?.name &&
        prevSnap.artist?.id === snap.artist?.id &&
        prevSnap.artistSubview === snap.artistSubview &&
        prevSnap.searchTab === snap.searchTab &&
        prevSnap.catalogBlock?.id === snap.catalogBlock?.id &&
        prevSnap.catalogBlock?.title === snap.catalogBlock?.title;
      if (!same) {
        navBackRef.current = [...navBackRef.current.slice(-24), prevSnap];
        navForwardRef.current = [];
      }
    }
    isNavRestoringRef.current = false;
    lastNavSnapshotRef.current = snap;

    const prevPage = prevPageRef.current;
    prevPageRef.current = page;
    if (page === 'home' && prevPage !== 'home') {
      const targetY = homeScrollTopRef.current;
      requestAnimationFrame(() => {
        stageRef.current?.scrollTo({ top: targetY, behavior: 'auto' });
      });
    } else if (
      prevPage !== page ||
      activePlaylist?.key ||
      activeArtist?.name ||
      activeCustomPlId ||
      prevSnap?.artistSubview !== snap.artistSubview ||
      prevSnap?.searchTab !== snap.searchTab ||
      prevSnap?.catalogBlock?.id !== snap.catalogBlock?.id
    ) {
      stageRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    }
    setEditingPlId(null);
  }, [page, activePlaylist, activeArtist, activeCustomPlId, artistSubview, searchTab, activeCatalogBlock]);

  useEffect(() => {
    const applySnapshot = (snap: NavSnapshot) => {
      isNavRestoringRef.current = true;
      if (page === 'home' && snap.page !== 'home') {
        homeScrollTopRef.current = stageRef.current?.scrollTop ?? 0;
      }
      setPage(snap.page);
      setActiveCustomPlId(snap.page === 'playlists' ? snap.customPlId : null);
      setSearchTab(snap.page === 'search' ? snap.searchTab : 'all');
      setArtistSubview(snap.page === 'artist' ? snap.artistSubview : 'main');
      setActiveCatalogBlock(snap.page === 'catalog-block' ? snap.catalogBlock : null);
      if (snap.page === 'playlists') {
        setActivePlaylist(snap.playlist);
        if (snap.playlist && activePlaylistRef.current?.key !== snap.playlist.key) {
          void openPlaylist(snap.playlist, false);
        }
      } else {
        setActivePlaylist(null);
      }
      if (snap.page === 'artist' && snap.artist) {
        const curArtist = activeArtistRef.current;
        const sameArtist =
          Boolean(curArtist) &&
          (snap.artist.id && curArtist!.id
            ? snap.artist.id === curArtist!.id
            : snap.artist.name.toLowerCase() === curArtist!.name.toLowerCase());
        if (sameArtist) {
          setActiveArtist(snap.artist);
          setArtistSubview(snap.artistSubview);
        } else {
          void openArtistCard(snap.artist.name, snap.artist.id, false, snap.artistSubview);
        }
      } else {
        setActiveArtist(null);
      }
    };
    const preventNavDefault = (e: globalThis.MouseEvent) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    };
    const onMouseUp = (e: globalThis.MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        const prev = navBackRef.current.pop();
        if (prev && lastNavSnapshotRef.current) {
          navForwardRef.current.push(lastNavSnapshotRef.current);
          applySnapshot(prev);
        }
      } else if (e.button === 4) {
        e.preventDefault();
        const next = navForwardRef.current.pop();
        if (next && lastNavSnapshotRef.current) {
          navBackRef.current.push(lastNavSnapshotRef.current);
          applySnapshot(next);
        }
      }
    };
    window.addEventListener('mousedown', preventNavDefault);
    window.addEventListener('auxclick', preventNavDefault);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousedown', preventNavDefault);
      window.removeEventListener('auxclick', preventNavDefault);
      window.removeEventListener('mouseup', onMouseUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const isFileDrag = (e: DragEvent<HTMLDivElement>) =>
    Array.from(e.dataTransfer?.types ?? []).includes('Files');

  const isTrackDrag = (e: DragEvent<HTMLElement>) =>
    Array.from(e.dataTransfer?.types ?? []).includes('application/x-vexa-track');

  const extractDraggedTrack = (e: DragEvent<HTMLElement>): VkTrack | null => {
    try {
      const raw = e.dataTransfer?.getData('application/x-vexa-track');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as VkTrack;
      return parsed && parsed.key ? parsed : null;
    } catch {
      return null;
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    if (dragDepthRef.current === 1) setDragActive(true);
  };
  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };
  const handleDropFiles = async (e: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    const paths = files.map((f) => window.vkDesktop.getPathForFile(f)).filter(Boolean);
    if (paths.length === 0) return;
    const res = await window.vkDesktop.importLocalAudioFiles(paths);
    if (res.ok) {
      pushToast(`Импортировано файлов: ${res.imported}`, 'ok');
      void loadDownloads();
      setPage('downloads');
    } else {
      pushToast(res.error || 'Не удалось импортировать файлы', 'err');
    }
  };

  useEffect(() => {
    const sub = window.vkDesktop.onFileDrop;
    if (!sub) return;
    return sub((ev) => {
      if (ev.type === 'enter') {
        setDragActive(true);
      } else if (ev.type === 'leave') {
        setDragActive(false);
      } else if (ev.type === 'drop') {
        setDragActive(false);
        const paths = ev.paths ?? [];
        if (paths.length === 0) return;
        void window.vkDesktop.importLocalAudioFiles(paths).then((res) => {
          if (res.ok) {
            pushToast(`Импортировано файлов: ${res.imported}`, 'ok');
            void loadDownloads();
            setPage('downloads');
          } else {
            pushToast(res.error || 'Не удалось импортировать файлы', 'err');
          }
        });
      }
    });
  }, []);

  const handleTitlebarMouseDown = (e: MouseEvent<HTMLElement>) => {
    if (e.button !== 0 || !window.vkDesktop.startDragging) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, select, a, .tb-search')) return;
    if (e.detail === 2) {
      window.vkDesktop.maximize();
      return;
    }
    window.vkDesktop.startDragging();
  };

  const openCatalogBlock = useCallback(async (blk: {
    id: string;
    title: string;
    subtitle?: string;
    sectionId?: string;
    dataType: 'audios' | 'playlists' | 'recommended_playlists';
    layout?: string;
    tracks: VkTrack[];
    playlists: VkPlaylist[];
    recommendedPlaylists?: VkCatalogRecommendedPlaylist[];
  }) => {
    homeScrollTopRef.current = stageRef.current?.scrollTop ?? 0;
    const reqId = ++catalogBlockReqRef.current;
    const isRecPlaylists = blk.dataType === 'recommended_playlists';
    const isPlaylists = blk.dataType === 'playlists';
    const initialTracks = isPlaylists || isRecPlaylists ? [] : blk.tracks.filter((t) => !dislikedKeysRef.current.has(t.key));
    const initialPlaylists = isPlaylists ? blk.playlists : [];
    const initialRecPlaylists = isRecPlaylists ? blk.recommendedPlaylists ?? [] : [];
    const view: CatalogBlockView = {
      id: blk.id,
      title: blk.title,
      subtitle: blk.subtitle,
      sectionId: blk.sectionId,
      dataType: isRecPlaylists ? 'recommended_playlists' : isPlaylists ? 'playlists' : 'audios',
      layout: blk.layout,
      tracks: initialTracks,
      playlists: initialPlaylists,
      recommendedPlaylists: initialRecPlaylists,
    };
    setCatalogBlockFilter('');
    setActiveCatalogBlock(view);
    setPage('catalog-block');

    if (!blk.sectionId) {
      setCatalogBlockLoading(false);
      return;
    }

    setCatalogBlockLoading(true);
    try {
      const res = await window.vkDesktop.getCatalog(blk.sectionId);
      if (catalogBlockReqRef.current !== reqId) return;
      if (isRecPlaylists) {
        const mergedRec: VkCatalogRecommendedPlaylist[] = [];
        const seenRec = new Set<string>();
        for (const b of res.blocks || []) {
          if (b.dataType !== 'recommended_playlists') continue;
          for (const rp of b.recommendedPlaylists || []) {
            if (seenRec.has(rp.playlist.key)) continue;
            seenRec.add(rp.playlist.key);
            mergedRec.push(rp);
          }
        }
        if (mergedRec.length > 0) {
          setActiveCatalogBlock((prev) =>
            prev && prev.id === blk.id ? { ...prev, recommendedPlaylists: mergedRec } : prev
          );
        }
      } else if (isPlaylists) {
        const mergedPl: VkPlaylist[] = [];
        const seenPl = new Set<string>();
        for (const b of res.blocks || []) {
          if (b.dataType !== 'playlists') continue;
          for (const pl of b.playlists || []) {
            if (seenPl.has(pl.key)) continue;
            seenPl.add(pl.key);
            mergedPl.push(pl);
          }
        }
        if (mergedPl.length > 0) {
          setActiveCatalogBlock((prev) =>
            prev && prev.id === blk.id ? { ...prev, playlists: mergedPl } : prev
          );
        }
      } else {
        const merged: VkTrack[] = [];
        const seen = new Set<string>();
        for (const b of res.blocks || []) {
          if (b.dataType !== 'audios') continue;
          for (const t of b.tracks || []) {
            if (dislikedKeysRef.current.has(t.key) || seen.has(t.key)) continue;
            seen.add(t.key);
            merged.push(t);
          }
        }
        if (merged.length > 0) {
          setActiveCatalogBlock((prev) =>
            prev && prev.id === blk.id ? { ...prev, tracks: merged } : prev
          );
        }
      }
    } catch {
      // Keep preview items if section fetch fails
    } finally {
      if (catalogBlockReqRef.current === reqId) {
        setCatalogBlockLoading(false);
      }
    }
  }, []);

  const filteredCatalogBlockRecPlaylists = useMemo(() => {
    const list = activeCatalogBlock?.recommendedPlaylists ?? [];
    const q = catalogBlockFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (rp) =>
        rp.playlist.title.toLowerCase().includes(q) ||
        (rp.ownerName || '').toLowerCase().includes(q) ||
        rp.tracks.some(
          (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
        )
    );
  }, [activeCatalogBlock, catalogBlockFilter]);

  const filteredCatalogBlockTracks = useMemo(() => {
    const list = activeCatalogBlock?.tracks ?? [];
    const q = catalogBlockFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
    );
  }, [activeCatalogBlock, catalogBlockFilter]);

  const filteredCatalogBlockPlaylists = useMemo(() => {
    const list = activeCatalogBlock?.playlists ?? [];
    const q = catalogBlockFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (pl) =>
        pl.title.toLowerCase().includes(q) ||
        (pl.authorName || '').toLowerCase().includes(q) ||
        (pl.subtitle || '').toLowerCase().includes(q)
    );
  }, [activeCatalogBlock, catalogBlockFilter]);

  const catalogBlockHeading = useMemo(() => {
    if (!activeCatalogBlock) return '';
    const title = activeCatalogBlock.title.trim();
    const sub = activeCatalogBlock.subtitle?.trim();
    if (title.toLowerCase().includes('похоже') && sub) {
      return `Похоже на ${sub}`;
    }
    return title || 'Подборка';
  }, [activeCatalogBlock]);

  const openPlaylist = async (pl: VkPlaylist, append = false) => {
    if (append && playlistLoading) return;
    const reqId = ++playlistReqIdRef.current;
    setPlaylistLoading(true);
    if (!append) {
      setPage('playlists');
      setActiveCustomPlId(null);
      setActivePlaylist(pl);
      setPlaylistTracks([]);
      setPlaylistOffset(0);
      setPlaylistHasMore(false);
      setPlaylistFilterText('');
      setPlaylistSortMode('default');
    }
    const offset = append ? playlistOffset : 0;
    const res = await window.vkDesktop.getPlaylistTracks(pl.ownerId, pl.playlistId, pl.accessHash, offset);
    if (playlistReqIdRef.current !== reqId) return;
    setPlaylistTracks((prev) => (append ? dedupeTracks(prev, res.tracks) : res.tracks));
    setPlaylistOffset(res.nextOffset);
    setPlaylistHasMore(res.hasMore);
    setPlaylistLoading(false);
  };

  const handleDownload = async (track: VkTrack) => {
    if (downloadingKeys.has(track.key)) return;
    setDownloadingKeys((prev) => {
      const next = new Set(prev);
      next.add(track.key);
      return next;
    });
    pushToast(`Скачиваем «${track.title}»...`, 'info');
    try {
      const res = await window.vkDesktop.downloadTrack(track);
      if (res.ok) {
        pushToast(`Сохранено: ${track.artist} — ${track.title}`, 'ok');
        void loadDownloads();
      } else {
        pushToast(res.error || 'Ошибка скачивания', 'err');
      }
    } finally {
      setDownloadingKeys((prev) => {
        const next = new Set(prev);
        next.delete(track.key);
        return next;
      });
    }
  };

  const handleCycleVisualizerMode = () => {
    const order: VisualizerMode[] = ['bars', 'wave', 'halo', 'mirror'];
    const next = order[(order.indexOf(visualizerMode) + 1) % order.length];
    void updateSettings({ visualizerMode: next });
    const labels: Record<VisualizerMode, string> = {
      bars: 'Спектр',
      wave: 'Волна',
      halo: 'Ореол',
      mirror: 'Зеркало',
    };
    pushToast(`Визуализатор: ${labels[next]}`, 'info');
  };

  const showVolTipTemporarily = () => {
    setVolWheelTip(true);
    if (volTipTimerRef.current !== null) window.clearTimeout(volTipTimerRef.current);
    volTipTimerRef.current = window.setTimeout(() => {
      volTipTimerRef.current = null;
      setVolWheelTip(false);
    }, 1100);
  };

  const handleExportBackup = async () => {
    if (!settings) return;
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings,
      customPlaylists,
      history,
      stats,
    };
    const res = await window.vkDesktop.exportBackup(JSON.stringify(payload, null, 2));
    if (res.ok) pushToast('Резервная копия сохранена', 'ok');
    else if (res.error) pushToast(res.error, 'err');
  };

  const handleImportBackup = async () => {
    const res = await window.vkDesktop.importBackup();
    if (!res.ok || !res.json) {
      if (res.error) pushToast(res.error, 'err');
      return;
    }
    try {
      const parsed = JSON.parse(res.json) as {
        settings?: SettingsPatch;
        customPlaylists?: CustomPlaylist[];
        history?: VkTrack[];
        stats?: ListeningStats;
      };
      if (parsed.settings) {
        const next = await updateSettings(parsed.settings);
        setCssDraft(next.customCss || '');
        setClientIdDraft(next.discordRpc.clientId || '');
      }
      if (Array.isArray(parsed.customPlaylists)) saveCustomPlaylists(parsed.customPlaylists);
      if (Array.isArray(parsed.history)) {
        setHistory(parsed.history.slice(0, 100));
        localStorage.setItem(HISTORY_KEY, JSON.stringify(parsed.history.slice(0, 100)));
      }
      if (
        parsed.stats &&
        Array.isArray(parsed.stats.hours) &&
        parsed.stats.hours.length === 24 &&
        parsed.stats.tracks &&
        typeof parsed.stats.tracks === 'object' &&
        parsed.stats.artists &&
        typeof parsed.stats.artists === 'object'
      ) {
        const mergedStats: ListeningStats = {
          ...EMPTY_STATS,
          ...parsed.stats,
          hours: parsed.stats.hours,
          tracks: parsed.stats.tracks,
          artists: parsed.stats.artists,
        };
        setStats(mergedStats);
        localStorage.setItem(STATS_KEY, JSON.stringify(mergedStats));
      }
      pushToast('Резервная копия восстановлена!', 'ok');
    } catch {
      pushToast('Некорректный файл резервной копии', 'err');
    }
  };

  const handleBatchDownload = async (tracks: VkTrack[]) => {
    if (batchProgress || tracks.length === 0) return;
    batchCancelRef.current = false;
    setBatchProgress({ done: 0, total: tracks.length, ok: 0 });
    let ok = 0;
    let done = 0;
    for (const track of tracks) {
      if (batchCancelRef.current) break;
      const res = await window.vkDesktop.downloadTrack(track);
      done += 1;
      if (res.ok) ok += 1;
      setBatchProgress({ done, total: tracks.length, ok });
    }
    setBatchProgress(null);
    void loadDownloads();
    pushToast(
      batchCancelRef.current
        ? `Загрузка отменена (${ok} из ${done} сохранено)`
        : `Скачано: ${ok} из ${tracks.length}`,
      ok > 0 ? 'ok' : 'err'
    );
  };

  const handlePickDownloadsDir = async () => {
    const picked = await window.vkDesktop.pickFolder();
    if (!picked) return;
    await updateSettings({ downloadsDir: picked });
    void loadDownloads();
    pushToast('Папка загрузок обновлена', 'ok');
  };

  const handleAddOrDelete = async (track: VkTrack, mode: 'library' | 'external' | 'offline') => {
    if (mode === 'offline' && track.localPath) {
      const ok = await window.vkDesktop.deleteDownloadedTrack(track.localPath);
      if (ok) {
        setDownloads((prev) => prev.filter((t) => t.localPath !== track.localPath));
        pushToast('Файл удалён с ПК', 'ok');
      }
      return;
    }
    const matched = findLibraryMatch(track, libraryIndex);
    if (mode === 'library' || (mode === 'external' && matched)) {
      const target = matched ?? track;
      const res = await window.vkDesktop.deleteTrack(target);
      if (res.ok) {
        setMyTracks((prev) => {
          const next = prev.filter((t) => t.key !== track.key && t.key !== target.key);
          writeCachedMyTracks(authUserIdRef.current, next);
          return next;
        });
        pushToast('Трек удалён из библиотеки', 'info');
      } else {
        pushToast(res.error || 'Не удалось удалить трек', 'err');
      }
    } else {
      const res = await window.vkDesktop.addTrack(track);
      if (res.ok) {
        const nextOwner = res.audioId && auth.user?.id ? auth.user.id : track.ownerId;
        const nextAudio = res.audioId ?? track.audioId;
        const nextKey = res.audioId && auth.user?.id ? `${auth.user.id}_${res.audioId}` : track.key;
        const addedTrack: VkTrack = {
          ...track,
          ownerId: nextOwner,
          audioId: nextAudio,
          key: nextKey,
          isInLibrary: true,
        };
        setMyTracks((prev) => {
          if (prev.some((t) => t.key === addedTrack.key || t.key === track.key)) return prev;
          const next = [addedTrack, ...prev];
          writeCachedMyTracks(authUserIdRef.current, next);
          return next;
        });
        pushToast('Добавлено в «Мою музыку»', 'ok');
      } else {
        pushToast(res.error || 'Не удалось добавить трек', 'err');
      }
    }
  };

  keyStateRef.current.toggleLikeCurrent = () => {
    const tr = engine.state.currentTrack;
    if (!tr || tr.localPath || tr.isRadio || !auth.authenticated) return;
    void handleAddOrDelete(tr, checkInLibrary(tr) ? 'library' : 'external');
  };
  keyStateRef.current.dislikeCurrent = () => {
    const tr = engine.state.currentTrack;
    if (!tr || tr.localPath || tr.isRadio) return;
    handleDislikeTrack(tr);
  };

  const refreshVisibleTracks = useCallback(() => {
    if (auth.authenticated) {
      void loadMyTracks(false);
      if (activePlaylist) void openPlaylist(activePlaylist, false);
    }
    engine.reloadCurrent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.authenticated, activePlaylist]);

  const handleOverrideSaved = async () => {
    setOverrides(await window.vkDesktop.fckListOverrides());
    setFck(await window.vkDesktop.fckGetState());
    pushToast('Подмена сохранена', 'ok');
    refreshVisibleTracks();
  };

  const handleFckRefresh = async () => {
    setFckUpdating(true);
    pushToast('Обновляю базу FckCensor...', 'info');
    const res = await window.vkDesktop.fckRefreshDatabase();
    setFckUpdating(false);
    setFck(await window.vkDesktop.fckGetState());
    if (res.ok) {
      pushToast('База FckCensor обновлена!', 'ok');
      refreshVisibleTracks();
    } else {
      pushToast(res.error || 'Ошибка обновления базы', 'err');
    }
  };

  const handleFckToggle = async (patch: Partial<FckCensorSettings>) => {
    setFck(await window.vkDesktop.fckUpdateSettings(patch));
    if (
      patch.enabled !== undefined ||
      patch.nameMatch !== undefined ||
      patch.lite !== undefined ||
      patch.insertTracks !== undefined
    ) {
      refreshVisibleTracks();
    }
  };

  const toggleAlwaysOnTop = async () => {
    const next = await window.vkDesktop.setAlwaysOnTop(!pinned);
    setPinned(next);
    pushToast(next ? 'Окно закреплено поверх всех' : 'Закрепление снято', 'info');
  };

  const openContextMenu = (track: VkTrack, x: number, y: number, mode: 'library' | 'external' | 'offline') => {
    setContextMenu({
      track,
      x,
      y,
      mode,
      inLibrary: checkInLibrary(track),
    });
  };

  const savedPlaylistKeys = useMemo(() => new Set(playlists.map((p) => p.key)), [playlists]);

  const handleToggleSavePlaylist = useCallback(
    async (pl: VkPlaylist) => {
      const saved = savedPlaylistKeys.has(pl.key);
      try {
        const res = saved
          ? await window.vkDesktop.deletePlaylist(pl.ownerId, pl.playlistId)
          : await window.vkDesktop.followPlaylist(pl.ownerId, pl.playlistId, pl.accessHash);
        if (res.ok) {
          pushToast(saved ? 'Удалено из «Плейлистов»' : 'Добавлено в «Плейлисты» VK', saved ? 'info' : 'ok');
          void loadPlaylists();
        } else {
          pushToast(res.error || 'Не удалось обновить плейлист', 'err');
        }
      } catch {
        pushToast('Ошибка при обновлении плейлиста', 'err');
      }
    },
    [savedPlaylistKeys, pushToast, loadPlaylists]
  );

  const handleSharePlaylist = useCallback(
    (pl: VkPlaylist) => {
      const kind = pl.albumType === 'album' ? 'album' : 'playlist';
      const url = `https://vk.com/music/${kind}/${pl.ownerId}_${pl.playlistId}${pl.accessHash ? `_${pl.accessHash}` : ''}`;
      void navigator.clipboard?.writeText(url).then(() => {
        pushToast('Ссылка скопирована', 'ok');
      });
    },
    [pushToast]
  );

  const collapsed = Boolean(settings?.sidebarCollapsed);
  const fckOn = Boolean(fck?.installed && fck.settings.enabled);
  const isMusicPage =
    page === 'home' ||
    page === 'my' ||
    page === 'playlists' ||
    page === 'search' ||
    page === 'recoms' ||
    page === 'recoms-settings' ||
    page === 'catalog-block' ||
    page === 'popular' ||
    page === 'artist';

  const remoteCount = Number(fck?.remoteMeta?.count ?? 0);
  const yMatchable = Number(fck?.yandexMeta?.matchable ?? 0);
  const yTotal = Number(fck?.yandexMeta?.total ?? remoteCount) || 0;
  const yError = typeof fck?.yandexMeta?.error === 'string' ? fck.yandexMeta.error : '';
  const yNeedsToken =
    Boolean(yError) &&
    (fck?.yandexMeta?.authError === true || /HTTP\s*(?:401|403)\b/.test(yError));

  const sleepLabel =
    engine.state.sleepMode === 'track'
      ? 'Трек'
      : engine.state.sleepRemainingSec > 0
      ? `${Math.ceil(engine.state.sleepRemainingSec / 60)}м`
      : '';

  if (miniMode) {
    return (
      <MiniPlayer
        track={engine.state.currentTrack}
        isPlaying={engine.state.isPlaying}
        isLoading={engine.state.isLoading}
        subscribeTime={engine.subscribeTime}
        getPlaybackTime={engine.getPlaybackTime}
        duration={engine.state.duration}
        lyrics={lyrics}
        lyricOffsetMs={lyricOffsetMs}
        visualizerEnabled={visualizerEnabled}
        visualizerMode={visualizerMode}
        isInLibrary={Boolean(engine.state.currentTrack && checkInLibrary(engine.state.currentTrack))}
        onToggleLike={() => {
          const tr = engine.state.currentTrack;
          if (!tr || tr.isRadio || tr.localPath) return;
          void handleAddOrDelete(tr, checkInLibrary(tr) ? 'library' : 'external');
        }}
        getAnalyser={engine.getAnalyser}
        volume={engine.state.muted ? 0 : engine.state.volume}
        onVolumeChange={engine.setVolume}
        onTogglePlay={engine.togglePlayPause}
        onNext={engine.playNext}
        onPrev={engine.playPrev}
        onSeek={engine.seek}
        onExpand={() => void toggleMiniMode()}
      />
    );
  }

  const activeCustomPlaylist = customPlaylists.find((p) => p.id === activeCustomPlId) ?? null;

  const playerBarStyle = settings?.playerBarStyle === 'capsule' ? 'capsule' : 'classic';

  return (
    <div
      className="vkx-app"
      data-page={page}
      data-playerbar={playerBarStyle}
      data-compact={settings?.compactMode ? 'true' : 'false'}
      data-reduced={settings?.reducedEffects ? 'true' : 'false'}
      onDragEnter={handleDragEnter}
      onDragOver={(e) => {
        if (isFileDrag(e)) e.preventDefault();
      }}
      onDragLeave={handleDragLeave}
      onDrop={(e) => void handleDropFiles(e)}
    >
      <VkGarland
        enabled={settings?.garland !== false && !focusOpen}
        reducedEffects={Boolean(settings?.reducedEffects)}
      />
      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-card">
            <IconUpload size={40} />
            <h2>Отпустите аудиофайлы</h2>
            <p>MP3, FLAC, M4A, WAV, OGG, AAC — добавятся в «Скачанные»</p>
          </div>
        </div>
      )}

      {/* Top Titlebar */}
      <header
        className="titlebar"
        onMouseDown={handleTitlebarMouseDown}
        onDoubleClick={(e) => {
          if (window.vkDesktop.startDragging) return;
          const target = e.target as HTMLElement | null;
          if (!target?.closest('button, input, textarea, select, a, .tb-search')) {
            window.vkDesktop.maximize();
          }
        }}
      >
        <div className="tb-left">
          <div className="tb-brand">
            <span className="tb-logo">V</span>
            <span>Vexa</span>
          </div>
          {auth.authenticated && (
            <div className="tb-search-wrap" ref={liveSearchWrapRef}>
              <form
                className="tb-search"
                onSubmit={(e) => {
                  setLiveSearchOpen(false);
                  handleSearch(e);
                }}
              >
                <IconSearch size={14} />
                <input
                  ref={searchInputRef}
                  placeholder="Поиск треков и артистов..."
                  value={searchQuery}
                  onFocus={() => setLiveSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setLiveSearchOpen(true);
                  }}
                />
              </form>
              {liveSearchOpen && searchQuery.trim().length >= 2 && (
                <div className="live-search-pop">
                  {liveSearchLoading && liveArtists.length === 0 && liveTracks.length === 0 ? (
                    <div className="live-search-empty">Ищем...</div>
                  ) : liveArtists.length === 0 && liveTracks.length === 0 ? (
                    <div className="live-search-empty">Ничего не найдено</div>
                  ) : (
                    <>
                      {liveArtists.length > 0 && (
                        <div className="live-search-artists">
                          {liveArtists.map((a) => (
                            <button
                              key={a.id || a.name}
                              type="button"
                              className="live-search-artist"
                              onClick={() => {
                                setLiveSearchOpen(false);
                                handleArtistClick(a.name, a.id);
                              }}
                            >
                              {a.photoUrl ? (
                                <img src={a.photoUrl} alt="" />
                              ) : (
                                <span className="live-search-avatar-fb">{a.name.slice(0, 1)}</span>
                              )}
                              <span>{a.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {liveTracks.length > 0 && (
                        <div className="live-search-tracks">
                          {liveTracks.map((t, ti) => (
                            <button
                              key={t.key}
                              type="button"
                              className="live-search-track"
                              onClick={() => {
                                setLiveSearchOpen(false);
                                playTracks(liveTracks, ti);
                              }}
                            >
                              {t.coverUrl ? (
                                <img src={t.coverUrl} alt="" />
                              ) : (
                                <span className="live-search-cover-fb"><IconTrackNote size={16} /></span>
                              )}
                              <span className="live-search-track-meta">
                                <span className="live-search-track-title">{t.title}</span>
                                <span className="live-search-track-artist">{t.artist}</span>
                              </span>
                              <span className="live-search-track-dur">{formatTime(t.duration)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        className="live-search-all"
                        onClick={() => {
                          setLiveSearchOpen(false);
                          void runSearch(searchQuery, false);
                        }}
                      >
                        Показать все результаты →
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="tb-right">
          {updateInfo?.available && updateInfo.version && (
            <button
              className="tb-update-pill"
              title={`Доступно обновление Vexa v${updateInfo.version} — открыть`}
              onClick={() => setPage('settings')}
            >
              ↑ v{updateInfo.version}
            </button>
          )}
          {batchProgress && (
            <button
              className="tb-batch-pill"
              title="Нажмите, чтобы отменить загрузку"
              onClick={() => { batchCancelRef.current = true; }}
            >
              <IconDownload size={12} />
              <span>{batchProgress.done} / {batchProgress.total}</span>
              <IconClose size={11} />
            </button>
          )}

          <div className="win-controls">
            <button
              className="win-btn"
              title="Мини-плеер"
              onClick={() => void toggleMiniMode()}
            >
              <IconMiniPlayer size={13} />
            </button>
            <button
              className={`win-btn ${pinned ? 'pinned' : ''}`}
              title={pinned ? 'Открепить окно' : 'Поверх всех окон'}
              onClick={() => void toggleAlwaysOnTop()}
            >
              <IconPin size={13} />
            </button>
            <button className="win-btn" onClick={() => window.vkDesktop.minimize()}>
              <svg width="11" height="11" viewBox="0 0 12 12"><rect x="1" y="5.5" width="10" height="1" fill="currentColor" /></svg>
            </button>
            <button className="win-btn" onClick={() => window.vkDesktop.maximize()}>
              {maximized ? (
                <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.1">
                  <rect x="1.5" y="3.5" width="7" height="7" /><path d="M3.5 3.5V1.5h7v7H8.5" />
                </svg>
              ) : (
                <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.1">
                  <rect x="1.5" y="1.5" width="9" height="9" />
                </svg>
              )}
            </button>
            <button className="win-btn close" onClick={() => window.vkDesktop.close()}>
              <IconClose size={13} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Body */}
      <div className="vkx-body">
        <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
          <div className="sb-head">
            {!collapsed && <span className="sb-section-title">Медиатека</span>}
            <button
              className="icon-btn"
              title={collapsed ? 'Развернуть' : 'Свернуть'}
              onClick={() => {
              const next = !collapsed;
              setSettings((prev) => (prev ? { ...prev, sidebarCollapsed: next } : prev));
              if (sidebarTimerRef.current !== null) window.clearTimeout(sidebarTimerRef.current);
              sidebarTimerRef.current = window.setTimeout(() => {
                sidebarTimerRef.current = null;
                void window.vkDesktop.updateSettings({ sidebarCollapsed: next });
              }, 220);
            }}
            >
              {collapsed ? <IconChevronRight size={15} /> : <IconChevronLeft size={15} />}
            </button>
          </div>

          <nav className="sb-nav">
            {[
              { id: 'home' as const, label: 'Главная', icon: <IconHome size={17} /> },
              { id: 'my' as const, label: 'Моя музыка', icon: <IconMusic size={17} /> },
              { id: 'playlists' as const, label: 'Плейлисты', icon: <IconPlaylists size={17} /> },
              { id: 'history' as const, label: 'История', icon: <IconHistory size={17} /> },
              { id: 'stats' as const, label: 'Статистика', icon: <IconBarChart size={17} /> },
              { id: 'downloads' as const, label: 'Скачанные', icon: <IconDownload size={17} /> },
            ].map((item) => (
              <button
                key={item.id}
                className={`sb-item ${page === item.id ? 'active' : ''} ${item.id === 'my' && dragOverTarget === 'sb-my' ? 'drop-target-over' : ''}`}
                title={collapsed ? item.label : undefined}
                onDragOver={
                  item.id === 'my'
                    ? (e) => {
                        if (!isTrackDrag(e)) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'copy';
                        if (dragOverTarget !== 'sb-my') setDragOverTarget('sb-my');
                      }
                    : undefined
                }
                onDragLeave={
                  item.id === 'my'
                    ? () => {
                        if (dragOverTarget === 'sb-my') setDragOverTarget(null);
                      }
                    : undefined
                }
                onDrop={
                  item.id === 'my'
                    ? (e) => {
                        const track = extractDraggedTrack(e);
                        setDragOverTarget(null);
                        if (!track) return;
                        e.preventDefault();
                        if (checkInLibrary(track)) {
                          pushToast('Трек уже в «Моей музыке»', 'info');
                        } else {
                          void handleAddOrDelete(track, 'external');
                        }
                      }
                    : undefined
                }
                onClick={() => {
                  if (page === 'home' && item.id !== 'home') {
                    homeScrollTopRef.current = stageRef.current?.scrollTop ?? 0;
                  }
                  setPage(item.id);
                  if (item.id === 'playlists') {
                    setActivePlaylist(null);
                    setActiveCustomPlId(null);
                  }
                  if (item.id === 'downloads') void loadDownloads();
                }}
              >
                <span className="sb-icon">{item.icon}</span>
                {!collapsed && <span>{item.label}</span>}
                {!collapsed && item.id === 'downloads' && downloads.length > 0 && (
                  <span className="sb-count">{downloads.length}</span>
                )}
                {!collapsed && item.id === 'history' && history.length > 0 && (
                  <span className="sb-count">{history.length}</span>
                )}
              </button>
            ))}

            {/* #2 Pinned Playlists in Sidebar */}
            {auth.authenticated && pinnedPlaylists.length > 0 && (
              <div className="sb-pinned-section">
                {!collapsed && <div className="sb-section sb-pinned-label">ЗАКРЕПЛЁННЫЕ</div>}
                {pinnedPlaylists.map((pin) => {
                  const isPinPlaying = playingPlaylistKey === pin.key && engine.state.isPlaying;
                  const canDrop =
                    pin.kind === 'custom' || Boolean(pin.vkPlaylist?.canEdit);
                  return (
                    <div
                      key={pin.key}
                      className={`sb-item sb-pinned-item ${isPinPlaying ? 'active' : ''} ${dragOverTarget === `pin:${pin.key}` ? 'drop-target-over' : ''}`}
                      title={collapsed ? pin.title : undefined}
                      onDragOver={
                        canDrop
                          ? (e) => {
                              if (!isTrackDrag(e)) return;
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'copy';
                              if (dragOverTarget !== `pin:${pin.key}`) setDragOverTarget(`pin:${pin.key}`);
                            }
                          : undefined
                      }
                      onDragLeave={
                        canDrop
                          ? () => {
                              if (dragOverTarget === `pin:${pin.key}`) setDragOverTarget(null);
                            }
                          : undefined
                      }
                      onDrop={
                        canDrop
                          ? (e) => {
                              const track = extractDraggedTrack(e);
                              setDragOverTarget(null);
                              if (!track) return;
                              e.preventDefault();
                              if (pin.kind === 'custom' && pin.customId) {
                                addTrackToCustomPlaylist(pin.customId, track);
                              } else if (pin.vkPlaylist) {
                                void window.vkDesktop
                                  .addToVkPlaylist(pin.vkPlaylist.playlistId, pin.vkPlaylist.ownerId, track)
                                  .then((res) => {
                                    if (res.ok) {
                                      pushToast(`Добавлено в «${pin.title}»`, 'ok');
                                      void loadPlaylists();
                                    } else {
                                      pushToast(res.error || 'Не удалось добавить', 'err');
                                    }
                                  });
                              }
                            }
                          : undefined
                      }
                      onClick={() => {
                        if (pin.kind === 'custom' && pin.customId) {
                          setActivePlaylist(null);
                          setActiveCustomPlId(pin.customId);
                          setPage('playlists');
                        } else if (pin.vkPlaylist) {
                          setPlaylistReturnPage(page === 'home' ? 'home' : 'playlists');
                          setActiveCustomPlId(null);
                          setPage('playlists');
                          void openPlaylist(pin.vkPlaylist, false);
                        }
                      }}
                    >
                      {pin.coverUrl ? (
                        <img className="sb-pin-cover" src={pin.coverUrl} alt="" />
                      ) : (
                        <span
                          className="sb-pin-cover fallback"
                          style={pin.accent ? { background: pin.accent } : undefined}
                        >
                          <IconMusic size={12} />
                        </span>
                      )}
                      {!collapsed && <span className="sb-pin-title">{pin.title}</span>}
                      {!collapsed && isPinPlaying && (
                        <span className="eq-bars mini" aria-hidden="true"><span /><span /><span /></span>
                      )}
                      {!collapsed && (
                        <button
                          type="button"
                          className="sb-pin-unpin"
                          title="Открепить"
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePinPlaylist(pin);
                          }}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {!collapsed && <div className="sb-divider-label">Система</div>}

            {[
              { id: 'settings' as const, label: 'Настройки', icon: <IconSettings size={17} /> },
            ].map((item) => (
              <button
                key={item.id}
                className={`sb-item ${page === 'settings' || page === 'fckcensor' || page === 'themes' || page === 'discord' ? 'active' : ''}`}
                title={collapsed ? item.label : undefined}
                onClick={() => {
                  setSettingsCategory('root');
                  setPage(item.id);
                }}
              >
                <span className="sb-icon">{item.icon}</span>
                {!collapsed && <span>{item.label}</span>}
              </button>
            ))}
          </nav>

          <div className="sb-profile">
            {auth.authenticated && auth.user ? (
              <div className="profile-card">
                {auth.user.avatarUrl ? (
                  <img className="profile-avatar" src={auth.user.avatarUrl} alt="" />
                ) : (
                  <div className="profile-avatar profile-avatar-fallback">{auth.user.name.slice(0, 1)}</div>
                )}
                {!collapsed && (
                  <div className="profile-meta">
                    <div className="profile-name">{auth.user.name}</div>
                    <button
                      className="link-btn"
                      onClick={() => {
                        try { localStorage.removeItem(MY_TRACKS_CACHE_KEY); } catch { /* ignore */ }
                        void window.vkDesktop.logout();
                      }}
                    >
                      <IconLogOut size={11} /> Выйти
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => setPage('home')}>
                {collapsed ? 'VK' : 'Войти'}
              </button>
            )}
          </div>
        </aside>

        {/* Center Stage */}
        <main className="stage" ref={stageRef}>
          {isMusicPage && !auth.authenticated ? (
            <LoginScreen key="login" />
          ) : page === 'home' ? (
            <HomePage
              cacheOwnerId={auth.user?.id ?? null}
              mixCategories={mixCategories}
              mixSettings={mixSettings}
              activeMixSettings={activeMixSession?.mixId === 'common' ? (activeMixSession.settings ?? {}) : null}
              activeSubmixKey={activeMixSession && activeMixSession.mixId !== 'common' ? `${activeMixSession.mixId}:${activeMixSession.entityId || ''}` : null}
              activeSubmixTitle={activeMixSession?.title ?? null}
              waveLoading={waveLoading}
              myTracks={myTracks}
              libraryKeys={myTrackKeys}
              isTrackInLibrary={checkInLibrary}
              playingPlaylistKey={playingPlaylistKey}
              dislikedKeys={dislikedKeys}
              downloadingKeys={downloadingKeys}
              playlists={playlists}
              customPlaylists={customPlaylists}
              recoms={recoms}
              popular={popular}
              history={history}
              downloads={downloads}
              stats={stats}
              currentTrack={engine.state.currentTrack}
              isPlaying={engine.state.isPlaying}
              markReplaced={markReplaced}
              getAnalyser={engine.getAnalyser}
              reducedEffects={Boolean(settings?.reducedEffects)}
              onStartMix={(nextCfg, label) => void startVkMix(nextCfg, label)}
              onStartSubmix={(submix) => void startSubmix(submix)}
              onStartWavePreset={(cfg, label) => void startWavePreset(cfg, label)}
              onResetMixSettings={resetMixSettings}
              onTogglePlayPause={engine.togglePlayPause}
              onOpenWaveModal={() => setWaveModalOpen(true)}
              onOpenRecomsSettings={() => {
                homeScrollTopRef.current = stageRef.current?.scrollTop ?? 0;
                setPage('recoms-settings');
              }}
              onNavigate={(nextPage) => {
                homeScrollTopRef.current = stageRef.current?.scrollTop ?? 0;
                setPage(nextPage);
                if (nextPage === 'playlists') {
                  setActivePlaylist(null);
                  setActiveCustomPlId(null);
                }
                if (nextPage === 'downloads') void loadDownloads();
              }}
              onOpenPlaylist={(pl) => {
                homeScrollTopRef.current = stageRef.current?.scrollTop ?? 0;
                setPlaylistReturnPage('home');
                setActiveCustomPlId(null);
                setPage('playlists');
                void openPlaylist(pl, false);
              }}
              onPlayPlaylistNow={(pl) => void playPlaylistNow(pl)}
              onOpenCatalogBlock={(blk) => void openCatalogBlock(blk)}
              savedPlaylistKeys={savedPlaylistKeys}
              onToggleSavePlaylist={(pl) => void handleToggleSavePlaylist(pl)}
              onSharePlaylist={handleSharePlaylist}
              onOpenCustomPlaylist={(plId) => {
                setActivePlaylist(null);
                setActiveCustomPlId(plId);
                setPage('playlists');
              }}
              onPlayList={playTracks}
              onOpenArtist={handleArtistClick}
              onDownload={(t) => void handleDownload(t)}
              onDislike={handleDislikeTrack}
              onStartRadio={(t) => void startTrackRadio(t)}
              onToggleLibrary={(t) =>
                void handleAddOrDelete(t, checkInLibrary(t) ? 'library' : 'external')
              }
              onSearchQuery={(q) => {
                setSearchQuery(q);
                void runSearch(q, false);
              }}
              onContextMenu={(t, x, y) =>
                openContextMenu(t, x, y, checkInLibrary(t) ? 'library' : 'external')
              }
            />
          ) : page === 'my' ? (
            <div className="page my-lib-page" key="page-my">
              <div className="my-lib-search-row">
                <div className="catalog-search-bar" style={{ flex: 1 }}>
                  <IconSearch size={16} />
                  <input
                    placeholder="Поиск по моим трекам"
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                  />
                  {filterText && (
                    <button
                      type="button"
                      className="catalog-search-clear"
                      title="Очистить"
                      onClick={() => setFilterText('')}
                    >
                      <IconClose size={14} />
                    </button>
                  )}
                </div>
                <VkSortDropdown value={sortMode} onChange={setSortMode} />
                <button
                  type="button"
                  className="btn"
                  title="Обновить библиотеку"
                  onClick={() => void loadMyTracks(false)}
                >
                  <IconRefresh size={14} />
                </button>
              </div>

              <SmartCarousel className="vk-sq-row my-lib-shelf" step={440}>
                <button type="button" className="vk-sq-card" onClick={() => setPage('stats')}>
                  <div className="vk-sq-art vk-sq-year">
                    <span className="vk-sq-year-num">26</span>
                  </div>
                  <div className="vk-sq-title">Итоги 2026</div>
                  <div className="vk-sq-sub">
                    {stats.totalPlays > 0 ? `${stats.totalPlays} прослуш.` : 'Статистика'}
                  </div>
                </button>

                <div
                  className="vk-sq-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => setPage('history')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setPage('history');
                    }
                  }}
                >
                  <TiltedCollage
                    tracks={history}
                    latestOnLeft
                    gradient="linear-gradient(135deg, #c084fc 0%, #db2777 100%)"
                  />
                  <div className="vk-sq-title">Недавнее</div>
                  <div className="vk-sq-sub">{history.length > 0 ? `${history.length} треков` : 'История'}</div>
                </div>

                <div
                  className="vk-sq-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActivePlaylist(null);
                    setActiveCustomPlId(null);
                    setPage('playlists');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActivePlaylist(null);
                      setActiveCustomPlId(null);
                      setPage('playlists');
                    }
                  }}
                >
                  <TiltedCollage
                    tracks={playlists.map((p) => ({
                      key: p.key,
                      ownerId: p.ownerId,
                      audioId: p.playlistId,
                      title: p.title,
                      artist: p.authorName,
                      duration: 0,
                      coverUrl: p.coverUrl,
                      thumbUrl: p.thumbUrl,
                      url: '',
                      isReplaced: false,
                      isRestricted: false,
                    }))}
                    gradient="linear-gradient(135deg, #60a5fa 0%, #4f46e5 100%)"
                    fallbackIcon={<IconPlaylists size={30} />}
                  />
                  <div className="vk-sq-title">Плейлисты</div>
                  <div className="vk-sq-sub">{playlists.length + customPlaylists.length} шт.</div>
                </div>

                <div
                  className="vk-sq-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActivePlaylist(null);
                    setActiveCustomPlId(null);
                    setPage('playlists');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActivePlaylist(null);
                      setActiveCustomPlId(null);
                      setPage('playlists');
                    }
                  }}
                >
                  <TiltedCollage
                    tracks={myAlbumsList.map((p) => ({
                      key: p.key,
                      ownerId: p.ownerId,
                      audioId: p.playlistId,
                      title: p.title,
                      artist: p.authorName,
                      duration: 0,
                      coverUrl: p.coverUrl,
                      thumbUrl: p.thumbUrl,
                      url: '',
                      isReplaced: false,
                      isRestricted: false,
                    }))}
                    gradient="linear-gradient(135deg, #fb923c 0%, #ea580c 100%)"
                    fallbackIcon={<IconMusic size={30} />}
                  />
                  <div className="vk-sq-title">Альбомы</div>
                  <div className="vk-sq-sub">{myAlbumsList.length} шт.</div>
                </div>

                {downloads.length > 0 && (
                  <div
                    className="vk-sq-card"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      void loadDownloads();
                      setPage('downloads');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void loadDownloads();
                        setPage('downloads');
                      }
                    }}
                  >
                    <TiltedCollage
                      tracks={downloads}
                      gradient="linear-gradient(135deg, #64748b 0%, #334155 100%)"
                      fallbackIcon={<IconDownload size={30} />}
                    />
                    <div className="vk-sq-title">Скачанные</div>
                    <div className="vk-sq-sub">{downloads.length} офлайн</div>
                  </div>
                )}
              </SmartCarousel>

              <div className="my-lib-section-head">
                <div className="my-lib-title-row">
                  <h1>Мои треки</h1>
                  <span className="my-lib-count">{filteredMyTracks.length}</span>
                </div>
                {filteredMyTracks.length > 0 && (
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn"
                      title="Перемешать"
                      onClick={() => shuffleTracks(filteredMyTracks)}
                    >
                      <IconShuffle size={15} /> Перемешать
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => playTracks(filteredMyTracks, 0)}
                    >
                      <IconPlay size={14} /> Слушать всё
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={Boolean(batchProgress)}
                      title="Скачать показанные треки на ПК"
                      onClick={() => void handleBatchDownload(filteredMyTracks)}
                    >
                      <IconDownload size={14} />
                    </button>
                  </div>
                )}
              </div>

              {myQuickChips.length > 1 && (
                <div className="my-lib-chips">
                  {myQuickChips.map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      className={`my-lib-chip ${myQuickChip === chip.id ? 'active' : ''}`}
                      onClick={() => setMyQuickChip(chip.id)}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              )}

              {myError && <div className="alert-err">{myError}</div>}
              {myLoading && myTracks.length === 0 ? (
                <div className="empty-state">Загружаем вашу библиотеку...</div>
              ) : (
                <>
                  <TrackList
                    tracks={filteredMyTracks}
                    currentKey={engine.state.currentTrack?.key ?? null}
                    isPlaying={engine.state.isPlaying}
                    markReplaced={markReplaced}
                    libraryKeys={myTrackKeys}
                    downloadingKeys={downloadingKeys}
                    onPlay={playTracks}
                    onOverride={setOverrideTarget}
                    onOpenSnippet={setSnippetTrack}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'library')}
                    onArtistClick={handleArtistClick}
                    customPlaylists={customPlaylists}
                    editableVkPlaylists={editableVkPlaylists}
                    onBulkAddToQueue={handleBulkAddToQueue}
                    onBulkDownload={(ts) => void handleBatchDownload(ts)}
                    onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
                    onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
                    onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
                    onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'library')}
                    mode="library"
                  />
                  {myHasMore && (
                    <button className="btn" style={{ alignSelf: 'center' }} disabled={myLoading} onClick={() => void loadMyTracks(true)}>
                      {myLoading ? 'Загрузка...' : 'Загрузить ещё'}
                    </button>
                  )}
                </>
              )}
            </div>
          ) : page === 'playlists' ? (
            <div className="page" key={`page-pl-${activePlaylist?.key || activeCustomPlId || 'root'}`}>
              {activePlaylist ? (
                <>
                  <div className="pl-hero">
                    {(activePlaylist.coverUrl || playlistTracks[0]?.coverUrl) && (
                      <div
                        className="pl-hero-bg"
                        style={{
                          backgroundImage: `url("${activePlaylist.coverUrl || playlistTracks[0]?.coverUrl}")`,
                        }}
                      />
                    )}
                    <div className="pl-hero-scrim" />
                    <button
                      className="pl-hero-back"
                      onClick={() => {
                        setActivePlaylist(null);
                        setPage(playlistReturnPage);
                      }}
                    >
                      <IconChevronLeft size={15} /> Назад
                    </button>
                    <div className="pl-hero-inner">
                      <div className="pl-hero-cover-wrap">
                        {activePlaylist.coverUrl || playlistTracks[0]?.coverUrl ? (
                          <img
                            className="pl-hero-cover"
                            src={activePlaylist.coverUrl || playlistTracks[0]?.coverUrl}
                            alt=""
                          />
                        ) : (
                          <div className="pl-hero-cover tr-cover-empty"><IconMusic size={44} /></div>
                        )}
                      </div>
                      <div className="pl-hero-info">
                        <div className="pl-hero-badges">
                          <span className="pl-hero-badge">
                            {activePlaylist.albumType === 'podcast'
                              ? 'ПОДКАСТ'
                              : activePlaylist.albumType === 'album' ||
                                activePlaylist.albumType === 'main_only' ||
                                activePlaylist.albumType === 'ep'
                              ? 'АЛЬБОМ'
                              : 'ПЛЕЙЛИСТ'}
                          </span>
                          {activePlaylist.year ? (
                            <span className="pl-hero-year">{activePlaylist.year}</span>
                          ) : null}
                        </div>
                        <h1 className="pl-hero-title">{activePlaylist.title}</h1>
                        <div className="pl-hero-meta">
                          {activePlaylist.authorName && (
                            <button
                              className="pl-hero-author"
                              onClick={() => handleArtistClick(activePlaylist.authorName.split(',')[0].trim())}
                            >
                              {activePlaylist.authorName}
                            </button>
                          )}
                          <span>
                            {playlistTracks.length > 0
                              ? `${playlistTracks.length}${activePlaylist.totalCount > playlistTracks.length ? ` из ${activePlaylist.totalCount}` : ''} треков`
                              : activePlaylist.totalCount > 0
                              ? `${activePlaylist.totalCount} треков`
                              : playlistLoading
                              ? 'Загрузка...'
                              : '0 треков'}
                          </span>
                          {playlistTotalSec > 0 && (
                            <span>· {formatHoursShort(playlistTotalSec)}</span>
                          )}
                        </div>
                        {activePlaylist.subtitle && (
                          <p className="pl-hero-desc">{activePlaylist.subtitle}</p>
                        )}
                        {playlistTracks.length > 0 && (
                          <div className="pl-hero-actions">
                            <button
                              className="btn btn-primary"
                              onClick={() => {
                                if (playingPlaylistKey === activePlaylist.key && engine.state.queue.length > 0) {
                                  engine.togglePlayPause();
                                } else {
                                  playTracks(playlistTracks, 0, activePlaylist.key);
                                }
                              }}
                            >
                              {playingPlaylistKey === activePlaylist.key && engine.state.isPlaying ? (
                                <><IconPause size={15} /> Пауза</>
                              ) : (
                                <><IconPlay size={15} /> Слушать</>
                              )}
                            </button>
                            <button className="btn" onClick={() => shuffleTracks(playlistTracks, activePlaylist.key)}>
                              <IconShuffle size={15} /> Перемешать
                            </button>
                            {!activePlaylist.canEdit && activePlaylist.albumType !== 'audiobook' && (() => {
                              const isFollowed = playlists.some((p) => p.key === activePlaylist.key);
                              return (
                                <button
                                  className="btn"
                                  onClick={() => {
                                    if (isFollowed) {
                                      void window.vkDesktop
                                        .deletePlaylist(activePlaylist.ownerId, activePlaylist.playlistId)
                                        .then((res) => {
                                          if (res.ok) {
                                            pushToast('Удалено из ваших плейлистов', 'info');
                                            void loadPlaylists();
                                          } else {
                                            pushToast(res.error || 'Не удалось удалить', 'err');
                                          }
                                        });
                                    } else {
                                      void window.vkDesktop
                                        .followPlaylist(
                                          activePlaylist.ownerId,
                                          activePlaylist.playlistId,
                                          activePlaylist.accessHash
                                        )
                                        .then((res) => {
                                          if (res.ok) {
                                            pushToast('Сохранено в «Плейлисты» VK', 'ok');
                                            void loadPlaylists();
                                          } else {
                                            pushToast(res.error || 'Не удалось сохранить', 'err');
                                          }
                                        });
                                    }
                                  }}
                                >
                                  {isFollowed ? <IconHeartFilled size={15} /> : <IconHeart size={15} />}
                                  {isFollowed ? ' В плейлистах' : ' Сохранить'}
                                </button>
                              );
                            })()}
                            <button
                              className="btn"
                              title={isPlaylistPinned(activePlaylist.key) ? 'Открепить из бокового меню' : 'Закрепить в боковом меню'}
                              onClick={() =>
                                togglePinPlaylist({
                                  key: activePlaylist.key,
                                  kind: 'vk',
                                  title: activePlaylist.title,
                                  coverUrl: activePlaylist.coverUrl || playlistTracks[0]?.coverUrl || '',
                                  vkPlaylist: activePlaylist,
                                })
                              }
                            >
                              {isPlaylistPinned(activePlaylist.key) ? 'Закреплён' : 'Закрепить'}
                            </button>
                            <button
                              className="btn"
                              disabled={Boolean(batchProgress)}
                              onClick={() => void handleBatchDownload(playlistTracks)}
                            >
                              <IconDownload size={15} /> Скачать все
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  {playlistTracks.length > 0 && (
                    <div className="filter-bar">
                      <div className="filter-input-wrap">
                        <IconSearch size={14} />
                        <input
                          placeholder="Поиск внутри плейлиста..."
                          value={playlistFilterText}
                          onChange={(e) => setPlaylistFilterText(e.target.value)}
                        />
                      </div>
                      <VkSortDropdown value={playlistSortMode} onChange={setPlaylistSortMode} />
                    </div>
                  )}
                  <TrackList
                    tracks={filteredPlaylistTracks}
                    currentKey={engine.state.currentTrack?.key ?? null}
                    isPlaying={engine.state.isPlaying}
                    markReplaced={markReplaced}
                    libraryKeys={myTrackKeys}
                    isTrackInLibrary={checkInLibrary}
                    downloadingKeys={downloadingKeys}
                    onPlay={(list, idx) => playTracks(list, idx, activePlaylist.key)}
                    onOverride={setOverrideTarget}
                    onOpenSnippet={setSnippetTrack}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
                    customPlaylists={customPlaylists}
                    editableVkPlaylists={editableVkPlaylists}
                    onBulkAddToQueue={handleBulkAddToQueue}
                    onBulkDownload={(ts) => void handleBatchDownload(ts)}
                    onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
                    onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
                    onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
                    onArtistClick={handleArtistClick}
                    onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'external')}
                    mode="external"
                  />
                  {playlistHasMore && (
                    <button
                      className="btn"
                      style={{ alignSelf: 'center' }}
                      disabled={playlistLoading}
                      onClick={() => void openPlaylist(activePlaylist, true)}
                    >
                      {playlistLoading ? 'Загрузка...' : 'Загрузить ещё'}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div className="page-head">
                    <div>
                      <h1>Плейлисты</h1>
                      <p className="page-sub">
                        {playlists.length} VK · {customPlaylists.length} моих подборок
                      </p>
                    </div>
                    <div className="btn-row">
                      <button className="btn btn-primary" onClick={() => setShowNewPlForm((v) => !v)}>
                        <IconFolderPlus size={14} /> Новая подборка
                      </button>
                      <button className="btn" onClick={() => void loadPlaylists()}>
                        <IconRefresh size={14} /> Обновить
                      </button>
                    </div>
                  </div>

                  {showNewPlForm && (
                    <form className="search-hero" onSubmit={createCustomPlaylist}>
                      <input
                        className="input"
                        placeholder="Название вашей подборки (например, Ночная дорога)..."
                        value={newPlName}
                        onChange={(e) => setNewPlName(e.target.value)}
                        autoFocus
                      />
                      <button className="btn btn-primary" type="submit">Создать</button>
                    </form>
                  )}

                  {activeCustomPlaylist ? (
                    <div className="custom-pl-view">
                      <div className="page-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <button className="btn" onClick={() => setActiveCustomPlId(null)}>
                            <IconChevronLeft size={15} /> Назад
                          </button>
                          <div>
                            {editingPlId === activeCustomPlaylist.id ? (
                              <form
                                style={{ display: 'flex', gap: 6 }}
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const nextName = editingPlTitle.trim();
                                  if (nextName) {
                                    saveCustomPlaylists(
                                      customPlaylists.map((p) =>
                                        p.id === activeCustomPlaylist.id ? { ...p, title: nextName } : p
                                      )
                                    );
                                    pushToast('Подборка переименована', 'ok');
                                  }
                                  setEditingPlId(null);
                                }}
                              >
                                <input
                                  className="input"
                                  value={editingPlTitle}
                                  onChange={(e) => setEditingPlTitle(e.target.value)}
                                  autoFocus
                                />
                                <button className="btn btn-primary" type="submit">OK</button>
                              </form>
                            ) : (
                              <h2
                                style={{ fontSize: 20, fontWeight: 800, cursor: 'pointer' }}
                                title="Нажмите, чтобы переименовать"
                                onClick={() => {
                                  setEditingPlId(activeCustomPlaylist.id);
                                  setEditingPlTitle(activeCustomPlaylist.title);
                                }}
                              >
                                {activeCustomPlaylist.title}
                              </h2>
                            )}
                            <p className="page-sub">{activeCustomPlaylist.tracks.length} треков</p>
                          </div>
                        </div>
                        <div className="btn-row">
                          {activeCustomPlaylist.tracks.length > 0 && (
                            <>
                              <button
                                className="btn btn-primary"
                                onClick={() => {
                                  const cKey = `cpl:${activeCustomPlaylist.id}`;
                                  if (playingPlaylistKey === cKey && engine.state.queue.length > 0) {
                                    engine.togglePlayPause();
                                  } else {
                                    playTracks(activeCustomPlaylist.tracks, 0, cKey);
                                  }
                                }}
                              >
                                {playingPlaylistKey === `cpl:${activeCustomPlaylist.id}` && engine.state.isPlaying ? (
                                  <><IconPause size={14} /> Пауза</>
                                ) : (
                                  <><IconPlay size={14} /> Слушать</>
                                )}
                              </button>
                              <button
                                className="btn"
                                onClick={() =>
                                  shuffleTracks(activeCustomPlaylist.tracks, `cpl:${activeCustomPlaylist.id}`)
                                }
                              >
                                <IconShuffle size={14} />
                              </button>
                            </>
                          )}
                          <button
                            className="btn"
                            onClick={() =>
                              togglePinPlaylist({
                                key: `cpl:${activeCustomPlaylist.id}`,
                                kind: 'custom',
                                title: activeCustomPlaylist.title,
                                coverUrl: activeCustomPlaylist.tracks[0]?.coverUrl || '',
                                accent: activeCustomPlaylist.accent,
                                customId: activeCustomPlaylist.id,
                              })
                            }
                          >
                            {isPlaylistPinned(`cpl:${activeCustomPlaylist.id}`) ? 'Закреплён' : 'Закрепить'}
                          </button>
                          <button className="btn btn-danger" onClick={() => deleteCustomPlaylist(activeCustomPlaylist.id)}>
                            <IconTrash size={14} /> Удалить
                          </button>
                        </div>
                      </div>
                      <TrackList
                        tracks={activeCustomPlaylist.tracks}
                        currentKey={engine.state.currentTrack?.key ?? null}
                        isPlaying={engine.state.isPlaying}
                        markReplaced={markReplaced}
                        libraryKeys={myTrackKeys}
                        onPlay={(list, idx) => playTracks(list, idx, `cpl:${activeCustomPlaylist.id}`)}
                        customPlaylists={customPlaylists}
                        editableVkPlaylists={editableVkPlaylists}
                        onBulkAddToQueue={handleBulkAddToQueue}
                        onBulkDownload={(ts) => void handleBatchDownload(ts)}
                        onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
                        onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
                        onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
                        onOverride={setOverrideTarget}
                        onOpenSnippet={setSnippetTrack}
                        onDownload={(t) => void handleDownload(t)}
                        onAddOrDelete={(t) => removeTrackFromCustomPlaylist(activeCustomPlaylist.id, t.key)}
                        onArtistClick={handleArtistClick}
                        onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'external')}
                        mode="library"
                      />
                    </div>
                  ) : (
                    <>
                      {customPlaylists.length > 0 && (
                        <>
                          <div className="section-label">Мои подборки</div>
                          <div className="pl-grid">
                            {customPlaylists.map((pl) => {
                              const cKey = `cpl:${pl.id}`;
                              const isPlPlaying = playingPlaylistKey === cKey && engine.state.isPlaying;
                              return (
                              <div
                                key={pl.id}
                                role="button"
                                tabIndex={0}
                                className={`pl-card vk-pl-card shine-card ${isPlPlaying ? 'is-playing' : ''} ${dragOverTarget === cKey ? 'drop-target-over' : ''}`}
                                onDragOver={(e) => {
                                  if (!isTrackDrag(e)) return;
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'copy';
                                  if (dragOverTarget !== cKey) setDragOverTarget(cKey);
                                }}
                                onDragLeave={() => {
                                  if (dragOverTarget === cKey) setDragOverTarget(null);
                                }}
                                onDrop={(e) => {
                                  const track = extractDraggedTrack(e);
                                  setDragOverTarget(null);
                                  if (!track) return;
                                  e.preventDefault();
                                  addTrackToCustomPlaylist(pl.id, track);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setActiveCustomPlId(pl.id);
                                  }
                                }}
                                onClick={() => setActiveCustomPlId(pl.id)}
                              >
                                <div className="vk-pl-cover-wrap">
                                  <div
                                    className="pl-cover custom-pl-cover"
                                    style={{ background: `linear-gradient(135deg, ${pl.accent}, rgba(14,14,24,0.9))` }}
                                  >
                                    <IconMusic size={28} />
                                  </div>
                                  {pl.tracks.length > 0 && (
                                    <button
                                      type="button"
                                      className={`quick-play-fab ${isPlPlaying ? 'playing' : ''}`}
                                      title={isPlPlaying ? `Пауза «${pl.title}»` : `Слушать «${pl.title}»`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (playingPlaylistKey === cKey && engine.state.queue.length > 0) {
                                          engine.togglePlayPause();
                                        } else {
                                          playTracks(pl.tracks, 0, cKey);
                                        }
                                      }}
                                    >
                                      {isPlPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
                                    </button>
                                  )}
                                </div>
                                <div className="pl-title">{pl.title}</div>
                                <div className="pl-sub">{pl.tracks.length} треков · Локальная</div>
                              </div>
                              );
                            })}
                          </div>
                        </>
                      )}

                      <div className="section-label">Плейлисты VK</div>
                      {playlists.length === 0 ? (
                        <div className="empty-state">Плейлисты не найдены</div>
                      ) : (
                        <div className="pl-grid">
                          {playlists.map((pl) => {
                            const isPlPlaying = playingPlaylistKey === pl.key && engine.state.isPlaying;
                            return (
                            <div
                              key={pl.key}
                              role="button"
                              tabIndex={0}
                              className={`pl-card vk-pl-card shine-card ${isPlPlaying ? 'is-playing' : ''} ${pl.canEdit && dragOverTarget === `vkpl:${pl.key}` ? 'drop-target-over' : ''}`}
                              onDragOver={
                                pl.canEdit
                                  ? (e) => {
                                      if (!isTrackDrag(e)) return;
                                      e.preventDefault();
                                      e.dataTransfer.dropEffect = 'copy';
                                      if (dragOverTarget !== `vkpl:${pl.key}`) setDragOverTarget(`vkpl:${pl.key}`);
                                    }
                                  : undefined
                              }
                              onDragLeave={
                                pl.canEdit
                                  ? () => {
                                      if (dragOverTarget === `vkpl:${pl.key}`) setDragOverTarget(null);
                                    }
                                  : undefined
                              }
                              onDrop={
                                pl.canEdit
                                  ? (e) => {
                                      const track = extractDraggedTrack(e);
                                      setDragOverTarget(null);
                                      if (!track) return;
                                      e.preventDefault();
                                      void window.vkDesktop
                                        .addToVkPlaylist(pl.playlistId, pl.ownerId, track)
                                        .then((res) => {
                                          if (res.ok) {
                                            pushToast(`Добавлено в VK плейлист «${pl.title}»`, 'ok');
                                            void loadPlaylists();
                                          } else {
                                            pushToast(res.error || 'Не удалось добавить', 'err');
                                          }
                                        });
                                    }
                                  : undefined
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setPlaylistReturnPage('playlists');
                                  void openPlaylist(pl, false);
                                }
                              }}
                              onClick={() => {
                                setPlaylistReturnPage('playlists');
                                void openPlaylist(pl, false);
                              }}
                            >
                              <div className="vk-pl-cover-wrap">
                                {pl.coverUrl ? (
                                  <img className="pl-cover" src={pl.coverUrl} alt="" loading="lazy" />
                                ) : (
                                  <div className="pl-cover tr-cover-empty"><IconPlaylists size={28} /></div>
                                )}
                                <PlaylistCoverOverlay
                                  playlist={pl}
                                  isPlaying={isPlPlaying}
                                  isSaved={savedPlaylistKeys.has(pl.key)}
                                  onPlayNow={(p) => void playPlaylistNow(p)}
                                  onToggleSave={(p) => void handleToggleSavePlaylist(p)}
                                  onShare={handleSharePlaylist}
                                />
                              </div>
                              <div className="pl-title">{pl.title}</div>
                              <div className="pl-sub">{pl.authorName || `${pl.totalCount} треков`}</div>
                            </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          ) : page === 'search' ? (
            <div className="page" key="page-search">
              <div className="page-head"><h1>Поиск</h1></div>
              <form className="search-hero" onSubmit={(e) => handleSearch(e)}>
                <input
                  className="input"
                  placeholder="Введите название трека или исполнителя..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <button className="btn btn-primary" type="submit">
                  <IconSearch size={14} /> Найти
                </button>
              </form>
              {searchHistory.length > 0 && (
                <div className="search-chips">
                  {searchHistory.map((item) => (
                    <button
                      key={item}
                      className="search-chip"
                      onClick={() => {
                        setSearchQuery(item);
                        void runSearch(item, false);
                      }}
                    >
                      {item}
                    </button>
                  ))}
                  <button
                    className="link-btn"
                    onClick={() => {
                      setSearchHistory([]);
                      localStorage.removeItem(SEARCH_HISTORY_KEY);
                    }}
                  >
                    Очистить
                  </button>
                </div>
              )}
              {searchLayoutHint && (
                <div className="search-layout-banner">
                  {searchLayoutHint.autoApplied ? (
                    <>
                      <span>Показаны результаты для «<b>{searchLayoutHint.corrected}</b>»</span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setSearchQuery(searchLayoutHint.original);
                          void runSearch(searchLayoutHint.original, false, true);
                        }}
                      >
                        Искать «{searchLayoutHint.original}»
                      </button>
                    </>
                  ) : (
                    <>
                      <span>Возможно, вы имели в виду:</span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setSearchQuery(searchLayoutHint.corrected);
                          void runSearch(searchLayoutHint.corrected, false, true);
                        }}
                      >
                        «{searchLayoutHint.corrected}»
                      </button>
                    </>
                  )}
                </div>
              )}
              {(searchResults.length > 0 || searchLyricsTracks.length > 0 || searchArtists.length > 0 || searchAlbums.length > 0 || searchPlaylists.length > 0 || searchLoading) && (
                <div className="search-tabs" role="tablist" aria-label="Разделы поиска">
                  <button
                    type="button"
                    className={`search-tab ${searchTab === 'all' ? 'active' : ''}`}
                    onClick={() => setSearchTab('all')}
                  >
                    Всё
                  </button>
                  <button
                    type="button"
                    className={`search-tab ${searchTab === 'tracks' ? 'active' : ''}`}
                    onClick={() => setSearchTab('tracks')}
                  >
                    Треки{searchResults.length > 0 ? ` (${searchResults.length})` : ''}
                  </button>
                  {(searchLyricsTracks.length > 0 || searchTab === 'lyrics') && (
                    <button
                      type="button"
                      className={`search-tab ${searchTab === 'lyrics' ? 'active' : ''}`}
                      onClick={() => setSearchTab('lyrics')}
                    >
                      В тексте{searchLyricsTracks.length > 0 ? ` (${searchLyricsTracks.length})` : ''}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`search-tab ${searchTab === 'artists' ? 'active' : ''}`}
                    onClick={() => setSearchTab('artists')}
                  >
                    Артисты{searchArtists.length > 0 ? ` (${searchArtists.length})` : ''}
                  </button>
                  <button
                    type="button"
                    className={`search-tab ${searchTab === 'collections' ? 'active' : ''}`}
                    onClick={() => setSearchTab('collections')}
                  >
                    Альбомы и плейлисты
                    {searchAlbums.length + searchPlaylists.length > 0
                      ? ` (${searchAlbums.length + searchPlaylists.length})`
                      : ''}
                  </button>
                </div>
              )}
              {searchLoading && searchResults.length === 0 && searchArtists.length === 0 ? (
                <div className="empty-state">Поиск...</div>
              ) : searchTab === 'lyrics' ? (
                searchLyricsLoading && searchLyricsTracks.length === 0 ? (
                  <div className="empty-state">Ищем совпадения в текстах...</div>
                ) : searchLyricsTracks.length === 0 ? (
                  <div className="empty-state">Совпадений в текстах не найдено</div>
                ) : (
                  <>
                    <TrackList
                      tracks={searchLyricsTracks}
                      currentKey={engine.state.currentTrack?.key ?? null}
                      isPlaying={engine.state.isPlaying}
                      markReplaced={markReplaced}
                      libraryKeys={myTrackKeys}
                      isTrackInLibrary={checkInLibrary}
                      downloadingKeys={downloadingKeys}
                      onPlay={playTracks}
                      onOverride={setOverrideTarget}
                      onOpenSnippet={setSnippetTrack}
                      onDownload={(t) => void handleDownload(t)}
                      onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
                      customPlaylists={customPlaylists}
                      editableVkPlaylists={editableVkPlaylists}
                      onBulkAddToQueue={handleBulkAddToQueue}
                      onBulkDownload={(ts) => void handleBatchDownload(ts)}
                      onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
                      onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
                      onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
                      onArtistClick={handleArtistClick}
                      onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'external')}
                      mode="external"
                    />
                    {searchLyricsHasMore && (
                      <button
                        className="btn"
                        style={{ alignSelf: 'center' }}
                        disabled={searchLyricsLoading}
                        onClick={() => void runSearchLyrics(submittedSearchQueryRef.current, true)}
                      >
                        {searchLyricsLoading ? 'Загрузка...' : 'Показать ещё'}
                      </button>
                    )}
                  </>
                )
              ) : searchTab === 'artists' ? (
                searchArtists.length === 0 ? (
                  <div className="empty-state">Артисты не найдены</div>
                ) : (
                  <div className="search-artists-grid">
                    {searchArtists.map((a) => (
                      <button
                        key={a.id || a.name}
                        className="search-artist-grid-card"
                        onClick={() => handleArtistClick(a.name, a.id)}
                      >
                        {a.photoUrl ? (
                          <img className="search-artist-grid-avatar" src={a.photoUrl} alt="" loading="lazy" />
                        ) : (
                          <span className="search-artist-grid-avatar fallback">
                            {a.name.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <span className="search-artist-grid-name">{a.name}</span>
                        <span className="search-artist-grid-sub">Исполнитель</span>
                      </button>
                    ))}
                  </div>
                )
              ) : searchTab === 'collections' ? (
                searchCollectionsLoading && searchAlbums.length === 0 && searchPlaylists.length === 0 ? (
                  <div className="empty-state">Ищем альбомы и плейлисты...</div>
                ) : searchAlbums.length === 0 && searchPlaylists.length === 0 ? (
                  <div className="empty-state">Альбомы и плейлисты не найдены</div>
                ) : (
                  <div className="search-collections-stack">
                    {searchAlbums.length > 0 && (
                      <section className="artist-section">
                        <div className="section-label" style={{ marginTop: 0 }}>Альбомы ({searchAlbums.length})</div>
                        <div className="artist-release-grid">
                          {searchAlbums.map((pl) => (
                            <div
                              key={pl.key}
                              role="button"
                              tabIndex={0}
                              className="artist-release-card shine-card"
                              onClick={() => {
                                setPlaylistReturnPage('search');
                                void openPlaylist(pl, false);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setPlaylistReturnPage('search');
                                  void openPlaylist(pl, false);
                                }
                              }}
                            >
                              <div className="artist-release-cover-wrap">
                                {pl.coverUrl ? (
                                  <img className="artist-release-cover" src={pl.coverUrl} alt="" loading="lazy" />
                                ) : (
                                  <div className="artist-release-cover fallback"><IconPlaylists size={28} /></div>
                                )}
                                <PlaylistCoverOverlay
                                  playlist={pl}
                                  isPlaying={playingPlaylistKey === pl.key && engine.state.isPlaying}
                                  isSaved={savedPlaylistKeys.has(pl.key) || Boolean(pl.isFollowing)}
                                  onPlayNow={(p) => void playPlaylistNow(p)}
                                  onToggleSave={(p) => void handleToggleSavePlaylist(p)}
                                  onShare={handleSharePlaylist}
                                />
                              </div>
                              <div className="artist-release-title-row">
                                <span className="artist-release-title">{pl.title}</span>
                                {pl.isExplicit && <span className="explicit-badge sm">E</span>}
                              </div>
                              <div className="artist-release-sub">{pl.authorName || 'Альбом'}</div>
                              {pl.year ? <div className="artist-release-year">{pl.year}</div> : null}
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                    {searchPlaylists.length > 0 && (
                      <section className="artist-section">
                        <div className="section-label">Плейлисты ({searchPlaylists.length})</div>
                        <div className="artist-release-grid">
                          {searchPlaylists.map((pl) => (
                            <div
                              key={pl.key}
                              role="button"
                              tabIndex={0}
                              className="artist-release-card shine-card"
                              onClick={() => {
                                setPlaylistReturnPage('search');
                                void openPlaylist(pl, false);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setPlaylistReturnPage('search');
                                  void openPlaylist(pl, false);
                                }
                              }}
                            >
                              <div className="artist-release-cover-wrap">
                                {pl.coverUrl ? (
                                  <img className="artist-release-cover" src={pl.coverUrl} alt="" loading="lazy" />
                                ) : (
                                  <div className="artist-release-cover fallback"><IconPlaylists size={28} /></div>
                                )}
                                <PlaylistCoverOverlay
                                  playlist={pl}
                                  isPlaying={playingPlaylistKey === pl.key && engine.state.isPlaying}
                                  isSaved={savedPlaylistKeys.has(pl.key) || Boolean(pl.isFollowing)}
                                  onPlayNow={(p) => void playPlaylistNow(p)}
                                  onToggleSave={(p) => void handleToggleSavePlaylist(p)}
                                  onShare={handleSharePlaylist}
                                />
                              </div>
                              <div className="artist-release-title-row">
                                <span className="artist-release-title">{pl.title}</span>
                                {pl.isExplicit && <span className="explicit-badge sm">E</span>}
                              </div>
                              <div className="artist-release-sub">{pl.authorName || `${pl.totalCount} треков`}</div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                )
              ) : (
                <>
                  {searchTab === 'all' && searchArtists.length > 0 && (
                    <section className="search-artists-section">
                      <div className="artist-sec-head compact">
                        <div className="section-label" style={{ margin: 0 }}>Исполнители</div>
                        {searchArtists.length > 4 && (
                          <button type="button" className="link-btn" onClick={() => setSearchTab('artists')}>
                            Все ({searchArtists.length}) →
                          </button>
                        )}
                      </div>
                      <div className="search-artists-row">
                        {searchArtists.slice(0, 10).map((a) => (
                          <button
                            key={a.id || a.name}
                            className="search-artist-card"
                            onClick={() => handleArtistClick(a.name, a.id)}
                          >
                            {a.photoUrl ? (
                              <img className="search-artist-avatar" src={a.photoUrl} alt="" />
                            ) : (
                              <span className="search-artist-avatar fallback">{a.name.slice(0, 1)}</span>
                            )}
                            <span className="search-artist-name">{a.name}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {searchTab === 'all' && (searchAlbums.length > 0 || searchPlaylists.length > 0) && (
                    <section className="search-collections-preview">
                      <div className="artist-sec-head compact">
                        <div className="section-label" style={{ margin: 0 }}>Альбомы и плейлисты</div>
                        <button type="button" className="link-btn" onClick={() => setSearchTab('collections')}>
                          Все ({searchAlbums.length + searchPlaylists.length}) →
                        </button>
                      </div>
                      <div className="search-collections-row">
                        {[...searchAlbums.slice(0, 5), ...searchPlaylists.slice(0, 5)].map((pl) => (
                          <button
                            key={pl.key}
                            type="button"
                            className="search-col-card"
                            onClick={() => {
                              setPlaylistReturnPage('search');
                              void openPlaylist(pl, false);
                            }}
                          >
                            {pl.coverUrl ? (
                              <img className="search-col-cover" src={pl.coverUrl} alt="" loading="lazy" />
                            ) : (
                              <div className="search-col-cover fallback"><IconPlaylists size={22} /></div>
                            )}
                            <div className="search-col-meta">
                              <div className="search-col-title">{pl.title}</div>
                              <div className="search-col-sub">
                                {pl.authorName || (pl.year ? String(pl.year) : `${pl.totalCount} треков`)}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {searchTab === 'all' && searchLyricsTracks.length > 0 && (
                    <section className="vk-lyrics-search-card">
                      <div className="vk-lyrics-search-head">
                        <h2>Найдено в тексте</h2>
                        <button
                          type="button"
                          className="vk-lyrics-show-all"
                          onClick={() => setSearchTab('lyrics')}
                        >
                          <span>Показать все</span>
                          <IconChevronRight size={14} />
                        </button>
                      </div>
                      <div className="vk-lyrics-search-grid">
                        {searchLyricsTracks.slice(0, 18).map((t, i) => {
                          const active = engine.state.currentTrack?.key === t.key;
                          return (
                            <div
                              key={`lyr-${t.key}`}
                              className={`vk-lyrics-row ${active ? 'active' : ''}`}
                              onClick={() => playTracks(searchLyricsTracks, i)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                openContextMenu(t, e.clientX, e.clientY, 'external');
                              }}
                            >
                              <div className="vk-lyrics-cover-wrap">
                                {t.coverUrl ? (
                                  <img className="vk-lyrics-cover" src={t.thumbUrl || t.coverUrl} alt="" loading="lazy" />
                                ) : (
                                  <div className="vk-lyrics-cover fallback"><IconTrackNote size={20} /></div>
                                )}
                                <span className="vk-lyrics-play-ov">
                                  {active && engine.state.isPlaying ? <IconPause size={16} /> : <IconPlay size={16} />}
                                </span>
                              </div>
                              <div className="vk-lyrics-meta">
                                <div className="vk-lyrics-title-line">
                                  <span className="vk-lyrics-title">{t.title}</span>
                                  {t.isReplaced && markReplaced && <span className="tr-replaced-mark">⇄</span>}
                                  {t.isExplicit && <span className="explicit-badge sm">E</span>}
                                </div>
                                <div className="vk-lyrics-artist" onClick={(e) => e.stopPropagation()}>
                                  <ArtistLinks track={t} onArtistClick={handleArtistClick} />
                                </div>
                              </div>
                              <div className="vk-lyrics-right" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  className="tr-action-btn"
                                  title="Открыть сниппет"
                                  onClick={() => setSnippetTrack(t)}
                                >
                                  <IconSnippet size={14} />
                                </button>
                                <span className="vk-lyrics-dur">{formatTime(t.duration)}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                  <TrackList
                    tracks={searchResults}
                    currentKey={engine.state.currentTrack?.key ?? null}
                    isPlaying={engine.state.isPlaying}
                    markReplaced={markReplaced}
                    libraryKeys={myTrackKeys}
                    isTrackInLibrary={checkInLibrary}
                    downloadingKeys={downloadingKeys}
                    onPlay={playTracks}
                    onOverride={setOverrideTarget}
                    onOpenSnippet={setSnippetTrack}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
                    customPlaylists={customPlaylists}
                    editableVkPlaylists={editableVkPlaylists}
                    onBulkAddToQueue={handleBulkAddToQueue}
                    onBulkDownload={(ts) => void handleBatchDownload(ts)}
                    onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
                    onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
                    onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
                    onArtistClick={handleArtistClick}
                    onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'external')}
                    mode="external"
                  />
                  {searchHasMore && (
                    <button className="btn" style={{ alignSelf: 'center' }} disabled={searchLoading} onClick={() => handleSearch(undefined, true)}>
                      {searchLoading ? 'Загрузка...' : 'Показать ещё'}
                    </button>
                  )}
                </>
              )}
            </div>
          ) : page === 'catalog-block' && activeCatalogBlock ? (
            <div className="page catalog-block-page" key={`page-cb-${activeCatalogBlock.id}`}>
              <div className="catalog-breadcrumb">
                <button
                  type="button"
                  className="catalog-breadcrumb-link"
                  onClick={() => setPage('home')}
                >
                  Главная
                </button>
                <span className="catalog-breadcrumb-sep" aria-hidden="true">
                  <IconChevronRight size={14} />
                </span>
                <span className="catalog-breadcrumb-cur">{catalogBlockHeading}</span>
              </div>

              <div className="catalog-search-bar">
                <IconSearch size={16} />
                <input
                  type="text"
                  placeholder={
                    activeCatalogBlock.dataType === 'playlists' || activeCatalogBlock.dataType === 'recommended_playlists'
                      ? 'Поиск подборок'
                      : 'Поиск музыки'
                  }
                  value={catalogBlockFilter}
                  onChange={(e) => setCatalogBlockFilter(e.target.value)}
                />
                {catalogBlockFilter && (
                  <button
                    type="button"
                    className="catalog-search-clear"
                    title="Очистить"
                    onClick={() => setCatalogBlockFilter('')}
                  >
                    <IconClose size={14} />
                  </button>
                )}
              </div>

              {activeCatalogBlock.dataType === 'recommended_playlists' ? (
                <>
                  <div className="catalog-block-actions">
                    {catalogBlockLoading && <span className="spinner spinner-xs" aria-label="Загрузка" />}
                    {!catalogBlockLoading && (
                      <span className="catalog-block-count">{filteredCatalogBlockRecPlaylists.length} шт.</span>
                    )}
                  </div>
                  <div className="vk-friend-grid">
                    {filteredCatalogBlockRecPlaylists.map((rp) => {
                      const pct = rp.percentage > 0 ? `${Math.round(rp.percentage * 100)}%` : '';
                      const isPlPlaying = playingPlaylistKey === rp.playlist.key && engine.state.isPlaying;
                      return (
                        <div key={rp.playlist.key} className="vk-friend-card">
                          <div
                            className="vk-friend-head"
                            style={{
                              background: `linear-gradient(135deg, ${rp.color || '#2563eb'} 0%, #0f172a 125%)`,
                            }}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              setPlaylistReturnPage('catalog-block');
                              setActiveCustomPlId(null);
                              setPage('playlists');
                              void openPlaylist(rp.playlist, false);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setPlaylistReturnPage('catalog-block');
                                setActiveCustomPlId(null);
                                setPage('playlists');
                                void openPlaylist(rp.playlist, false);
                              }
                            }}
                          >
                            {rp.coverUrl && (
                              <img
                                className="vk-friend-head-bg"
                                src={rp.playlist.thumbUrl || rp.coverUrl}
                                alt=""
                                loading="lazy"
                                decoding="async"
                              />
                            )}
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
                                  type="button"
                                  className={`algo-play-btn sm ${isPlPlaying ? 'playing' : ''}`}
                                  title={isPlPlaying ? `Пауза «${rp.playlist.title}»` : `Слушать «${rp.playlist.title}»`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (playingPlaylistKey === rp.playlist.key) engine.togglePlayPause();
                                    else void playPlaylistNow(rp.playlist);
                                  }}
                                >
                                  {isPlPlaying ? <IconPause size={15} /> : <IconPlay size={15} />}
                                </button>
                              </div>
                            </div>
                          </div>
                          {rp.tracks.length > 0 && (
                            <div className="vk-friend-tracks">
                              {rp.tracks.map((t, ti) => {
                                const isCur = engine.state.currentTrack?.key === t.key;
                                return (
                                  <div
                                    key={`${t.key}-rec-${ti}`}
                                    className={`similar-item ${isCur ? 'active' : ''}`}
                                    onClick={() => playTracks(rp.tracks, ti)}
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      openContextMenu(t, e.clientX, e.clientY, 'external');
                                    }}
                                  >
                                    <div className="similar-cover-wrap">
                                      {t.coverUrl ? (
                                        <img src={t.thumbUrl || t.coverUrl} alt="" loading="lazy" decoding="async" />
                                      ) : (
                                        <div className="tr-cover-empty"><IconTrackNote size={21} /></div>
                                      )}
                                      <span className="similar-cover-play">
                                        {isCur && engine.state.isPlaying ? <IconPause size={14} /> : <IconPlay size={14} />}
                                      </span>
                                    </div>
                                    <div className="similar-meta">
                                      <div className="similar-title">
                                        <span>{t.title}</span>
                                        {markReplaced && t.isReplaced && (
                                          <span className="replaced-pill" title="Подменён FckCensor">⇄</span>
                                        )}
                                      </div>
                                      <span className="similar-artist">{t.artist}</span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : activeCatalogBlock.dataType === 'playlists' ? (
                <>
                  <div className="catalog-block-actions">
                    {catalogBlockLoading && <span className="spinner spinner-xs" aria-label="Загрузка" />}
                    {!catalogBlockLoading && (
                      <span className="catalog-block-count">{filteredCatalogBlockPlaylists.length} шт.</span>
                    )}
                  </div>
                  {activeCatalogBlock.layout === 'podcast_cards' ? (
                    <div className="podcast-v-grid">
                      {filteredCatalogBlockPlaylists.map((pl) => (
                        <div
                          key={pl.key}
                          className="podcast-v-card shine-card"
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setPlaylistReturnPage('catalog-block');
                            setActiveCustomPlId(null);
                            setPage('playlists');
                            void openPlaylist(pl, false);
                          }}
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
                  ) : (
                    <div className="vk-ed-grid">
                      {filteredCatalogBlockPlaylists.map((pl) => {
                        const isPlPlaying = playingPlaylistKey === pl.key && engine.state.isPlaying;
                        return (
                          <div
                            key={pl.key}
                            className={`pl-card vk-pl-card shine-card ${isPlPlaying ? 'is-playing' : ''}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              setPlaylistReturnPage('catalog-block');
                              setActiveCustomPlId(null);
                              setPage('playlists');
                              void openPlaylist(pl, false);
                            }}
                          >
                            <div className="vk-pl-cover-wrap">
                              {pl.coverUrl ? (
                                <img className="pl-cover" src={pl.thumbUrl || pl.coverUrl} alt="" loading="lazy" decoding="async" />
                              ) : (
                                <div className="pl-cover tr-cover-empty"><IconMusic size={34} /></div>
                              )}
                              <PlaylistCoverOverlay
                                playlist={pl}
                                isPlaying={isPlPlaying}
                                isSaved={savedPlaylistKeys.has(pl.key) || Boolean(pl.isFollowing)}
                                onPlayNow={(p) => void playPlaylistNow(p)}
                                onToggleSave={(p) => void handleToggleSavePlaylist(p)}
                                onShare={handleSharePlaylist}
                              />
                            </div>
                            <div className="pl-title">{pl.title}</div>
                            <div className="pl-sub">{pl.authorName || pl.subtitle || `${pl.totalCount || 0} треков`}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="catalog-block-actions">
                    <button
                      type="button"
                      className="catalog-shuffle-btn"
                      disabled={filteredCatalogBlockTracks.length === 0}
                      onClick={() => shuffleTracks(filteredCatalogBlockTracks)}
                    >
                      <IconShuffle size={17} />
                      <span>Перемешать все</span>
                    </button>
                    {catalogBlockLoading && <span className="spinner spinner-xs" aria-label="Загрузка" />}
                    {!catalogBlockLoading && filteredCatalogBlockTracks.length > 0 && (
                      <span className="catalog-block-count">{filteredCatalogBlockTracks.length} треков</span>
                    )}
                  </div>

                  <TrackList
                    tracks={filteredCatalogBlockTracks}
                    currentKey={engine.state.currentTrack?.key ?? null}
                    isPlaying={engine.state.isPlaying}
                    markReplaced={markReplaced}
                    libraryKeys={myTrackKeys}
                    isTrackInLibrary={checkInLibrary}
                    downloadingKeys={downloadingKeys}
                    onPlay={playTracks}
                    onOverride={setOverrideTarget}
                    onOpenSnippet={setSnippetTrack}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
                    customPlaylists={customPlaylists}
                    editableVkPlaylists={editableVkPlaylists}
                    onBulkAddToQueue={handleBulkAddToQueue}
                    onBulkDownload={(ts) => void handleBatchDownload(ts)}
                    onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
                    onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
                    onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
                    onArtistClick={handleArtistClick}
                    onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'external')}
                    mode="external"
                  />
                </>
              )}
            </div>
          ) : page === 'recoms' ? (
            <div className="page" key="page-recoms">
              <div className="page-head">
                <div>
                  <h1>Рекомендации</h1>
                  <p className="page-sub">Персональная подборка VK Музыки</p>
                </div>
                <button className="btn" onClick={() => void loadRecoms(false)}>
                  <IconRefresh size={14} /> Обновить
                </button>
              </div>
              {recomsLoading && recoms.length === 0 ? (
                <div className="empty-state">Загружаем рекомендации...</div>
              ) : (
                <>
                  <TrackList
                    tracks={recoms}
                    currentKey={engine.state.currentTrack?.key ?? null}
                    isPlaying={engine.state.isPlaying}
                    markReplaced={markReplaced}
                    libraryKeys={myTrackKeys}
                    isTrackInLibrary={checkInLibrary}
                    downloadingKeys={downloadingKeys}
                    onPlay={playTracks}
                    onOverride={setOverrideTarget}
                    onOpenSnippet={setSnippetTrack}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
                    customPlaylists={customPlaylists}
                    editableVkPlaylists={editableVkPlaylists}
                    onBulkAddToQueue={handleBulkAddToQueue}
                    onBulkDownload={(ts) => void handleBatchDownload(ts)}
                    onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
                    onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
                    onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
                    onArtistClick={handleArtistClick}
                    onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'external')}
                    mode="external"
                  />
                  {recomsHasMore && (
                    <button className="btn" style={{ alignSelf: 'center' }} disabled={recomsLoading} onClick={() => void loadRecoms(true)}>
                      {recomsLoading ? 'Загрузка...' : 'Загрузить ещё'}
                    </button>
                  )}
                </>
              )}
            </div>
          ) : page === 'popular' ? (
            <div className="page" key="page-popular">
              <div className="page-head">
                <div>
                  <h1>Чарты</h1>
                  <p className="page-sub">Популярные треки прямо сейчас</p>
                </div>
                <button className="btn" onClick={() => void loadPopular(false)}>
                  <IconRefresh size={14} /> Обновить
                </button>
              </div>
              {popularLoading && popular.length === 0 ? (
                <div className="empty-state">Загружаем чарты...</div>
              ) : (
                <>
                  <TrackList
                    tracks={popular}
                    currentKey={engine.state.currentTrack?.key ?? null}
                    isPlaying={engine.state.isPlaying}
                    markReplaced={markReplaced}
                    libraryKeys={myTrackKeys}
                    isTrackInLibrary={checkInLibrary}
                    downloadingKeys={downloadingKeys}
                    onPlay={playTracks}
                    onOverride={setOverrideTarget}
                    onOpenSnippet={setSnippetTrack}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
                    customPlaylists={customPlaylists}
                    editableVkPlaylists={editableVkPlaylists}
                    onBulkAddToQueue={handleBulkAddToQueue}
                    onBulkDownload={(ts) => void handleBatchDownload(ts)}
                    onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
                    onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
                    onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
                    onArtistClick={handleArtistClick}
                    onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'external')}
                    mode="external"
                  />
                  {popularHasMore && (
                    <button className="btn" style={{ alignSelf: 'center' }} disabled={popularLoading} onClick={() => void loadPopular(true)}>
                      {popularLoading ? 'Загрузка...' : 'Загрузить ещё'}
                    </button>
                  )}
                </>
              )}
            </div>
          ) : page === 'history' ? (
            <div className="page" key="page-history">
              <div className="page-head">
                <div>
                  <h1>История</h1>
                  <p className="page-sub">Последние прослушанные треки ({history.length})</p>
                </div>
                {history.length > 0 && (
                  <div className="btn-row">
                    <button
                      className="btn btn-primary"
                      disabled={filteredHistory.length === 0}
                      onClick={() => playTracks(filteredHistory, 0)}
                    >
                      <IconPlay size={14} /> Слушать
                    </button>
                    <button
                      className="btn"
                      disabled={filteredHistory.length === 0}
                      onClick={() => shuffleTracks(filteredHistory)}
                    >
                      <IconShuffle size={14} /> Перемешать
                    </button>
                    <button
                      className="btn btn-danger"
                      onClick={() => {
                        setHistory([]);
                        localStorage.removeItem(HISTORY_KEY);
                        pushToast('История очищена', 'info');
                      }}
                    >
                      <IconTrash size={14} /> Очистить
                    </button>
                  </div>
                )}
              </div>
              {history.length > 0 && (
                <div className="filter-bar">
                  <div className="filter-input-wrap">
                    <IconSearch size={14} />
                    <input
                      placeholder="Фильтр по истории..."
                      value={historyFilter}
                      onChange={(e) => setHistoryFilter(e.target.value)}
                    />
                  </div>
                </div>
              )}
              {history.length === 0 ? (
                <div className="empty-state">Здесь появятся треки, которые вы слушали в Vexa.</div>
              ) : (
                <TrackList
                  tracks={filteredHistory}
                  currentKey={engine.state.currentTrack?.key ?? null}
                  isPlaying={engine.state.isPlaying}
                  markReplaced={markReplaced}
                  libraryKeys={myTrackKeys}
                  isTrackInLibrary={checkInLibrary}
                  downloadingKeys={downloadingKeys}
                  onPlay={playTracks}
                  onOverride={setOverrideTarget}
                  onOpenSnippet={setSnippetTrack}
                  onDownload={(t) => void handleDownload(t)}
                  onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
                  customPlaylists={customPlaylists}
                  editableVkPlaylists={editableVkPlaylists}
                  onBulkAddToQueue={handleBulkAddToQueue}
                  onBulkDownload={(ts) => void handleBatchDownload(ts)}
                  onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
                  onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
                  onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
                  onArtistClick={handleArtistClick}
                  onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'external')}
                  mode="external"
                />
              )}
            </div>
          ) : page === 'recoms-settings' ? (
            <RecommendationsSettingsPage
              key="page-recoms-settings"
              onBack={() => setPage('home')}
              onNotify={pushToast}
              onSaved={() => {
                void loadRecoms(false);
                setPage('home');
              }}
            />
          ) : page === 'artist' && activeArtist ? (
            <ArtistPage
              key={`artist-${activeArtist.id || activeArtist.name}`}
              artistName={activeArtist.name}
              returnLabel={
                artistReturnPage === 'home'
                  ? 'Главная'
                  : artistReturnPage === 'search'
                  ? 'Поиск'
                  : artistReturnPage === 'playlists'
                  ? 'Плейлисты'
                  : artistReturnPage === 'recoms'
                  ? 'Рекомендации'
                  : artistReturnPage === 'popular'
                  ? 'Чарты'
                  : artistReturnPage === 'history'
                  ? 'История'
                  : artistReturnPage === 'stats'
                  ? 'Статистика'
                  : 'Моя музыка'
              }
              profile={artistProfile}
              loading={artistLoading}
              canGoBack={artistStack.length > 0}
              subview={artistSubview}
              onSubviewChange={setArtistSubview}
              libraryTracks={myTracks}
              libraryKeys={myTrackKeys}
              isTrackInLibrary={checkInLibrary}
              downloadingKeys={downloadingKeys}
              currentKey={engine.state.currentTrack?.key ?? null}
              currentTrack={engine.state.currentTrack}
              isPlaying={engine.state.isPlaying}
              playingPlaylistKey={playingPlaylistKey}
              savedPlaylistKeys={savedPlaylistKeys}
              markReplaced={markReplaced}
              customPlaylists={customPlaylists}
              editableVkPlaylists={editableVkPlaylists}
              onBack={handleArtistBack}
              onPlay={playTracks}
              onTogglePlayPause={engine.togglePlayPause}
              onShuffle={shuffleTracks}
              onStartArtistMix={(n, id) => void handleStartArtistMix(n, id)}
              onStartRadio={(t) => void startTrackRadio(t)}
              onDownloadTop={(tracks) => void handleBatchDownload(tracks)}
              onOpenAlbum={(album) => {
                setActiveCustomPlId(null);
                setPlaylistReturnPage('artist');
                setPage('playlists');
                void openPlaylist(album, false);
              }}
              onPlayAlbumNow={(album) => void playPlaylistNow(album)}
              onToggleSavePlaylist={(album) => void handleToggleSavePlaylist(album)}
              onSharePlaylist={handleSharePlaylist}
              onOpenArtist={handleArtistClick}
              onOverride={setOverrideTarget}
              onOpenSnippet={setSnippetTrack}
              onDownload={(t) => void handleDownload(t)}
              onAddOrDelete={(t) => void handleAddOrDelete(t, checkInLibrary(t) ? 'library' : 'external')}
              onContextMenu={(t, x, y) => openContextMenu(t, x, y, checkInLibrary(t) ? 'library' : 'external')}
              onPauseAudioForVideo={() => {
                if (engine.state.isPlaying) engine.togglePlayPause();
              }}
              onNotify={pushToast}
              onBulkAddToQueue={handleBulkAddToQueue}
              onBulkDownload={(ts) => void handleBatchDownload(ts)}
              onBulkAddOrDelete={(ts, m) => void handleBulkAddOrDelete(ts, m)}
              onBulkAddToCustomPlaylist={handleBulkAddToCustomPlaylist}
              onBulkAddToVkPlaylist={(pl, ts) => void handleBulkAddToVkPlaylist(pl, ts)}
            />
          ) : page === 'stats' ? (
            <StatsPage
              key="page-stats"
              stats={stats}
              playLog={playLog}
              onPlayTrack={(track) => playTracks([track], 0)}
              onSearchArtist={handleArtistClick}
              onNotify={pushToast}
              onReset={() => {
                setStats(EMPTY_STATS);
                setPlayLog([]);
                localStorage.removeItem(STATS_KEY);
                localStorage.removeItem(PLAY_LOG_KEY);
                pushToast('Статистика сброшена', 'info');
              }}
            />
          ) : page === 'downloads' ? (
            <div className="page" key="page-downloads">
              <div className="page-head">
                <div>
                  <h1>Скачанные</h1>
                  <p className="page-sub">
                    Офлайн-библиотека ({downloads.length})
                    {totalDownloadsSize > 0 ? ` · ${formatBytesMb(totalDownloadsSize)}` : ''}
                  </p>
                </div>
                <div className="btn-row">
                  <button className="btn" onClick={() => void handlePickDownloadsDir()}>
                    Выбрать папку
                  </button>
                  <button className="btn" onClick={() => void window.vkDesktop.openDownloadsFolder()}>
                    <IconFolder size={14} /> Открыть папку
                  </button>
                  <button className="btn" onClick={() => void loadDownloads()}>
                    <IconRefresh size={14} />
                  </button>
                </div>
              </div>
              {downloads.length > 0 && (
                <div className="filter-bar">
                  <div className="filter-input-wrap">
                    <IconSearch size={14} />
                    <input
                      placeholder="Фильтр по скачанным..."
                      value={downloadsFilter}
                      onChange={(e) => setDownloadsFilter(e.target.value)}
                    />
                  </div>
                </div>
              )}
              {downloads.length === 0 ? (
                <div className="empty-state">
                  Наведите на любой трек и нажмите значок скачивания — он сохранится в .mp3/.aac и будет играть без интернета.
                </div>
              ) : (
                <TrackList
                  tracks={filteredDownloads}
                  currentKey={engine.state.currentTrack?.key ?? null}
                  isPlaying={engine.state.isPlaying}
                  markReplaced={markReplaced}
                  onPlay={playTracks}
                  onOverride={setOverrideTarget}
                  onOpenSnippet={setSnippetTrack}
                  onAddOrDelete={(t) => void handleAddOrDelete(t, 'offline')}
                  onArtistClick={handleArtistClick}
                  onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'offline')}
                  mode="offline"
                />
              )}
            </div>
          ) : (page === 'settings' || page === 'fckcensor' || page === 'themes' || page === 'discord') && settings ? (
            <SettingsPage
              settings={settings}
              visualizerMode={visualizerMode}
              getAnalyser={engine.getAnalyser}
              isPlaying={engine.state.isPlaying}
              dislikedItems={dislikedItems}
              onRestoreDisliked={handleRestoreDisliked}
              onClearDisliked={handleClearDisliked}
              appVersion={appVersion}
              updateState={updateState}
              updateInfo={updateInfo}
              updateProgress={updateProgress}
              updateError={updateError}
              onUpdateSettings={updateSettings}
              onUpdateCrossfade={updateCrossfadeOptimistic}
              onPickDownloadsDir={() => void handlePickDownloadsDir()}
              onExportBackup={() => void handleExportBackup()}
              onImportBackup={() => void handleImportBackup()}
              onCheckUpdate={() => void handleCheckUpdate(false)}
              onInstallUpdate={() => void handleInstallUpdate()}
              initialCategory={
                page === 'fckcensor'
                  ? 'fckcensor'
                  : page === 'themes'
                  ? 'appearance'
                  : page === 'discord'
                  ? 'discord'
                  : settingsCategory
              }
              onCategoryChange={(cat) => {
                setSettingsCategory(cat);
                if (page !== 'settings') setPage('settings');
              }}
              fckBadge={fckOn ? 'Вкл' : 'Выкл'}
              discordBadge={discord.state === 'connected' ? 'Вкл' : undefined}
              fckCensorSlot={
                <div className="settings-slot-body">
                  {fck && (
                <M3SwitchBanner
                  label={fck.settings.enabled ? 'FckCensor включён' : 'FckCensor выключен'}
                  checked={fck.settings.enabled}
                  onToggle={() => void handleFckToggle({ enabled: !fck.settings.enabled })}
                />
              )}

              <div className="m3-settings-columns">
                <div className="m3-col">
                  <section className="m3-section">
                    <M3SectionHeader>База автозамен</M3SectionHeader>
                    <M3ListGroup>
                      <div className="m3-item m3-stack-row">
                        <div className="m3-row-text">
                          <span className="m3-row-title">Состояние базы</span>
                          <span className="m3-row-sub">
                            {remoteCount > 0
                              ? `Записей в списке: ${remoteCount} · с названиями: ${yMatchable}${yTotal ? ` из ${yTotal}` : ''}`
                              : 'База ещё не загружена — нажмите кнопку ниже'}
                          </span>
                        </div>
                        {yError && <div className="alert-err">{yError}</div>}
                        <div className="m3-btn-group">
                          <M3Button variant="filled" disabled={fckUpdating} onClick={() => void handleFckRefresh()}>
                            <IconRefresh size={15} /> {fckUpdating ? 'Обновление...' : 'Обновить базу'}
                          </M3Button>
                          <M3Button
                            variant="tonal"
                            onClick={() => void window.vkDesktop.fckBuildReport().then((r) => {
                              if (r.filePath) pushToast('Отчёт сохранён', 'ok');
                            })}
                          >
                            Отчёт (.txt)
                          </M3Button>
                        </div>
                      </div>

                      {yNeedsToken && (
                        <div className="m3-item m3-stack-row">
                          <div className="m3-row-text">
                            <span className="m3-row-title">OAuth-токен Яндекс Музыки</span>
                            <span className="m3-row-sub">
                              Яндекс не отдаёт названия без входа — вставьте OAuth-токен и нажмите «Обновить базу»
                            </span>
                          </div>
                          <div className="m3-inline-input">
                            <input
                              className="m3-input"
                              type="password"
                              placeholder="Вставьте токен..."
                              value={tokenDraft}
                              onChange={(e) => setTokenDraft(e.target.value)}
                            />
                            <M3Button
                              variant="tonal"
                              onClick={() =>
                                void handleFckToggle({ yandexToken: tokenDraft.trim() }).then(() => {
                                  pushToast(
                                    tokenDraft.trim() ? 'Токен сохранён — нажмите «Обновить базу»' : 'Токен удалён',
                                    'ok'
                                  );
                                })
                              }
                            >
                              Сохранить
                            </M3Button>
                          </div>
                        </div>
                      )}
                    </M3ListGroup>
                  </section>
                </div>

                {fck && (
                  <div className="m3-col">
                    <section className="m3-section">
                      <M3SectionHeader>Параметры подмены</M3SectionHeader>
                      <M3ListGroup>
                        {[
                          {
                            key: 'markReplaced' as const,
                            title: 'Метка ⇄ у подменённых треков',
                            sub: 'Показывать индикатор замены в списках и плеере',
                          },
                          {
                            key: 'nameMatch' as const,
                            title: 'Подмена по артисту и названию',
                            sub: 'Находить оригиналы даже при другом ID аудиозаписи',
                          },
                          {
                            key: 'insertTracks' as const,
                            title: 'Вставлять скрытые треки',
                            sub: 'Отображать недоступные в VK релизы из базы',
                          },
                          {
                            key: 'lite' as const,
                            title: 'Упрощённый режим (только аудио)',
                            sub: 'Заменять только звуковой поток без метаданных',
                          },
                        ].map((opt) => (
                          <M3SwitchRow
                            key={opt.key}
                            title={opt.title}
                            subtitle={opt.sub}
                            checked={fck.settings[opt.key]}
                            onToggle={() => void handleFckToggle({ [opt.key]: !fck.settings[opt.key] })}
                          />
                        ))}
                      </M3ListGroup>
                    </section>
                  </div>
                )}
              </div>

              <section className="m3-section">
                <M3SectionHeader>Ручные подмены ({overrides.length})</M3SectionHeader>
                <M3ListGroup>
                  {overrides.length === 0 ? (
                    <div className="m3-item m3-empty-row">
                      Нажмите ⇄ на любом треке, чтобы вручную заменить звук, название или обложку.
                    </div>
                  ) : (
                    overrides.map((ov) => (
                      <div className="m3-item m3-override-row" key={ov.key}>
                        <div className="m3-row-text">
                          <span className="m3-row-title">{ov.title || ov.key}</span>
                          <span className="m3-row-sub m3-ellipsis">
                            {ov.artist || ''} {ov.audioUrl ? `• ${ov.audioUrl}` : ''}
                          </span>
                        </div>
                        <M3Button
                          variant="danger"
                          onClick={async () => {
                            setOverrides(await window.vkDesktop.fckDeleteOverride(ov.key));
                            setFck(await window.vkDesktop.fckGetState());
                            pushToast('Подмена удалена', 'info');
                            refreshVisibleTracks();
                          }}
                        >
                          Удалить
                        </M3Button>
                      </div>
                    ))
                  )}
                </M3ListGroup>
              </section>
                </div>
              }
              appearanceSlot={
                <div className="settings-slot-body">
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
                    <M3Button variant="tonal" onClick={() => void window.vkDesktop.openThemesFolder()}>
                      <IconFolder size={15} /> themes/
                    </M3Button>
                  </div>
                  <div className="m3-settings-columns">
                <div className="m3-col">
                  <section className="m3-section">
                    <M3SectionHeader>Темы оформления</M3SectionHeader>
                    <M3ListGroup>
                      {themes.map((t) => {
                        const active = settings.activeTheme === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className={`m3-item m3-theme-row ${active ? 'active' : ''}`}
                            onClick={() =>
                              void updateSettings({
                                activeTheme: t.id,
                                autoThemeMode: 'off',
                              })
                            }
                          >
                            <span className={`m3-radio-dot ${active ? 'active' : ''}`} aria-hidden="true" />
                            <div className="m3-row-text">
                              <span className="m3-row-title">{t.name}</span>
                              <span className="m3-row-sub">{t.description}</span>
                            </div>
                            <div className="m3-theme-swatches">
                              {t.previewColors.map((c, i) => (
                                <span key={i} className="m3-theme-swatch" style={{ background: c }} />
                              ))}
                            </div>
                          </button>
                        );
                      })}
                    </M3ListGroup>
                  </section>

                  <section className="m3-section">
                    <M3SectionHeader>Автосмена темы</M3SectionHeader>
                    <M3ListGroup>
                      <div className="m3-item m3-stack-row">
                        <div className="m3-row-text">
                          <span className="m3-row-title">Режим переключения</span>
                          <span className="m3-row-sub">Синхронизация с темой Windows 11 или по расписанию</span>
                        </div>
                        <div className="auto-theme-seg">
                          {([
                            { id: 'off', label: 'Выкл' },
                            { id: 'system', label: 'Как в Windows' },
                            { id: 'schedule', label: 'По расписанию' },
                          ] as Array<{ id: AutoThemeMode; label: string }>).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              className={`auto-theme-pill ${(settings.autoThemeMode || 'off') === opt.id ? 'active' : ''}`}
                              onClick={() => void updateSettings({ autoThemeMode: opt.id })}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      {(settings.autoThemeMode || 'off') !== 'off' && (
                        <>
                          <div className="m3-item m3-action-row">
                            <div className="m3-row-text">
                              <span className="m3-row-title">Светлая (дневная) тема</span>
                            </div>
                            <select
                              className="auto-theme-select"
                              value={settings.autoThemeLight || 'vkx-light'}
                              onChange={(e) => void updateSettings({ autoThemeLight: e.target.value })}
                            >
                              {themes.map((t) => (
                                <option key={`lt-${t.id}`} value={t.id}>{t.name}</option>
                              ))}
                            </select>
                          </div>
                          <div className="m3-item m3-action-row">
                            <div className="m3-row-text">
                              <span className="m3-row-title">Тёмная (ночная) тема</span>
                            </div>
                            <select
                              className="auto-theme-select"
                              value={settings.autoThemeDark || 'vkx-dark'}
                              onChange={(e) => void updateSettings({ autoThemeDark: e.target.value })}
                            >
                              {themes.map((t) => (
                                <option key={`dk-${t.id}`} value={t.id}>{t.name}</option>
                              ))}
                            </select>
                          </div>
                        </>
                      )}
                      {(settings.autoThemeMode || 'off') === 'schedule' && (
                        <div className="m3-item m3-action-row">
                          <div className="m3-row-text">
                            <span className="m3-row-title">Часы переключения</span>
                            <span className="m3-row-sub">День с {String(settings.autoThemeDayHour ?? 7).padStart(2, '0')}:00 · Ночь с {String(settings.autoThemeNightHour ?? 21).padStart(2, '0')}:00</span>
                          </div>
                          <div className="auto-theme-hours">
                            <select
                              className="auto-theme-select sm"
                              aria-label="Начало дня"
                              value={settings.autoThemeDayHour ?? 7}
                              onChange={(e) => void updateSettings({ autoThemeDayHour: Number(e.target.value) })}
                            >
                              {Array.from({ length: 24 }).map((_, h) => (
                                <option key={`dh-${h}`} value={h}>{String(h).padStart(2, '0')}:00</option>
                              ))}
                            </select>
                            <span>—</span>
                            <select
                              className="auto-theme-select sm"
                              aria-label="Начало ночи"
                              value={settings.autoThemeNightHour ?? 21}
                              onChange={(e) => void updateSettings({ autoThemeNightHour: Number(e.target.value) })}
                            >
                              {Array.from({ length: 24 }).map((_, h) => (
                                <option key={`nh-${h}`} value={h}>{String(h).padStart(2, '0')}:00</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      )}
                    </M3ListGroup>
                  </section>

                  <section className="m3-section">
                    <M3SectionHeader>Интерфейс и панель плеера</M3SectionHeader>
                    <M3ListGroup>
                      <div className="m3-item m3-stack-row">
                        <div className="m3-row-text">
                          <span className="m3-row-title">Стиль панели плеера</span>
                          <span className="m3-row-sub">Классическая нижняя полоса или плавающая капсула</span>
                        </div>
                        <M3SegmentedButtons<'classic' | 'capsule'>
                          ariaLabel="Стиль панели плеера"
                          value={settings.playerBarStyle === 'capsule' ? 'capsule' : 'classic'}
                          options={[
                            { value: 'classic', label: 'Классическая' },
                            { value: 'capsule', label: 'Капсула' },
                          ]}
                          onChange={(next) => void updateSettings({ playerBarStyle: next })}
                        />
                      </div>
                      {(settings.playerBarStyle || 'classic') === 'capsule' && (
                        <M3SwitchRow
                          title="Тёмная капсула на светлой теме"
                          subtitle="Контрастная тёмная стеклянная панель поверх светлых тем"
                          checked={Boolean(settings.capsuleDark)}
                          onToggle={() => void updateSettings({ capsuleDark: !settings.capsuleDark })}
                        />
                      )}
                      <M3SwitchRow
                        title="Новогодняя гирлянда сверху"
                        subtitle="Оригинальная гирлянда VK в верхней части окна"
                        checked={settings.garland !== false}
                        onToggle={() => void updateSettings({ garland: settings.garland === false })}
                      />
                      <M3SwitchRow
                        title="Компактный список треков"
                        subtitle="Уменьшает высоту строк для больших библиотек"
                        checked={settings.compactMode}
                        onToggle={() => void updateSettings({ compactMode: !settings.compactMode })}
                      />
                      <M3SwitchRow
                        title="Режим производительности (без blur)"
                        subtitle="Отключает размытие и анимации смены обложек"
                        checked={settings.reducedEffects}
                        onToggle={() => void updateSettings({ reducedEffects: !settings.reducedEffects })}
                      />
                    </M3ListGroup>
                  </section>
                </div>

                <div className="m3-col">
                  <section className="m3-section">
                    <M3SectionHeader>Акцентный цвет Material You</M3SectionHeader>
                    <M3ListGroup>
                      <div className="m3-item m3-stack-row">
                        <div className="m3-row-text">
                          <span className="m3-row-title">Палитра акцента</span>
                          <span className="m3-row-sub">Используется в кнопках, переключателях и активных элементах</span>
                        </div>
                        <div className="m3-color-grid">
                          {ACCENT_PRESETS.map((c) => {
                            const active = settings.accentColor.toLowerCase() === c;
                            return (
                              <button
                                key={c}
                                type="button"
                                aria-label={`Акцент ${c}`}
                                className={`m3-color-dot ${active ? 'active' : ''}`}
                                style={{ background: c }}
                                onClick={() => void updateSettings({ accentColor: c })}
                              />
                            );
                          })}
                          <label className="m3-color-picker-pill" title="Свой цвет">
                            <span>Свой</span>
                            <input
                              type="color"
                              value={settings.accentColor}
                              onChange={(e) => void updateSettings({ accentColor: e.target.value })}
                            />
                          </label>
                        </div>
                      </div>
                    </M3ListGroup>
                  </section>

                  <section className="m3-section">
                    <M3SectionHeader>Для продвинутых</M3SectionHeader>
                    <M3ListGroup>
                      <div className="m3-item m3-action-row">
                        <div className="m3-row-text">
                          <span className="m3-row-title">Свой CSS</span>
                          <span className="m3-row-sub">Пользовательские стили поверх выбранной темы Vexa</span>
                        </div>
                        <M3Button variant="tonal" onClick={() => setShowCustomCss((v) => !v)}>
                          {showCustomCss ? 'Скрыть' : 'Показать'}
                        </M3Button>
                      </div>
                      {showCustomCss && (
                        <div className="m3-item m3-stack-row">
                          <textarea
                            className="m3-textarea"
                            value={cssDraft}
                            onChange={(e) => setCssDraft(e.target.value)}
                            placeholder="/* Любые стили поверх Vexa */"
                          />
                          <div className="m3-btn-group">
                            <M3Button
                              variant="filled"
                              onClick={() => {
                                void updateSettings({ customCss: cssDraft });
                                pushToast('CSS применён', 'ok');
                              }}
                            >
                              Применить CSS
                            </M3Button>
                            <M3Button
                              variant="tonal"
                              onClick={() => {
                                setCssDraft('');
                                void updateSettings({ customCss: '' });
                              }}
                            >
                              Сбросить
                            </M3Button>
                          </div>
                        </div>
                      )}
                    </M3ListGroup>
                  </section>
                </div>
              </div>
                </div>
              }
              discordSlot={
                <div className="settings-slot-body">
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
                    <span
                      className={`m3-status-pill ${
                        discord.state === 'connected'
                          ? 'state-up-to-date'
                          : discord.state === 'error'
                          ? 'state-error'
                          : 'state-idle'
                      }`}
                    >
                  {discord.state === 'connected'
                    ? `Подключено: ${discord.username}`
                    : discord.state === 'error'
                    ? discord.error
                    : 'Выключено'}
                </span>
              </div>

              <M3SwitchBanner
                label={settings.discordRpc.enabled ? 'Discord RPC включён' : 'Discord RPC выключен'}
                checked={settings.discordRpc.enabled}
                onToggle={() =>
                  void updateSettings({ discordRpc: { enabled: !settings.discordRpc.enabled } })
                }
              />

              <div className="m3-settings-columns">
                <div className="m3-col">
                  <section className="m3-section">
                    <M3SectionHeader>Подключение</M3SectionHeader>
                    <M3ListGroup>
                      <div className="m3-item m3-stack-row">
                        <div className="m3-row-text">
                          <span className="m3-row-title">Application Client ID</span>
                          <span className="m3-row-sub">ID приложения из Discord Developer Portal</span>
                        </div>
                        <input
                          className="m3-input"
                          placeholder="1234567890123456789"
                          value={clientIdDraft}
                          onChange={(e) => setClientIdDraft(e.target.value)}
                        />
                        <div className="m3-btn-group">
                          <M3Button
                            variant="filled"
                            onClick={async () => {
                              await updateSettings({ discordRpc: { clientId: clientIdDraft.trim() } });
                              setDiscord(await window.vkDesktop.reconnectDiscord());
                            }}
                          >
                            Сохранить и подключить
                          </M3Button>
                        </div>
                      </div>
                    </M3ListGroup>
                  </section>
                </div>

                <div className="m3-col">
                  <section className="m3-section">
                    <M3SectionHeader>Отображение в профиле</M3SectionHeader>
                    <M3ListGroup>
                      <M3SwitchRow
                        title="Показывать таймер"
                        subtitle="Отображать прогресс текущего трека"
                        checked={settings.discordRpc.showTimestamps}
                        onToggle={() =>
                          void updateSettings({
                            discordRpc: { showTimestamps: !settings.discordRpc.showTimestamps },
                          })
                        }
                      />
                      <M3SwitchRow
                        title="Показывать обложку"
                        subtitle="Передавать изображение альбома в статус"
                        checked={settings.discordRpc.showCoverArt}
                        onToggle={() =>
                          void updateSettings({
                            discordRpc: { showCoverArt: !settings.discordRpc.showCoverArt },
                          })
                        }
                      />
                      <M3SwitchRow
                        title="Показывать на паузе"
                        subtitle="Не скрывать статус, когда трек приостановлен"
                        checked={settings.discordRpc.showWhenPaused}
                        onToggle={() =>
                          void updateSettings({
                            discordRpc: { showWhenPaused: !settings.discordRpc.showWhenPaused },
                          })
                        }
                      />
                    </M3ListGroup>
                  </section>
                </div>
              </div>
                </div>
              }
            />
          ) : null}
        </main>

        {/* Right Drawer: Now Playing, Lyrics & Queue */}
        <NowPlayingDrawer
          openTab={drawerTab}
          currentTrack={engine.state.currentTrack}
          subscribeTime={engine.subscribeTime}
          getPlaybackTime={engine.getPlaybackTime}
          duration={engine.state.duration}
          lyrics={lyrics}
          lyricsLoading={lyricsLoading}
          lyricOffsetMs={lyricOffsetMs}
          onCopyLyrics={handleCopyLyrics}
          queue={engine.state.queue}
          currentIndex={engine.state.currentIndex}
          isInLibrary={Boolean(engine.state.currentTrack && checkInLibrary(engine.state.currentTrack))}
          onToggleLike={() => {
            const tr = engine.state.currentTrack;
            if (!tr || tr.isRadio || tr.localPath) return;
            void handleAddOrDelete(tr, checkInLibrary(tr) ? 'library' : 'external');
          }}
          autoplaySimilar={settings?.autoplaySimilar !== false}
          onToggleAutoplaySimilar={() =>
            void updateSettings({ autoplaySimilar: settings?.autoplaySimilar === false })
          }
          onArtistClick={handleArtistClick}
          onOpenAlbum={(track) => {
            const al = track.album;
            if (!al) return;
            setActiveCustomPlId(null);
            setPage('playlists');
            void openPlaylist(
              {
                key: `${al.ownerId}_${al.id}`,
                ownerId: al.ownerId,
                playlistId: al.id,
                accessHash: al.accessKey,
                title: al.title,
                authorName: track.artist,
                coverUrl: al.coverUrl || track.coverUrl,
                totalCount: 0,
              },
              false
            );
          }}
          onSeek={engine.seek}
          onPlayFromQueue={engine.playFromList}
          onRemoveFromQueue={engine.removeFromQueue}
          onMoveQueueItem={engine.moveQueueItem}
          onClearQueue={engine.clearQueue}
          onTabChange={setDrawerTab}
          onClose={() => setDrawerTab(null)}
        />
      </div>

      {/* Bottom Player Bar (Classic or Floating Capsule style) */}
      <footer
        className={
          playerBarStyle === 'capsule'
            ? `playerbar playerbar-capsule${settings?.capsuleDark ? ' capsule-dark' : ''}`
            : 'playerbar'
        }
      >
        <div className="pb-left">
          <button
            className="pb-cover-btn"
            title="Полноэкранный плеер"
            onClick={() => engine.state.currentTrack && setFocusOpen(true)}
          >
            <SmoothCover
              src={engine.state.currentTrack?.thumbUrl || engine.state.currentTrack?.coverUrl}
              className="pb-cover"
              keepPrevious
              fallback={<div className="pb-cover tr-cover-empty"><IconTrackNote size={22} /></div>}
            />
            <span className="pb-cover-expand" aria-hidden="true">
              <IconMaximize size={15} />
            </span>
          </button>
          <div className="pb-meta pb-meta-swap" key={engine.state.currentTrack?.key || 'empty-meta'}>
            <div className="tr-title-line">
              <span className="pb-title">
                {engine.state.currentTrack ? engine.state.currentTrack.title : 'Ничего не играет'}
              </span>
              {markReplaced && engine.state.currentTrack?.isReplaced && <span className="replaced-pill">⇄</span>}
            </div>
            <div className="pb-artist">
              {engine.state.error ? (
                engine.state.error
              ) : engine.state.currentTrack ? (
                <ArtistLinks
                  track={engine.state.currentTrack}
                  linkClassName="tr-artist-link"
                  onArtistClick={handleArtistClick}
                />
              ) : (
                'Выберите трек'
              )}
            </div>
          </div>
          {engine.state.currentTrack && !engine.state.currentTrack.localPath && !engine.state.currentTrack.isRadio && (
            <>
              <button
                className={`pb-heart-btn ${checkInLibrary(engine.state.currentTrack) ? 'liked' : ''}`}
                title={checkInLibrary(engine.state.currentTrack) ? 'В «Моей музыке»' : 'Добавить в «Мою музыку»'}
                onClick={() => {
                  const tr = engine.state.currentTrack;
                  if (!tr) return;
                  void handleAddOrDelete(tr, checkInLibrary(tr) ? 'library' : 'external');
                }}
              >
                {checkInLibrary(engine.state.currentTrack) ? <IconHeartFilled size={15} /> : <IconHeart size={15} />}
              </button>
              <button
                className="pb-dislike-btn"
                title="Не нравится"
                onClick={() => {
                  const tr = engine.state.currentTrack;
                  if (!tr) return;
                  handleDislikeTrack(tr);
                }}
              >
                <IconThumbDown size={15} />
              </button>
            </>
          )}
          {engine.state.currentTrack && visualizerEnabled && (
            <AudioVisualizer
              getAnalyser={engine.getAnalyser}
              isPlaying={engine.state.isPlaying}
              enabled={visualizerEnabled}
              variant="mini"
              mode={visualizerMode}
              onCycleMode={handleCycleVisualizerMode}
            />
          )}
        </div>

        <div className="pb-center">
          <div className="pb-controls">
            <button className={`pb-btn ${engine.state.shuffle ? 'active' : ''}`} title="Перемешать" onClick={engine.toggleShuffle}>
              <IconShuffle size={15} />
            </button>
            <button className="pb-btn" title="Предыдущий" onClick={engine.playPrev}>
              <IconPrev size={18} />
            </button>
            <button className="pb-play" title="Пауза / Воспроизведение" onClick={engine.togglePlayPause}>
              {engine.state.isLoading ? <div className="spinner spinner-sm" /> : engine.state.isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
            </button>
            <button className="pb-btn" title="Следующий" onClick={engine.playNext}>
              <IconNext size={18} />
            </button>
            <button className={`pb-btn ${engine.state.repeat !== 'off' ? 'active' : ''}`} title="Повтор" onClick={engine.cycleRepeat}>
              <IconRepeat size={15} />
              {engine.state.repeat === 'one' && <span className="repeat-one">1</span>}
            </button>
          </div>
          <PlayerSeekRow
            isRadio={Boolean(engine.state.currentTrack?.isRadio)}
            duration={engine.state.duration}
            isCrossfading={engine.state.isCrossfading}
            subscribeTime={engine.subscribeTime}
            getPlaybackTime={engine.getPlaybackTime}
            onSeek={engine.seek}
          />
        </div>

        <div className="pb-right">
          <button
            className={`pb-btn ${currentEq.enabled ? 'active' : ''}`}
            title="Эквалайзер"
            onClick={() => setEqOpen(true)}
          >
            <IconSliders size={16} />
          </button>

          <div className="sleep-wrap" ref={sleepWrapRef}>
            <button
              className={`pb-btn ${engine.state.sleepMode !== 'off' ? 'active' : ''}`}
              title="Таймер сна"
              onClick={() => setSleepMenuOpen((v) => !v)}
            >
              <IconMoon size={16} />
            </button>
            {sleepLabel && <span className="sleep-pill">{sleepLabel}</span>}
            {sleepMenuOpen && (
              <div className="sleep-menu">
                {[
                  { id: 'off' as SleepTimerMode, label: 'Выключен' },
                  { id: 'track' as SleepTimerMode, label: 'В конце трека' },
                  { id: '15' as SleepTimerMode, label: 'Через 15 мин' },
                  { id: '30' as SleepTimerMode, label: 'Через 30 мин' },
                  { id: '45' as SleepTimerMode, label: 'Через 45 мин' },
                  { id: '60' as SleepTimerMode, label: 'Через 60 мин' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    className={`sleep-opt ${engine.state.sleepMode === opt.id ? 'active' : ''}`}
                    onClick={() => {
                      engine.setSleepTimer(opt.id);
                      setSleepMenuOpen(false);
                      pushToast(opt.id === 'off' ? 'Таймер сна выключен' : `Таймер сна: ${opt.label}`, 'info');
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            className={`pb-btn ${drawerTab === 'now' ? 'active' : ''}`}
            title="Сейчас играет"
            onClick={() => setDrawerTab(drawerTab === 'now' ? null : 'now')}
          >
            <IconMusic size={16} />
          </button>
          <button className={`pb-btn ${drawerTab === 'lyrics' ? 'active' : ''}`} title="Текст песни" onClick={() => setDrawerTab(drawerTab === 'lyrics' ? null : 'lyrics')}>
            <IconLyrics size={16} />
          </button>
          <button className={`pb-btn ${drawerTab === 'queue' ? 'active' : ''}`} title="Очередь" onClick={() => setDrawerTab(drawerTab === 'queue' ? null : 'queue')}>
            <IconQueue size={16} />
          </button>
          <div
            className="pb-vol-wrap"
            onWheel={(e) => {
              e.preventDefault();
              const next = Math.max(0, Math.min(1, engine.state.volume + (e.deltaY < 0 ? 0.05 : -0.05)));
              engine.setVolume(next);
              showVolTipTemporarily();
            }}
          >
            <button className="pb-btn" title="Без звука" onClick={engine.toggleMute}>
              {engine.state.muted || engine.state.volume <= 0.01 ? <IconMute size={16} /> : <IconVolume size={16} />}
            </button>
            <div
              className="pb-vol-slider-wrap"
              onMouseMove={(e) => {
                const el = volSliderRef.current;
                if (!el) return;
                const rect = el.getBoundingClientRect();
                if (rect.width <= 0) return;
                const rawRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                const thumbRatio = Math.max(
                  0,
                  Math.min(1, (e.clientX - (rect.left + 7)) / Math.max(1, rect.width - 14))
                );
                setVolHover({ ratio: rawRatio, pct: Math.round(thumbRatio * 100) });
              }}
              onMouseLeave={() => setVolHover(null)}
            >
              {(volDragging || volHover !== null || volWheelTip) && (() => {
                const useThumb = volDragging || (volWheelTip && volHover === null);
                const curRatio = engine.state.muted ? 0 : engine.state.volume;
                const leftStyle = useThumb
                  ? `calc(${Math.round(curRatio * 100)}% + ${((0.5 - curRatio) * 14).toFixed(1)}px)`
                  : `${(volHover!.ratio * 100).toFixed(2)}%`;
                const labelPct = useThumb ? Math.round(curRatio * 100) : volHover!.pct;
                return (
                  <span className="pb-vol-tip" style={{ left: leftStyle }}>
                    {labelPct}%
                  </span>
                );
              })()}
              <input
                ref={volSliderRef}
                className="pb-vol"
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={engine.state.muted ? 0 : engine.state.volume}
                onPointerDown={() => {
                  setVolDragging(true);
                  const endDrag = () => {
                    setVolDragging(false);
                    window.removeEventListener('pointerup', endDrag);
                    window.removeEventListener('pointercancel', endDrag);
                  };
                  window.addEventListener('pointerup', endDrag);
                  window.addEventListener('pointercancel', endDrag);
                }}
                onChange={(e) => {
                  engine.setVolume(parseFloat(e.target.value));
                  showVolTipTemporarily();
                }}
              />
            </div>
          </div>
        </div>
      </footer>

      {/* Right-click & 3-dots VK-style Track Popup Menu */}
      <TrackContextMenu
        menu={contextMenu}
        vkPlaylists={editableVkPlaylists}
        customPlaylists={customPlaylists}
        onClose={() => setContextMenu(null)}
        onShare={(track) => {
          const shareText = track.localPath
            ? `${track.artist} — ${track.title}`
            : track.isRadio
            ? `${track.title} (Онлайн-радио)`
            : `https://vk.com/audio${track.ownerId}_${track.audioId}`;
          void navigator.clipboard?.writeText(shareText).then(() => {
            pushToast('Ссылка для отправки скопирована', 'ok');
          });
        }}
        onOpenSnippet={setSnippetTrack}
        onDislike={handleDislikeTrack}
        onStartRadio={(track) => void startTrackRadio(track)}
        onOpenAlbum={(track) => {
          const al = track.album;
          if (!al) return;
          const pl: VkPlaylist = {
            key: `${al.ownerId}_${al.id}`,
            ownerId: al.ownerId,
            playlistId: al.id,
            accessHash: al.accessKey,
            title: al.title,
            authorName: track.artist,
            coverUrl: al.coverUrl || track.coverUrl,
            totalCount: 0,
            albumType: 'album',
          };
          setActiveCustomPlId(null);
          setPage('playlists');
          void openPlaylist(pl, false);
        }}
        onCopyLink={(track) => {
          const link = track.localPath
            ? `${track.artist} — ${track.title}`
            : track.isRadio
            ? track.url
            : `https://vk.com/audio${track.ownerId}_${track.audioId}`;
          void navigator.clipboard?.writeText(link).then(() => {
            pushToast('Ссылка скопирована', 'ok');
          });
        }}
        onAddToVkPlaylist={(pl, track) => {
          void window.vkDesktop.addToVkPlaylist(pl.playlistId, pl.ownerId, track).then((res) => {
            if (res.ok) {
              pushToast(`Добавлено в VK плейлист «${pl.title}»`, 'ok');
              void loadPlaylists();
            } else {
              pushToast(res.error || 'Не удалось добавить в VK плейлист', 'err');
            }
          });
        }}
        onAddToCustomPlaylist={addTrackToCustomPlaylist}
        onCreatePlaylistWithTrack={(name, track) => {
          if (!track.localPath && !track.isRadio && auth.authenticated) {
            void window.vkDesktop.createVkPlaylist(name, track).then((res) => {
              if (res.ok && res.playlist) {
                void loadPlaylists();
                pushToast(`VK плейлист «${name}» создан`, 'ok');
              } else {
                const accent = ACCENT_PRESETS[customPlaylists.length % ACCENT_PRESETS.length];
                const next: CustomPlaylist = {
                  id: `cpl_${Date.now()}`,
                  title: name,
                  accent,
                  tracks: [track],
                  createdAt: Date.now(),
                };
                saveCustomPlaylists([next, ...customPlaylists]);
                pushToast(
                  res.error
                    ? `Создан локально (VK: ${res.error})`
                    : `Плейлист «${name}» создан`,
                  'info'
                );
              }
            });
            return;
          }
          const accent = ACCENT_PRESETS[customPlaylists.length % ACCENT_PRESETS.length];
          const next: CustomPlaylist = {
            id: `cpl_${Date.now()}`,
            title: name,
            accent,
            tracks: [track],
            createdAt: Date.now(),
          };
          saveCustomPlaylists([next, ...customPlaylists]);
          pushToast(`Плейлист «${name}» создан`, 'ok');
        }}
        onPlayNext={(track) => {
          engine.playNextInQueue(track);
          pushToast(`Следующим: «${track.title}»`, 'ok');
        }}
        onAddToQueue={(track) => {
          engine.addToQueue(track);
          pushToast(`Добавлено в очередь: «${track.title}»`, 'info');
        }}
        onOpenArtist={handleArtistClick}
        onOverride={setOverrideTarget}
        onDownload={(track) => void handleDownload(track)}
        onAddOrDelete={(track, mode) => void handleAddOrDelete(track, mode)}
      />

      {/* Toasts */}
      <div className="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>

      {/* Modals & Focus Overlay */}
      <FocusNowPlaying
        open={focusOpen}
        track={engine.state.currentTrack}
        isPlaying={engine.state.isPlaying}
        subscribeTime={engine.subscribeTime}
        getPlaybackTime={engine.getPlaybackTime}
        duration={engine.state.duration}
        shuffle={engine.state.shuffle}
        repeat={engine.state.repeat}
        queue={engine.state.queue}
        currentIndex={engine.state.currentIndex}
        lyrics={lyrics}
        lyricsLoading={lyricsLoading}
        lyricOffsetMs={lyricOffsetMs}
        onCopyLyrics={handleCopyLyrics}
        visualizerEnabled={visualizerEnabled}
        visualizerMode={visualizerMode}
        onCycleVisualizerMode={handleCycleVisualizerMode}
        markReplaced={markReplaced}
        isInLibrary={Boolean(engine.state.currentTrack && checkInLibrary(engine.state.currentTrack))}
        onToggleLike={() => {
          const tr = engine.state.currentTrack;
          if (!tr || tr.isRadio || tr.localPath) return;
          void handleAddOrDelete(tr, checkInLibrary(tr) ? 'library' : 'external');
        }}
        onDislike={handleDislikeTrack}
        volume={engine.state.volume}
        muted={engine.state.muted}
        onVolumeChange={engine.setVolume}
        onToggleMute={engine.toggleMute}
        palette={coverPalette}
        lyricsSize={settings?.lyricsSize ?? 'normal'}
        lyricsAlign={settings?.lyricsAlign ?? 'left'}
        focusLayout={settings?.focusLayout ?? 'classic'}
        cinemaBeatGlow={settings?.cinemaBeatGlow !== false}
        onFocusLayoutChange={(next) => void updateSettings({ focusLayout: next })}
        getAnalyser={engine.getAnalyser}
        onClose={() => setFocusOpen(false)}
        onTogglePlay={engine.togglePlayPause}
        onNext={engine.playNext}
        onPrev={engine.playPrev}
        onShuffle={engine.toggleShuffle}
        onRepeat={engine.cycleRepeat}
        onSeek={engine.seek}
        onDownload={(t) => void handleDownload(t)}
        onOverride={(t) => setOverrideTarget(t)}
        onArtistClick={handleArtistClick}
        onPlayFromQueue={engine.playFromList}
        onMoveQueueItem={engine.moveQueueItem}
        autoplaySimilar={settings?.autoplaySimilar !== false}
        onToggleAutoplaySimilar={() =>
          void updateSettings({ autoplaySimilar: settings?.autoplaySimilar === false })
        }
      />

      <WaveSettingsModal
        open={waveModalOpen}
        title={mixTitle}
        categories={mixCategories}
        selected={mixSettings}
        onApply={(nextCfg) => {
          persistMixSettings(nextCfg);
          void startVkMix(nextCfg);
        }}
        onClose={() => setWaveModalOpen(false)}
      />

      <EqualizerModal
        open={eqOpen}
        eq={currentEq}
        normalizeVolume={Boolean(settings?.normalizeVolume)}
        onToggleNormalizeVolume={() =>
          void updateSettings({ normalizeVolume: !settings?.normalizeVolume })
        }
        onChange={updateEqualizerOptimistic}
        onClose={() => setEqOpen(false)}
      />

      <TrackInfoModal
        track={infoTrack}
        onClose={() => setInfoTrack(null)}
        onArtistClick={handleArtistClick}
        onOverride={setOverrideTarget}
        onDownload={(t) => void handleDownload(t)}
        onCopy={(text) => {
          void navigator.clipboard?.writeText(text).then(() => pushToast('Скопировано', 'ok'));
        }}
      />

      <OverrideModal
        track={overrideTarget}
        onClose={() => setOverrideTarget(null)}
        onSaved={() => void handleOverrideSaved()}
      />

      <SnippetModal
        track={snippetTrack}
        inLibrary={snippetTrack ? checkInLibrary(snippetTrack) : false}
        isMainPlaying={engine.state.isPlaying}
        onPauseMain={() => {
          if (engine.state.isPlaying) engine.togglePlayPause();
        }}
        onResumeMain={() => {
          if (!engine.state.isPlaying) engine.togglePlayPause();
        }}
        onToggleLibrary={(t) =>
          void handleAddOrDelete(t, checkInLibrary(t) ? 'library' : 'external')
        }
        onClose={() => setSnippetTrack(null)}
      />

      <TooltipLayer />
    </div>
  );
}
