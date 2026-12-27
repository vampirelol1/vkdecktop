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
  CustomPlaylist,
  DiscordStatus,
  EqSettings,
  FckCensorSettings,
  FckCensorState,
  ManualOverride,
  SettingsPatch,
  SleepTimerMode,
  ThemeInfo,
  VisualizerMode,
  VkApiDomain,
  VkArtistProfile,
  VkLyricsResult,
  VkPlaylist,
  VkTrack,
} from '../shared/types';
import { ArtistPage } from './components/ArtistPage';
import { AudioVisualizer } from './components/AudioVisualizer';
import { CommandPalette } from './components/CommandPalette';
import { CustomLyricsModal } from './components/CustomLyricsModal';
import { EqualizerModal } from './components/EqualizerModal';
import { FocusNowPlaying } from './components/FocusNowPlaying';
import {
  IconBarChart,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconCommand,
  IconDiscord,
  IconDownload,
  IconFlame,
  IconFolder,
  IconFolderPlus,
  IconHeart,
  IconHeartFilled,
  IconHistory,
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
  IconSparkles,
  IconSwap,
  IconTrash,
  IconUpload,
  IconVolume,
  IconWand,
} from './components/Icons';
import { LoginScreen } from './components/LoginScreen';
import { MiniPlayer } from './components/MiniPlayer';
import { NowPlayingDrawer } from './components/NowPlayingDrawer';
import { OverrideModal } from './components/OverrideModal';
import { EMPTY_STATS, StatsPage, type ListeningStats } from './components/StatsPage';
import { TrackContextMenu, type ContextMenuState } from './components/TrackContextMenu';
import { TrackInfoModal } from './components/TrackInfoModal';
import { TrackList } from './components/TrackList';
import { PLAYBACK_RATES, useAudioEngine } from './player/useAudioEngine';
import { extractCoverAccent } from './utils/coverColor';
import {
  deleteCustomLyrics,
  findActiveLyricIndex,
  getCustomLyrics,
  getSavedLyricOffset,
  parseCustomLrcText,
  saveCustomLyrics,
  saveLyricOffset,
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

function resolveShellTheme(themeId: string): 'dark' | 'amoled' | 'midnight' | 'aurora' | 'light' {
  if (themeId === 'vkx-amoled') return 'amoled';
  if (themeId === 'vkx-midnight') return 'midnight';
  if (themeId === 'vkx-aurora') return 'aurora';
  if (themeId === 'vkx-light') return 'light';
  return 'dark';
}

const ACCENT_PRESETS = ['#3f8ae0', '#5894f0', '#7c6cf0', '#ec4899', '#e5534b', '#3fb950', '#f0883e'];
const HISTORY_KEY = 'vkx_history';
const SEARCH_HISTORY_KEY = 'vkx_search_history';
const STATS_KEY = 'vkx_stats';
const CUSTOM_PLAYLISTS_KEY = 'vkx_custom_playlists';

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

type SortMode = 'default' | 'title' | 'artist' | 'duration' | 'replaced';

export function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [themes, setThemes] = useState<ThemeInfo[]>([]);
  const [auth, setAuth] = useState<AuthState>({ authenticated: false, loading: true, user: null, profile: 'kate' });
  const [page, setPage] = useState<AppPage>('my');
  const [maximized, setMaximized] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [miniMode, setMiniMode] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [dynamicAccentHex, setDynamicAccentHex] = useState<string | null>(null);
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
  const [artistStack, setArtistStack] = useState<Array<{ name: string; id?: string }>>([]);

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
  const seekDragCleanupRef = useRef<(() => void) | null>(null);
  const eqTimerRef = useRef<number | null>(null);
  const [downloadingKeys, setDownloadingKeys] = useState<Set<string>>(() => new Set());
  const [infoTrack, setInfoTrack] = useState<VkTrack | null>(null);
  const [lrcTarget, setLrcTarget] = useState<VkTrack | null>(null);
  const [downloadsFilter, setDownloadsFilter] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');
  const [editingPlId, setEditingPlId] = useState<string | null>(null);
  const [editingPlTitle, setEditingPlTitle] = useState('');

  // Library state
  const [myTracks, setMyTracks] = useState<VkTrack[]>([]);
  const [myOffset, setMyOffset] = useState(0);
  const [myHasMore, setMyHasMore] = useState(false);
  const [myLoading, setMyLoading] = useState(false);
  const [myError, setMyError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('default');

  const [playlists, setPlaylists] = useState<VkPlaylist[]>([]);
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
  const [drawerTab, setDrawerTab] = useState<'lyrics' | 'queue' | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<VkTrack | null>(null);
  const [eqOpen, setEqOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [seekHover, setSeekHover] = useState<{ ratio: number; x: number } | null>(null);

  const toastIdRef = useRef(1);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const sleepWrapRef = useRef<HTMLDivElement | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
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
    if (settings?.autoWave === false || lastTrack.localPath) return [];
    const res = await window.vkDesktop.getSimilarTracks(lastTrack.key);
    if (res.tracks.length > 0) {
      pushToast(`≈ Автоволна добавила ${res.tracks.length} похожих треков`, 'info');
    }
    return res.tracks;
  }, [settings?.autoWave, pushToast]);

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
    handleAutoWave
  );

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
      if (eqTimerRef.current !== null) window.clearTimeout(eqTimerRef.current);
      seekDragCleanupRef.current?.();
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
    const effectiveAccent =
      settings.dynamicAccent !== false && dynamicAccentHex ? dynamicAccentHex : settings.accentColor || '#3f8ae0';
    document.documentElement.style.setProperty('--accent', effectiveAccent);
    let styleEl = document.getElementById('vkx-custom-css') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'vkx-custom-css';
      document.head.appendChild(styleEl);
    }
    const ext = themes.find((t) => t.id === settings.activeTheme && !t.builtIn);
    styleEl.textContent = [ext?.css || '', settings.customCss || ''].filter(Boolean).join('\n');
  }, [settings, themes, dynamicAccentHex]);

  // Extract vibrant accent color from current track cover
  useEffect(() => {
    const cover = engine.state.currentTrack?.coverUrl || '';
    if (!settings || settings.dynamicAccent === false || !cover) {
      setDynamicAccentHex(null);
      return;
    }
    let cancelled = false;
    void extractCoverAccent(cover).then((hex) => {
      if (!cancelled) setDynamicAccentHex(hex);
    });
    return () => { cancelled = true; };
  }, [engine.state.currentTrack?.coverUrl, settings?.dynamicAccent]);

  // Single shared lyrics fetch for Drawer, Focus Mode & Mini-Player (custom LRC takes priority)
  const loadLyricsForTrack = useCallback((track: VkTrack | null) => {
    const reqId = ++lyricsReqIdRef.current;
    if (!track) {
      setLyrics(null);
      setLyricsLoading(false);
      setLyricOffsetMs(0);
      return;
    }
    setLyricOffsetMs(getSavedLyricOffset(track.key));
    const customRaw = getCustomLyrics(track.key);
    if (customRaw) {
      setLyrics(parseCustomLrcText(customRaw));
      setLyricsLoading(false);
      return;
    }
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
    overrideTarget,
    infoTrack,
    lrcTarget,
    sleepMenuOpen,
    contextMenu,
    cmdOpen,
    miniMode,
    pushToast,
    toggleMiniMode: () => {},
  });
  keyStateRef.current.engine = engine;
  keyStateRef.current.focusOpen = focusOpen;
  keyStateRef.current.eqOpen = eqOpen;
  keyStateRef.current.overrideTarget = overrideTarget;
  keyStateRef.current.infoTrack = infoTrack;
  keyStateRef.current.lrcTarget = lrcTarget;
  keyStateRef.current.sleepMenuOpen = sleepMenuOpen;
  keyStateRef.current.contextMenu = contextMenu;
  keyStateRef.current.cmdOpen = cmdOpen;
  keyStateRef.current.miniMode = miniMode;
  keyStateRef.current.pushToast = pushToast;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = keyStateRef.current;
      const target = e.target as HTMLElement | null;
      const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      if (e.ctrlKey && e.code === 'KeyM' && !e.altKey && !e.metaKey) {
        e.preventDefault();
        s.toggleMiniMode();
        return;
      }
      if (!s.miniMode && e.ctrlKey && e.code === 'KeyK' && !e.altKey && !e.metaKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (!s.miniMode && e.ctrlKey && e.code === 'KeyP' && !e.altKey && !e.metaKey) {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (s.cmdOpen) setCmdOpen(false);
        else if (s.contextMenu) setContextMenu(null);
        else if (s.lrcTarget) setLrcTarget(null);
        else if (s.infoTrack) setInfoTrack(null);
        else if (s.overrideTarget) setOverrideTarget(null);
        else if (s.eqOpen) setEqOpen(false);
        else if (s.sleepMenuOpen) setSleepMenuOpen(false);
        else if (s.focusOpen) setFocusOpen(false);
        return;
      }
      if (inInput) return;

      if (e.code === 'Space' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        s.engine.togglePlayPause();
      } else if (e.ctrlKey && e.code === 'ArrowRight' && !e.altKey && !e.metaKey) {
        s.engine.playNext();
      } else if (e.ctrlKey && e.code === 'ArrowLeft' && !e.altKey && !e.metaKey) {
        s.engine.playPrev();
      } else if (!e.ctrlKey && !e.altKey && !e.metaKey) {
        if (e.code === 'ArrowRight') {
          s.engine.seekRelative(5);
        } else if (e.code === 'ArrowLeft') {
          s.engine.seekRelative(-5);
        } else if (e.code === 'ArrowUp') {
          e.preventDefault();
          s.engine.setVolume(s.engine.state.volume + 0.05);
        } else if (e.code === 'ArrowDown') {
          e.preventDefault();
          s.engine.setVolume(s.engine.state.volume - 0.05);
        } else if (e.code === 'KeyM') {
          s.engine.toggleMute();
        } else if (e.code === 'KeyS') {
          s.engine.toggleShuffle();
          s.pushToast(!s.engine.state.shuffle ? 'Перемешивание включено' : 'Перемешивание выключено', 'info');
        } else if (e.code === 'KeyR') {
          s.engine.cycleRepeat();
        } else if (!s.miniMode) {
          if (e.code === 'KeyL') {
            setDrawerTab((v) => (v === 'lyrics' ? null : 'lyrics'));
          } else if (e.code === 'KeyE') {
            setEqOpen((v) => !v);
          } else if (e.code === 'KeyF' && s.engine.state.currentTrack) {
            setFocusOpen((v) => !v);
          }
        }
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
    setMyLoading(true);
    setMyError(null);
    const offset = append ? myOffset : 0;
    const res = await window.vkDesktop.getMyTracks(offset);
    if (authEpochRef.current !== epoch) return;
    setMyTracks((prev) => (append ? dedupeTracks(prev, res.tracks) : res.tracks));
    setMyOffset(res.nextOffset);
    setMyHasMore(res.hasMore);
    if (res.error) setMyError(res.error);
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
      setSearchOffset(0);
      setSearchHasMore(false);
      setSearchLoading(false);
      setActiveArtist(null);
      setArtistProfile(null);
      setArtistStack([]);
      return;
    }
    void loadMyTracks(false);
    void loadPlaylists();
    void loadRecoms(false);
    void loadPopular(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.authenticated]);

  const myTrackKeys = useMemo(() => new Set(myTracks.map((t) => t.key)), [myTracks]);

  const filteredMyTracks = useMemo(() => {
    let list = myTracks;
    const q = filterText.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
      );
    }
    if (sortMode === 'replaced') {
      list = list.filter((t) => t.isReplaced);
    } else if (sortMode === 'title') {
      list = [...list].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    } else if (sortMode === 'artist') {
      list = [...list].sort((a, b) => a.artist.localeCompare(b.artist, 'ru'));
    } else if (sortMode === 'duration') {
      list = [...list].sort((a, b) => b.duration - a.duration);
    }
    return list;
  }, [myTracks, filterText, sortMode]);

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

  const activeMiniLyric = useMemo(() => {
    if (!lyrics || lyrics.timestamps.length < 2) return '';
    const idx = findActiveLyricIndex(lyrics.timestamps, engine.state.currentTime * 1000, lyricOffsetMs);
    return idx >= 0 ? lyrics.timestamps[idx].line : '';
  }, [lyrics, engine.state.currentTime, lyricOffsetMs]);

  const allQuickTracks = useMemo(
    () => [...myTracks, ...downloads, ...history],
    [myTracks, downloads, history]
  );

  const handleLyricOffsetChange = useCallback((nextMs: number) => {
    const clamped = Math.max(-5000, Math.min(5000, Math.round(nextMs)));
    setLyricOffsetMs(clamped);
    if (engine.state.currentTrack) {
      saveLyricOffset(engine.state.currentTrack.key, clamped);
    }
  }, [engine.state.currentTrack]);

  const handleCopyLyrics = useCallback(() => {
    const text =
      lyrics && lyrics.timestamps.length >= 2
        ? lyrics.timestamps.map((t) => t.line).join('\n')
        : lyrics?.lines?.join('\n') || '';
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(() => pushToast('Текст песни скопирован', 'ok'));
  }, [lyrics, pushToast]);

  const toggleMiniMode = useCallback(async () => {
    const next = await window.vkDesktop.setMiniMode(!miniMode);
    setMiniMode(next);
    if (next) {
      setFocusOpen(false);
      setEqOpen(false);
      setCmdOpen(false);
      setOverrideTarget(null);
      setInfoTrack(null);
      setLrcTarget(null);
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

  const runSearch = useCallback(
    async (query: string, append = false) => {
      if (append && searchLoading) return;
      const q = (append ? submittedSearchQueryRef.current : query).trim();
      setPage('search');
      if (!q) return;
      if (!append) {
        submittedSearchQueryRef.current = q;
        saveSearchQuery(q);
      }
      const reqId = ++searchReqIdRef.current;
      const epoch = authEpochRef.current;
      setSearchLoading(true);
      const offset = append ? searchOffset : 0;
      const res = await window.vkDesktop.search(q, offset);
      if (searchReqIdRef.current !== reqId || authEpochRef.current !== epoch) return;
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
    async (artistName: string, artistId?: string, pushHistory = true) => {
      const clean = artistName.trim();
      if (!clean) return;
      if (pushHistory && page === 'artist' && activeArtist && activeArtist.name.toLowerCase() !== clean.toLowerCase()) {
        setArtistStack((prev) => [...prev.slice(-8), activeArtist]);
      } else if (page !== 'artist') {
        setArtistStack([]);
      }
      const reqId = ++artistReqIdRef.current;
      setActiveArtist({ name: clean, id: artistId });
      setArtistProfile(null);
      setArtistLoading(true);
      setPage('artist');
      const prof = await window.vkDesktop.getArtistProfile(clean, artistId);
      if (artistReqIdRef.current !== reqId) return;
      setArtistProfile(prof);
      setArtistLoading(false);
    },
    [page, activeArtist]
  );

  const handleArtistBack = useCallback(() => {
    if (artistStack.length > 0) {
      const prev = artistStack[artistStack.length - 1];
      setArtistStack((s) => s.slice(0, -1));
      void openArtistCard(prev.name, prev.id, false);
    } else {
      setPage('my');
    }
  }, [artistStack, openArtistCard]);

  const handleArtistClick = useCallback(
    (artistName: string, artistId?: string) => {
      void openArtistCard(artistName, artistId, true);
    },
    [openArtistCard]
  );

  const startTrackRadio = useCallback(
    async (track: VkTrack) => {
      pushToast(`Запускаю волну по «${track.title}»...`, 'info');
      const res = await window.vkDesktop.getSimilarTracks(track.key);
      if (res.tracks.length > 0) {
        engine.playFromList([track, ...res.tracks.filter((t) => t.key !== track.key)], 0);
        pushToast(`Волна: ${res.tracks.length} похожих треков`, 'ok');
      } else {
        pushToast(res.error || 'Похожие треки не найдены', 'err');
      }
    },
    [engine, pushToast]
  );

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

  // Scroll stage back to top & reset inline playlist rename on route transitions
  useEffect(() => {
    stageRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    setEditingPlId(null);
  }, [page, activePlaylist?.key, activeArtist?.name, activeCustomPlId]);

  const isFileDrag = (e: DragEvent<HTMLDivElement>) =>
    Array.from(e.dataTransfer?.types ?? []).includes('Files');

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

  const openPlaylist = async (pl: VkPlaylist, append = false) => {
    if (append && playlistLoading) return;
    const reqId = ++playlistReqIdRef.current;
    setPlaylistLoading(true);
    if (!append) {
      setActivePlaylist(pl);
      setPlaylistTracks([]);
      setPlaylistOffset(0);
      setPlaylistHasMore(false);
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
    const order: VisualizerMode[] = ['bars', 'wave', 'halo'];
    const next = order[(order.indexOf(visualizerMode) + 1) % order.length];
    void updateSettings({ visualizerMode: next });
    const labels: Record<VisualizerMode, string> = { bars: 'Спектр', wave: 'Волна', halo: 'Ореол' };
    pushToast(`Визуализатор: ${labels[next]}`, 'info');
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
    if (mode === 'library' || (mode === 'external' && myTrackKeys.has(track.key))) {
      const res = await window.vkDesktop.deleteTrack(track);
      if (res.ok) {
        setMyTracks((prev) => prev.filter((t) => t.key !== track.key));
        pushToast('Трек удалён из библиотеки', 'info');
      } else {
        pushToast(res.error || 'Не удалось удалить трек', 'err');
      }
    } else {
      const res = await window.vkDesktop.addTrack(track);
      if (res.ok) {
        setMyTracks((prev) => (prev.some((t) => t.key === track.key) ? prev : [{ ...track, isInLibrary: true }, ...prev]));
        pushToast('Добавлено в «Мою музыку»', 'ok');
      } else {
        pushToast(res.error || 'Не удалось добавить трек', 'err');
      }
    }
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

  const cyclePlaybackRate = () => {
    const idx = PLAYBACK_RATES.indexOf(engine.state.playbackRate as (typeof PLAYBACK_RATES)[number]);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    engine.setPlaybackRate(next);
    pushToast(`Скорость: ${next}x`, 'info');
  };

  const openContextMenu = (track: VkTrack, x: number, y: number, mode: 'library' | 'external' | 'offline') => {
    setContextMenu({
      track,
      x,
      y,
      mode,
      inLibrary: myTrackKeys.has(track.key),
    });
  };

  const ratioFromSeekClientX = (clientX: number): number => {
    const el = seekBarRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handleSeekPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (engine.state.duration <= 0) return;
    e.preventDefault();
    seekDragCleanupRef.current?.();
    setScrubRatio(ratioFromSeekClientX(e.clientX));

    const onMove = (ev: globalThis.PointerEvent) => {
      setScrubRatio(ratioFromSeekClientX(ev.clientX));
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      seekDragCleanupRef.current = null;
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      const finalRatio = ratioFromSeekClientX(ev.clientX);
      setScrubRatio(null);
      engine.seek(finalRatio);
      cleanup();
    };
    const onCancel = () => {
      setScrubRatio(null);
      cleanup();
    };
    seekDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const handleSeekMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (engine.state.duration <= 0 || !seekBarRef.current) return;
    const rect = seekBarRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setSeekHover({ ratio, x: e.clientX - rect.left });
  };

  const collapsed = Boolean(settings?.sidebarCollapsed);
  const progress =
    scrubRatio !== null
      ? scrubRatio
      : engine.state.duration > 0
      ? Math.max(0, Math.min(1, engine.state.currentTime / engine.state.duration))
      : 0;
  const fckOn = Boolean(fck?.installed && fck.settings.enabled);
  const isMusicPage =
    page === 'my' || page === 'playlists' || page === 'search' || page === 'recoms' || page === 'popular' || page === 'artist';

  const remoteCount = Number(fck?.remoteMeta?.count ?? 0);
  const yMatchable = Number(fck?.yandexMeta?.matchable ?? 0);
  const yTotal = Number(fck?.yandexMeta?.total ?? remoteCount) || 0;
  const yError = typeof fck?.yandexMeta?.error === 'string' ? fck.yandexMeta.error : '';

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
        currentTime={engine.state.currentTime}
        duration={engine.state.duration}
        activeLyric={activeMiniLyric}
        visualizerEnabled={visualizerEnabled}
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

  return (
    <div
      className="vkx-app"
      data-compact={settings?.compactMode ? 'true' : 'false'}
      data-reduced={settings?.reducedEffects ? 'true' : 'false'}
      onDragEnter={handleDragEnter}
      onDragOver={(e) => {
        if (isFileDrag(e)) e.preventDefault();
      }}
      onDragLeave={handleDragLeave}
      onDrop={(e) => void handleDropFiles(e)}
    >
      <div className="aurora-mesh" aria-hidden="true">
        <span className="aurora-orb orb-1" />
        <span className="aurora-orb orb-2" />
      </div>
      {engine.state.currentTrack?.coverUrl && (
        <div
          className="ambient-backdrop"
          style={{ backgroundImage: `url("${engine.state.currentTrack.coverUrl}")` }}
        />
      )}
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
            <form className="tb-search" onSubmit={(e) => handleSearch(e)}>
              <IconSearch size={14} />
              <input
                ref={searchInputRef}
                placeholder="Поиск треков и артистов... (Ctrl+K)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </form>
          )}
        </div>

        <div className="tb-right">
          {engine.state.currentTrack && (
            <button
              className="tb-now-pill"
              title="Открыть караоке-плеер (F)"
              onClick={() => setFocusOpen(true)}
            >
              {engine.state.isPlaying ? (
                <span className="eq-bars mini"><span /><span /><span /></span>
              ) : (
                <IconPlay size={10} />
              )}
              <span className="tb-now-text">
                {engine.state.currentTrack.artist} — {engine.state.currentTrack.title}
              </span>
            </button>
          )}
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

          <button
            className={`tb-fck-pill ${page === 'fckcensor' ? 'active' : ''}`}
            onClick={() => setPage('fckcensor')}
          >
            <span className={`dot ${fckUpdating ? 'warn' : fckOn ? 'ok' : 'off'}`} />
            FckCensor {fck?.version ? `v${fck.version}` : ''}
          </button>

          <div className="win-controls">
            <button
              className="win-btn"
              title="Командная палитра (Ctrl+P)"
              onClick={() => setCmdOpen(true)}
            >
              <IconCommand size={13} />
            </button>
            <button
              className="win-btn"
              title="Мини-плеер (Ctrl+M)"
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
              onClick={() => void updateSettings({ sidebarCollapsed: !collapsed })}
            >
              {collapsed ? <IconChevronRight size={15} /> : <IconChevronLeft size={15} />}
            </button>
          </div>

          <nav className="sb-nav">
            {[
              { id: 'my' as const, label: 'Моя музыка', icon: <IconMusic size={17} /> },
              { id: 'playlists' as const, label: 'Плейлисты', icon: <IconPlaylists size={17} /> },
              { id: 'search' as const, label: 'Поиск', icon: <IconSearch size={17} /> },
              { id: 'recoms' as const, label: 'Рекомендации', icon: <IconSparkles size={17} /> },
              { id: 'popular' as const, label: 'Чарты', icon: <IconFlame size={17} /> },
              { id: 'history' as const, label: 'История', icon: <IconHistory size={17} /> },
              { id: 'stats' as const, label: 'Статистика', icon: <IconBarChart size={17} /> },
              { id: 'downloads' as const, label: 'Скачанные', icon: <IconDownload size={17} /> },
            ].map((item) => (
              <button
                key={item.id}
                className={`sb-item ${page === item.id ? 'active' : ''}`}
                title={collapsed ? item.label : undefined}
                onClick={() => {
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

            {!collapsed && <div className="sb-divider-label">Система</div>}

            {[
              { id: 'fckcensor' as const, label: 'FckCensor', icon: <IconShield size={17} /> },
              { id: 'themes' as const, label: 'Дизайн', icon: <IconPalette size={17} /> },
              { id: 'discord' as const, label: 'Discord RPC', icon: <IconDiscord size={17} /> },
              { id: 'settings' as const, label: 'Настройки', icon: <IconSettings size={17} /> },
            ].map((item) => (
              <button
                key={item.id}
                className={`sb-item ${page === item.id ? 'active' : ''}`}
                title={collapsed ? item.label : undefined}
                onClick={() => setPage(item.id)}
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
                    <button className="link-btn" onClick={() => void window.vkDesktop.logout()}>
                      <IconLogOut size={11} /> Выйти
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => setPage('my')}>
                {collapsed ? 'VK' : 'Войти'}
              </button>
            )}
          </div>
        </aside>

        {/* Center Stage */}
        <main className="stage" ref={stageRef}>
          {isMusicPage && !auth.authenticated ? (
            <LoginScreen key="login" />
          ) : page === 'my' ? (
            <div className="page" key="page-my">
              <div className="page-head">
                <div>
                  <h1>Моя музыка</h1>
                  <p className="page-sub">
                    {filteredMyTracks.length} из {myTracks.length} треков
                  </p>
                </div>
                <div className="btn-row">
                  {filteredMyTracks.length > 0 && (
                    <>
                      <button className="btn btn-primary" onClick={() => engine.playFromList(filteredMyTracks, 0)}>
                        <IconPlay size={14} /> Слушать всё
                      </button>
                      <button className="btn" onClick={() => engine.playShuffled(filteredMyTracks)}>
                        <IconShuffle size={14} /> Перемешать
                      </button>
                      <button
                        className="btn"
                        disabled={Boolean(batchProgress)}
                        title="Скачать показанные треки на ПК"
                        onClick={() => void handleBatchDownload(filteredMyTracks)}
                      >
                        <IconDownload size={14} /> Скачать все
                      </button>
                    </>
                  )}
                  <button className="btn" onClick={() => void loadMyTracks(false)}>
                    <IconRefresh size={14} />
                  </button>
                </div>
              </div>

              {myTracks.length > 0 && (
                <div className="hero-banner">
                  <div className="hero-stat">
                    <span className="hero-val">{myTracks.length}</span>
                    <span className="hero-lbl">треков</span>
                  </div>
                  <div className="hero-sep" />
                  <div className="hero-stat">
                    <span className="hero-val">{formatHoursShort(myLibraryStats.totalSec)}</span>
                    <span className="hero-lbl">длительность</span>
                  </div>
                  <div className="hero-sep" />
                  <div className="hero-stat accent">
                    <span className="hero-val">{myLibraryStats.replaced}</span>
                    <span className="hero-lbl">⇄ FckCensor</span>
                  </div>
                </div>
              )}

              {myTracks.length > 0 && (
                <div className="filter-bar">
                  <div className="filter-input-wrap">
                    <IconSearch size={14} />
                    <input
                      placeholder="Фильтр по названию или артисту..."
                      value={filterText}
                      onChange={(e) => setFilterText(e.target.value)}
                    />
                  </div>
                  <select className="select filter-select" value={sortMode} onChange={(e) => setSortMode(e.target.value as SortMode)}>
                    <option value="default">По умолчанию</option>
                    <option value="title">По названию (А–Я)</option>
                    <option value="artist">По исполнителю (А–Я)</option>
                    <option value="duration">По длительности</option>
                    <option value="replaced">Только FckCensor ⇄</option>
                  </select>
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
                    onPlay={engine.playFromList}
                    onOverride={setOverrideTarget}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'library')}
                    onArtistClick={handleArtistClick}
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
                  <div className="page-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <button className="btn" onClick={() => setActivePlaylist(null)}>
                        <IconChevronLeft size={15} /> Назад
                      </button>
                      <div>
                        <h1>{activePlaylist.title}</h1>
                        <p className="page-sub">
                          {activePlaylist.authorName || `${playlistTracks.length} из ${activePlaylist.totalCount} треков`}
                        </p>
                      </div>
                    </div>
                    {playlistTracks.length > 0 && (
                      <div className="btn-row">
                        <button className="btn btn-primary" onClick={() => engine.playFromList(playlistTracks, 0)}>
                          <IconPlay size={14} /> Слушать
                        </button>
                        <button className="btn" onClick={() => engine.playShuffled(playlistTracks)}>
                          <IconShuffle size={14} />
                        </button>
                        <button
                          className="btn"
                          disabled={Boolean(batchProgress)}
                          onClick={() => void handleBatchDownload(playlistTracks)}
                        >
                          <IconDownload size={14} /> Скачать все
                        </button>
                      </div>
                    )}
                  </div>
                  <TrackList
                    tracks={playlistTracks}
                    currentKey={engine.state.currentTrack?.key ?? null}
                    isPlaying={engine.state.isPlaying}
                    markReplaced={markReplaced}
                    libraryKeys={myTrackKeys}
                    downloadingKeys={downloadingKeys}
                    onPlay={engine.playFromList}
                    onOverride={setOverrideTarget}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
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
                              <button className="btn btn-primary" onClick={() => engine.playFromList(activeCustomPlaylist.tracks, 0)}>
                                <IconPlay size={14} /> Слушать
                              </button>
                              <button className="btn" onClick={() => engine.playShuffled(activeCustomPlaylist.tracks)}>
                                <IconShuffle size={14} />
                              </button>
                            </>
                          )}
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
                        onPlay={engine.playFromList}
                        onOverride={setOverrideTarget}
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
                            {customPlaylists.map((pl) => (
                              <button key={pl.id} className="pl-card shine-card" onClick={() => setActiveCustomPlId(pl.id)}>
                                <div
                                  className="pl-cover custom-pl-cover"
                                  style={{ background: `linear-gradient(135deg, ${pl.accent}, rgba(14,14,24,0.9))` }}
                                >
                                  <IconMusic size={28} />
                                </div>
                                <div className="pl-title">{pl.title}</div>
                                <div className="pl-sub">{pl.tracks.length} треков · Локальная</div>
                              </button>
                            ))}
                          </div>
                        </>
                      )}

                      <div className="section-label">Плейлисты VK</div>
                      {playlists.length === 0 ? (
                        <div className="empty-state">Плейлисты не найдены</div>
                      ) : (
                        <div className="pl-grid">
                          {playlists.map((pl) => (
                            <button key={pl.key} className="pl-card shine-card" onClick={() => void openPlaylist(pl, false)}>
                              {pl.coverUrl ? (
                                <img className="pl-cover" src={pl.coverUrl} alt="" loading="lazy" />
                              ) : (
                                <div className="pl-cover tr-cover-empty"><IconPlaylists size={28} /></div>
                              )}
                              <div className="pl-title">{pl.title}</div>
                              <div className="pl-sub">{pl.authorName || `${pl.totalCount} треков`}</div>
                            </button>
                          ))}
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
              {searchLoading && searchResults.length === 0 ? (
                <div className="empty-state">Поиск...</div>
              ) : (
                <>
                  <TrackList
                    tracks={searchResults}
                    currentKey={engine.state.currentTrack?.key ?? null}
                    isPlaying={engine.state.isPlaying}
                    markReplaced={markReplaced}
                    libraryKeys={myTrackKeys}
                    downloadingKeys={downloadingKeys}
                    onPlay={engine.playFromList}
                    onOverride={setOverrideTarget}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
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
                    downloadingKeys={downloadingKeys}
                    onPlay={engine.playFromList}
                    onOverride={setOverrideTarget}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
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
                    downloadingKeys={downloadingKeys}
                    onPlay={engine.playFromList}
                    onOverride={setOverrideTarget}
                    onDownload={(t) => void handleDownload(t)}
                    onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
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
                      onClick={() => engine.playFromList(filteredHistory, 0)}
                    >
                      <IconPlay size={14} /> Слушать
                    </button>
                    <button
                      className="btn"
                      disabled={filteredHistory.length === 0}
                      onClick={() => engine.playShuffled(filteredHistory)}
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
                  onPlay={engine.playFromList}
                  onOverride={setOverrideTarget}
                  onDownload={(t) => void handleDownload(t)}
                  onAddOrDelete={(t) => void handleAddOrDelete(t, 'external')}
                  onArtistClick={handleArtistClick}
                  onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'external')}
                  mode="external"
                />
              )}
            </div>
          ) : page === 'artist' && activeArtist ? (
            <ArtistPage
              key={`artist-${activeArtist.id || activeArtist.name}`}
              artistName={activeArtist.name}
              profile={artistProfile}
              loading={artistLoading}
              canGoBack={artistStack.length > 0}
              libraryTracks={myTracks}
              libraryKeys={myTrackKeys}
              currentKey={engine.state.currentTrack?.key ?? null}
              isPlaying={engine.state.isPlaying}
              markReplaced={markReplaced}
              onBack={handleArtistBack}
              onPlay={engine.playFromList}
              onShuffle={engine.playShuffled}
              onStartRadio={(t) => void startTrackRadio(t)}
              onDownloadTop={(tracks) => void handleBatchDownload(tracks)}
              onOpenAlbum={(album) => {
                setActiveCustomPlId(null);
                setPage('playlists');
                void openPlaylist(album, false);
              }}
              onOpenArtist={handleArtistClick}
              onOverride={setOverrideTarget}
              onDownload={(t) => void handleDownload(t)}
              onAddOrDelete={(t) => void handleAddOrDelete(t, myTrackKeys.has(t.key) ? 'library' : 'external')}
              onContextMenu={(t, x, y) => openContextMenu(t, x, y, myTrackKeys.has(t.key) ? 'library' : 'external')}
            />
          ) : page === 'stats' ? (
            <StatsPage
              key="page-stats"
              stats={stats}
              onPlayTrack={(track) => engine.playFromList([track], 0)}
              onSearchArtist={handleArtistClick}
              onReset={() => {
                setStats(EMPTY_STATS);
                localStorage.removeItem(STATS_KEY);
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
                  onPlay={engine.playFromList}
                  onOverride={setOverrideTarget}
                  onAddOrDelete={(t) => void handleAddOrDelete(t, 'offline')}
                  onArtistClick={handleArtistClick}
                  onContextMenu={(t, x, y) => openContextMenu(t, x, y, 'offline')}
                  mode="offline"
                />
              )}
            </div>
          ) : page === 'fckcensor' ? (
            <div className="page" key="page-fck">
              <div className="page-head">
                <div>
                  <h1>FckCensor VK v{fck?.version ?? '0.5.6'}</h1>
                  <p className="page-sub">Автоматическая и ручная подмена цензурных и удалённых треков</p>
                </div>
                <span className={`badge ${fckOn ? 'badge-ok' : 'badge-off'}`}>
                  {fckOn ? 'Активен' : 'Выключен'}
                </span>
              </div>
              <div className="settings-grid">
                <div className="card">
                  <div className="card-title">База автозамен</div>
                  <div className="row-sub">
                    {remoteCount > 0
                      ? `Записей в списке: ${remoteCount} · с названиями: ${yMatchable}${yTotal ? ` из ${yTotal}` : ''}`
                      : 'База ещё не загружена — нажмите кнопку ниже'}
                  </div>
                  {yError && <div className="alert-err">{yError}</div>}
                  <div className="btn-row">
                    <button className="btn btn-primary" disabled={fckUpdating} onClick={() => void handleFckRefresh()}>
                      <IconRefresh size={14} /> {fckUpdating ? 'Обновление...' : 'Обновить базу'}
                    </button>
                    <button
                      className="btn"
                      onClick={() => void window.vkDesktop.fckBuildReport().then((r) => {
                        if (r.filePath) pushToast('Отчёт сохранён', 'ok');
                      })}
                    >
                      Отчёт (.txt)
                    </button>
                  </div>
                  <div className="field" style={{ marginTop: 6 }}>
                    <label>OAuth-токен Яндекс Музыки (опционально)</label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input className="input" type="password" value={tokenDraft} onChange={(e) => setTokenDraft(e.target.value)} />
                      <button className="btn" onClick={() => void handleFckToggle({ yandexToken: tokenDraft.trim() })}>Сохранить</button>
                    </div>
                  </div>
                </div>

                {fck && (
                  <div className="card">
                    <div className="card-title">Параметры подмены</div>
                    {[
                      { key: 'enabled' as const, label: 'FckCensor включён' },
                      { key: 'markReplaced' as const, label: 'Метка ⇄ у подменённых треков' },
                      { key: 'nameMatch' as const, label: 'Подмена по артисту и названию' },
                      { key: 'insertTracks' as const, label: 'Вставлять скрытые треки' },
                      { key: 'lite' as const, label: 'Упрощённый режим (только аудио)' },
                    ].map((opt) => (
                      <div className="toggle-row" key={opt.key}>
                        <span>{opt.label}</span>
                        <button
                          className={`toggle ${fck.settings[opt.key] ? 'on' : ''}`}
                          onClick={() => void handleFckToggle({ [opt.key]: !fck.settings[opt.key] })}
                        />
                      </div>
                    ))}
                  </div>
                )}

                <div className="card" style={{ gridColumn: '1 / -1' }}>
                  <div className="card-title">Ручные подмены ({overrides.length})</div>
                  {overrides.length === 0 ? (
                    <div className="row-sub">Нажмите ⇄ на любом треке, чтобы вручную заменить звук, название или обложку.</div>
                  ) : (
                    <div className="overrides-list">
                      {overrides.map((ov) => (
                        <div className="override-item" key={ov.key}>
                          <div>
                            <b>{ov.title || ov.key}</b>
                            <div className="row-sub">{ov.artist || ''} {ov.audioUrl ? `• ${ov.audioUrl}` : ''}</div>
                          </div>
                          <button
                            className="btn btn-danger"
                            onClick={async () => {
                              setOverrides(await window.vkDesktop.fckDeleteOverride(ov.key));
                              setFck(await window.vkDesktop.fckGetState());
                              pushToast('Подмена удалена', 'info');
                              refreshVisibleTracks();
                            }}
                          >
                            Удалить
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : page === 'themes' && settings ? (
            <div className="page" key="page-themes">
              <div className="page-head">
                <div>
                  <h1>Дизайн Vexa</h1>
                  <p className="page-sub">Темы, акцентный цвет и свой CSS</p>
                </div>
                <button className="btn" onClick={() => void window.vkDesktop.openThemesFolder()}>
                  <IconFolder size={14} /> themes/
                </button>
              </div>
              <div className="settings-grid">
                <div className="card">
                  <div className="card-title">Темы оформления</div>
                  <div className="theme-list">
                    {themes.map((t) => (
                      <button
                        key={t.id}
                        className={`theme-item ${settings.activeTheme === t.id ? 'active' : ''}`}
                        onClick={() => void updateSettings({ activeTheme: t.id })}
                      >
                        <div>
                          <div className="row-label">{t.name}</div>
                          <div className="row-sub">{t.description}</div>
                        </div>
                        <div className="swatches">
                          {t.previewColors.map((c, i) => (
                            <span key={i} className="swatch" style={{ background: c }} />
                          ))}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="card">
                  <div className="card-title">Акцентный цвет</div>
                  <div className="toggle-row">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <IconWand size={14} /> Адаптивный цвет под обложку
                    </span>
                    <button
                      className={`toggle ${settings.dynamicAccent !== false ? 'on' : ''}`}
                      onClick={() => void updateSettings({ dynamicAccent: settings.dynamicAccent === false })}
                    />
                  </div>
                  <div className="toggle-row">
                    <span>Компактный список треков</span>
                    <button
                      className={`toggle ${settings.compactMode ? 'on' : ''}`}
                      onClick={() => void updateSettings({ compactMode: !settings.compactMode })}
                    />
                  </div>
                  <div className="toggle-row">
                    <span>Режим производительности (без blur)</span>
                    <button
                      className={`toggle ${settings.reducedEffects ? 'on' : ''}`}
                      onClick={() => void updateSettings({ reducedEffects: !settings.reducedEffects })}
                    />
                  </div>
                  <div className="color-presets">
                    {ACCENT_PRESETS.map((c) => (
                      <button
                        key={c}
                        className={`color-dot ${settings.accentColor.toLowerCase() === c ? 'active' : ''}`}
                        style={{ background: c }}
                        onClick={() => void updateSettings({ accentColor: c })}
                      />
                    ))}
                    <input type="color" value={settings.accentColor} onChange={(e) => void updateSettings({ accentColor: e.target.value })} />
                  </div>
                  <div className="card-title" style={{ marginTop: 10 }}>Свой CSS</div>
                  <textarea className="textarea" value={cssDraft} onChange={(e) => setCssDraft(e.target.value)} placeholder="/* Любые стили поверх Vexa */" />
                  <div className="btn-row">
                    <button className="btn btn-primary" onClick={() => { void updateSettings({ customCss: cssDraft }); pushToast('CSS применён', 'ok'); }}>
                      Применить CSS
                    </button>
                    <button className="btn" onClick={() => { setCssDraft(''); void updateSettings({ customCss: '' }); }}>Сбросить</button>
                  </div>
                </div>
              </div>
            </div>
          ) : page === 'discord' && settings ? (
            <div className="page" key="page-discord">
              <div className="page-head">
                <div>
                  <h1>Discord Rich Presence</h1>
                  <p className="page-sub">Показывайте текущий трек в профиле Discord</p>
                </div>
                <span className={`badge ${discord.state === 'connected' ? 'badge-ok' : discord.state === 'error' ? 'badge-err' : 'badge-off'}`}>
                  {discord.state === 'connected' ? `Подключено: ${discord.username}` : discord.state === 'error' ? discord.error : 'Выключено'}
                </span>
              </div>
              <div className="settings-grid">
                <div className="card">
                  <div className="toggle-row">
                    <span>Включить Discord RPC</span>
                    <button
                      className={`toggle ${settings.discordRpc.enabled ? 'on' : ''}`}
                      onClick={() => void updateSettings({ discordRpc: { enabled: !settings.discordRpc.enabled } })}
                    />
                  </div>
                  <div className="field">
                    <label>Application Client ID</label>
                    <input className="input" placeholder="1234567890123456789" value={clientIdDraft} onChange={(e) => setClientIdDraft(e.target.value)} />
                  </div>
                  <button
                    className="btn btn-primary"
                    onClick={async () => {
                      await updateSettings({ discordRpc: { clientId: clientIdDraft.trim() } });
                      setDiscord(await window.vkDesktop.reconnectDiscord());
                    }}
                  >
                    Сохранить и подключить
                  </button>
                </div>
                <div className="card">
                  <div className="card-title">Отображение</div>
                  <div className="toggle-row">
                    <span>Показывать таймер</span>
                    <button className={`toggle ${settings.discordRpc.showTimestamps ? 'on' : ''}`} onClick={() => void updateSettings({ discordRpc: { showTimestamps: !settings.discordRpc.showTimestamps } })} />
                  </div>
                  <div className="toggle-row">
                    <span>Показывать обложку</span>
                    <button className={`toggle ${settings.discordRpc.showCoverArt ? 'on' : ''}`} onClick={() => void updateSettings({ discordRpc: { showCoverArt: !settings.discordRpc.showCoverArt } })} />
                  </div>
                  <div className="toggle-row">
                    <span>Показывать на паузе</span>
                    <button className={`toggle ${settings.discordRpc.showWhenPaused ? 'on' : ''}`} onClick={() => void updateSettings({ discordRpc: { showWhenPaused: !settings.discordRpc.showWhenPaused } })} />
                  </div>
                </div>
              </div>
            </div>
          ) : page === 'settings' && settings ? (
            <div className="page" key="page-settings">
              <div className="page-head"><h1>Настройки</h1></div>
              <div className="settings-grid">
                <div className="card">
                  <div className="card-title">Основные</div>
                  <div className="field">
                    <label>Домен VK API</label>
                    <select className="select" value={settings.apiDomain} onChange={(e) => void updateSettings({ apiDomain: e.target.value as VkApiDomain })}>
                      <option value="api.vk.com">api.vk.com</option>
                      <option value="api.vk.ru">api.vk.ru</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Папка для скачанных треков</label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        className="input"
                        readOnly
                        value={settings.downloadsDir || 'По умолчанию (Музыка/Vexa)'}
                      />
                      <button className="btn" onClick={() => void handlePickDownloadsDir()}>Выбрать</button>
                    </div>
                  </div>
                  <div className="field">
                    <label>Кроссфейд (плавный переход между треками)</label>
                    <select
                      className="select"
                      value={settings.crossfadeSec ?? 0}
                      onChange={(e) => void updateSettings({ crossfadeSec: Number(e.target.value) })}
                    >
                      <option value={0}>Выключен</option>
                      <option value={2}>2 секунды</option>
                      <option value={4}>4 секунды</option>
                      <option value={6}>6 секунд</option>
                    </select>
                  </div>
                  <div className="toggle-row">
                    <span>Адаптивный цвет под обложку</span>
                    <button className={`toggle ${settings.dynamicAccent !== false ? 'on' : ''}`} onClick={() => void updateSettings({ dynamicAccent: settings.dynamicAccent === false })} />
                  </div>
                  <div className="toggle-row">
                    <span>Автоволна (бесконечная очередь)</span>
                    <button className={`toggle ${settings.autoWave !== false ? 'on' : ''}`} onClick={() => void updateSettings({ autoWave: settings.autoWave === false })} />
                  </div>
                  <div className="toggle-row">
                    <span>Визуализатор спектра</span>
                    <button className={`toggle ${settings.visualizer !== false ? 'on' : ''}`} onClick={() => void updateSettings({ visualizer: settings.visualizer === false })} />
                  </div>
                  <div className="field">
                    <label>Стиль визуализатора (в караоке)</label>
                    <select
                      className="select"
                      value={visualizerMode}
                      onChange={(e) => void updateSettings({ visualizerMode: e.target.value as VisualizerMode })}
                    >
                      <option value="bars">Спектр с пиками</option>
                      <option value="wave">Неоновая волна</option>
                      <option value="halo">Зеркальный ореол</option>
                    </select>
                  </div>
                  <div className="btn-row" style={{ marginTop: 4 }}>
                    <button className="btn" onClick={() => void handleExportBackup()}>Экспорт копии (.json)</button>
                    <button className="btn" onClick={() => void handleImportBackup()}>Импорт копии</button>
                  </div>
                  <div className="toggle-row">
                    <span>Сворачивать в трей при закрытии</span>
                    <button className={`toggle ${settings.minimizeToTray ? 'on' : ''}`} onClick={() => void updateSettings({ minimizeToTray: !settings.minimizeToTray })} />
                  </div>
                  <div className="toggle-row">
                    <span>Глобальные медиа-клавиши</span>
                    <button className={`toggle ${settings.globalMediaKeys ? 'on' : ''}`} onClick={() => void updateSettings({ globalMediaKeys: !settings.globalMediaKeys })} />
                  </div>
                </div>
                <div className="card">
                  <div className="card-title">Горячие клавиши</div>
                  <div className="hotkey-list">
                    <div><kbd>Space</kbd> — Play / Pause</div>
                    <div><kbd>Ctrl+←/→</kbd> — Пред. / След. трек</div>
                    <div><kbd>←/→</kbd> — Перемотка ±5 сек</div>
                    <div><kbd>↑/↓</kbd> — Громкость · <kbd>M</kbd> — Без звука</div>
                    <div><kbd>S</kbd> — Перемешать · <kbd>R</kbd> — Повтор</div>
                    <div><kbd>Ctrl+K</kbd> — Поиск · <kbd>Ctrl+P</kbd> — Палитра команд</div>
                    <div><kbd>Ctrl+M</kbd> — Мини-плеер · <kbd>F</kbd> — Караоке</div>
                    <div><kbd>L</kbd> — Текст песни · <kbd>E</kbd> — Эквалайзер & FX</div>
                  </div>
                </div>
                <div className="card update-card">
                  <div className="update-header">
                    <div className="card-title" style={{ marginBottom: 0 }}>Обновления программы</div>
                    <span className="update-version-badge">Vexa v{appVersion}</span>
                  </div>
                  <div className="toggle-row">
                    <span>Проверять обновления при запуске</span>
                    <button
                      className={`toggle ${settings.autoCheckUpdates !== false ? 'on' : ''}`}
                      onClick={() => void updateSettings({ autoCheckUpdates: settings.autoCheckUpdates === false })}
                    />
                  </div>
                  <div className={`update-status-row status-${updateState}`}>
                    {updateState === 'idle' && 'Нажмите «Проверить обновления», чтобы узнать о новых версиях.'}
                    {updateState === 'checking' && 'Проверяем обновления на GitHub...'}
                    {updateState === 'up-to-date' && `Установлена последняя версия (v${appVersion}).`}
                    {updateState === 'available' && updateInfo?.version && `Доступна новая версия: Vexa v${updateInfo.version}!`}
                    {updateState === 'downloading' && `Скачивание обновления... ${updateProgress?.percent ?? 0}%`}
                    {updateState === 'installing' && 'Установка обновления и перезапуск Vexa...'}
                    {updateState === 'error' && (updateError || 'Не удалось проверить обновления.')}
                  </div>
                  {updateInfo?.available && updateInfo.notes && (
                    <div className="update-notes">{updateInfo.notes}</div>
                  )}
                  {(updateState === 'downloading' || updateState === 'installing') && updateProgress && (
                    <div className="update-progress">
                      <div className="update-progress-bar">
                        <div className="update-progress-fill" style={{ width: `${updateProgress.percent}%` }} />
                      </div>
                      <div className="update-progress-meta">
                        <span>
                          {updateProgress.total > 0
                            ? `${formatBytesMb(updateProgress.downloaded)} / ${formatBytesMb(updateProgress.total)}`
                            : formatBytesMb(updateProgress.downloaded)}
                        </span>
                        <span>{updateProgress.percent}%</span>
                      </div>
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                    <button
                      className="btn"
                      disabled={updateState === 'checking' || updateState === 'downloading' || updateState === 'installing'}
                      onClick={() => void handleCheckUpdate(false)}
                    >
                      <IconRefresh size={14} /> Проверить обновления
                    </button>
                    {updateInfo?.available && updateInfo.version && updateState !== 'downloading' && updateState !== 'installing' && (
                      <button className="btn btn-primary" onClick={() => void handleInstallUpdate()}>
                        <IconDownload size={14} /> Обновить до v{updateInfo.version}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </main>

        {/* Right Drawer: Lyrics & Queue */}
        <NowPlayingDrawer
          openTab={drawerTab}
          currentTrack={engine.state.currentTrack}
          currentTime={engine.state.currentTime}
          duration={engine.state.duration}
          lyrics={lyrics}
          lyricsLoading={lyricsLoading}
          lyricOffsetMs={lyricOffsetMs}
          onLyricOffsetChange={handleLyricOffsetChange}
          onCopyLyrics={handleCopyLyrics}
          onEditLyrics={() => engine.state.currentTrack && setLrcTarget(engine.state.currentTrack)}
          queue={engine.state.queue}
          currentIndex={engine.state.currentIndex}
          onSeek={engine.seek}
          onPlayFromQueue={engine.playFromList}
          onRemoveFromQueue={engine.removeFromQueue}
          onMoveQueueItem={engine.moveQueueItem}
          onClearQueue={engine.clearQueue}
          autoWave={settings?.autoWave !== false}
          onToggleAutoWave={() => void updateSettings({ autoWave: settings?.autoWave === false })}
          onTabChange={setDrawerTab}
          onClose={() => setDrawerTab(null)}
        />
      </div>

      {/* Bottom Glass Player Bar */}
      <footer className="playerbar">
        <div className="pb-left">
          <button
            className="pb-cover-btn"
            key={engine.state.currentTrack?.key || 'empty'}
            title="Открыть полноэкранный плеер (F)"
            onClick={() => engine.state.currentTrack && setFocusOpen(true)}
          >
            {engine.state.currentTrack?.coverUrl ? (
              <img className="pb-cover" src={engine.state.currentTrack.coverUrl} alt="" />
            ) : (
              <div className="pb-cover tr-cover-empty"><IconMusic size={18} /></div>
            )}
          </button>
          <div className="pb-meta">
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
                <button
                  className="tr-artist-link"
                  onClick={() => {
                    const tr = engine.state.currentTrack;
                    if (!tr) return;
                    const first = tr.artists?.[0];
                    handleArtistClick(first?.name || tr.artist.split(',')[0].trim(), first?.id);
                  }}
                >
                  {engine.state.currentTrack.artist}
                </button>
              ) : (
                'Выберите трек'
              )}
            </div>
          </div>
          {engine.state.currentTrack && !engine.state.currentTrack.localPath && (
            <button
              className={`pb-heart-btn ${myTrackKeys.has(engine.state.currentTrack.key) ? 'liked' : ''}`}
              title={myTrackKeys.has(engine.state.currentTrack.key) ? 'В «Моей музыке»' : 'Добавить в «Мою музыку»'}
              onClick={() => {
                const tr = engine.state.currentTrack;
                if (!tr) return;
                void handleAddOrDelete(tr, myTrackKeys.has(tr.key) ? 'library' : 'external');
              }}
            >
              {myTrackKeys.has(engine.state.currentTrack.key) ? <IconHeartFilled size={15} /> : <IconHeart size={15} />}
            </button>
          )}
          {engine.state.currentTrack && visualizerEnabled && (
            <AudioVisualizer
              getAnalyser={engine.getAnalyser}
              isPlaying={engine.state.isPlaying}
              enabled={visualizerEnabled}
              variant="mini"
            />
          )}
        </div>

        <div className="pb-center">
          <div className="pb-controls">
            <button className={`pb-btn ${engine.state.shuffle ? 'active' : ''}`} title="Перемешать (S)" onClick={engine.toggleShuffle}>
              <IconShuffle size={15} />
            </button>
            <button className="pb-btn" title="Предыдущий" onClick={engine.playPrev}>
              <IconPrev size={18} />
            </button>
            <button className="pb-play" title="Play / Pause" onClick={engine.togglePlayPause}>
              {engine.state.isLoading ? <div className="spinner spinner-sm" /> : engine.state.isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
            </button>
            <button className="pb-btn" title="Следующий" onClick={engine.playNext}>
              <IconNext size={18} />
            </button>
            <button className={`pb-btn ${engine.state.repeat !== 'off' ? 'active' : ''}`} title="Повтор (R)" onClick={engine.cycleRepeat}>
              <IconRepeat size={15} />
              {engine.state.repeat === 'one' && <span className="repeat-one">1</span>}
            </button>
          </div>
          <div className="pb-seek-row">
            <span className="pb-time">{formatTime(scrubRatio !== null ? scrubRatio * engine.state.duration : engine.state.currentTime)}</span>
            <div
              ref={seekBarRef}
              className="pb-seek"
              onPointerDown={handleSeekPointerDown}
              onMouseMove={handleSeekMouseMove}
              onMouseLeave={() => setSeekHover(null)}
            >
              <div className="pb-seek-fill" style={{ width: `${progress * 100}%` }} />
              {engine.state.loopA !== null && engine.state.duration > 0 && (
                <div
                  className="ab-segment"
                  style={{
                    left: `${Math.min(100, (engine.state.loopA / engine.state.duration) * 100)}%`,
                    width: `${
                      engine.state.loopB !== null
                        ? Math.max(1, ((engine.state.loopB - engine.state.loopA) / engine.state.duration) * 100)
                        : 1.2
                    }%`,
                  }}
                />
              )}
              <span className="pb-seek-thumb" style={{ left: `${progress * 100}%` }} />
              {seekHover && (
                <span className="seek-tooltip" style={{ left: seekHover.x }}>
                  {formatTime(seekHover.ratio * engine.state.duration)}
                </span>
              )}
            </div>
            <span className="pb-time">{formatTime(engine.state.duration)}</span>
          </div>
        </div>

        <div className="pb-right">
          <button
            className={`speed-pill ${engine.state.loopA !== null ? 'active' : ''}`}
            title="Повтор отрезка A–B (1 клик = старт A, 2 клик = конец B, 3 = сброс)"
            onClick={() => {
              const phase = engine.toggleAbLoop();
              if (phase === 'setA') pushToast('Точка A установлена', 'info');
              else if (phase === 'setB') pushToast('Точка B установлена — петля активна', 'ok');
              else pushToast('Петля A–B сброшена', 'info');
            }}
          >
            {engine.state.loopA !== null && engine.state.loopB !== null ? 'AB' : engine.state.loopA !== null ? 'A→' : 'A-B'}
          </button>
          <button
            className={`speed-pill ${engine.state.playbackRate !== 1 ? 'active' : ''}`}
            title="Скорость воспроизведения"
            onClick={cyclePlaybackRate}
          >
            {engine.state.playbackRate}x
          </button>

          {engine.state.currentTrack && (
            <button className="pb-btn" title="Подменить (FckCensor)" onClick={() => setOverrideTarget(engine.state.currentTrack)}>
              <IconSwap size={15} />
            </button>
          )}
          <button
            className={`pb-btn ${currentEq.enabled ? 'active' : ''}`}
            title="Эквалайзер (E)"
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

          <button className={`pb-btn ${drawerTab === 'lyrics' ? 'active' : ''}`} title="Текст песни (L)" onClick={() => setDrawerTab(drawerTab === 'lyrics' ? null : 'lyrics')}>
            <IconLyrics size={16} />
          </button>
          <button className={`pb-btn ${drawerTab === 'queue' ? 'active' : ''}`} title="Очередь" onClick={() => setDrawerTab(drawerTab === 'queue' ? null : 'queue')}>
            <IconQueue size={16} />
            {engine.state.queue.length > 0 && (
              <span className="pb-queue-badge">{engine.state.queue.length > 99 ? '99+' : engine.state.queue.length}</span>
            )}
          </button>
          <button className="pb-btn" title="Полноэкранный плеер (F)" onClick={() => engine.state.currentTrack && setFocusOpen(true)}>
            <IconMaximize size={15} />
          </button>
          <button className="pb-btn" title="Без звука (M)" onClick={engine.toggleMute}>
            {engine.state.muted || engine.state.volume <= 0.01 ? <IconMute size={16} /> : <IconVolume size={16} />}
          </button>
          <input
            className="pb-vol"
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={engine.state.muted ? 0 : engine.state.volume}
            onChange={(e) => engine.setVolume(parseFloat(e.target.value))}
          />
        </div>
      </footer>

      {/* Right-click Track Context Menu */}
      <TrackContextMenu
        menu={contextMenu}
        customPlaylists={customPlaylists}
        onClose={() => setContextMenu(null)}
        onPlayNow={(track) => engine.playFromList([track], 0)}
        onPlayNext={(track) => {
          engine.playNextInQueue(track);
          pushToast(`Следующим: «${track.title}»`, 'ok');
        }}
        onAddToQueue={(track) => {
          engine.addToQueue(track);
          pushToast(`Добавлено в очередь: «${track.title}»`, 'info');
        }}
        onOpenArtist={handleArtistClick}
        onStartRadio={(track) => void startTrackRadio(track)}
        onAddToCustomPlaylist={addTrackToCustomPlaylist}
        onOverride={setOverrideTarget}
        onDownload={(track) => void handleDownload(track)}
        onShowInfo={setInfoTrack}
        onCopy={(track) => {
          void navigator.clipboard?.writeText(`${track.artist} — ${track.title}`).then(() => {
            pushToast('Скопировано в буфер', 'ok');
          });
        }}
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
        currentTime={engine.state.currentTime}
        duration={engine.state.duration}
        shuffle={engine.state.shuffle}
        repeat={engine.state.repeat}
        queue={engine.state.queue}
        currentIndex={engine.state.currentIndex}
        lyrics={lyrics}
        lyricsLoading={lyricsLoading}
        lyricOffsetMs={lyricOffsetMs}
        onLyricOffsetChange={handleLyricOffsetChange}
        onCopyLyrics={handleCopyLyrics}
        onEditLyrics={() => engine.state.currentTrack && setLrcTarget(engine.state.currentTrack)}
        visualizerEnabled={visualizerEnabled}
        visualizerMode={visualizerMode}
        onCycleVisualizerMode={handleCycleVisualizerMode}
        loopA={engine.state.loopA}
        loopB={engine.state.loopB}
        onToggleAbLoop={engine.toggleAbLoop}
        markReplaced={markReplaced}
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
      />

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        themes={themes}
        tracks={allQuickTracks}
        onNavigate={(nextPage) => {
          setPage(nextPage);
          if (nextPage === 'playlists') {
            setActivePlaylist(null);
            setActiveCustomPlId(null);
          }
          if (nextPage === 'downloads') void loadDownloads();
        }}
        onPlayTrack={(track) => engine.playFromList([track], 0)}
        onSelectTheme={(id) => void updateSettings({ activeTheme: id })}
        onApplyEqPreset={(id) => {
          const preset = EQ_PRESETS[id];
          if (preset) {
            void updateSettings({ equalizer: { ...currentEq, enabled: true, preset: id, gains: [...preset.gains] } });
            pushToast(`EQ: ${preset.label}`, 'ok');
          }
        }}
        onToggleFocus={() => engine.state.currentTrack && setFocusOpen((v) => !v)}
        onToggleMini={() => void toggleMiniMode()}
        onOpenEq={() => setEqOpen(true)}
        onRefreshFck={() => void handleFckRefresh()}
        onSetSleep={(m) => {
          engine.setSleepTimer(m);
          pushToast(m === 'off' ? 'Таймер сна выключен' : `Таймер сна: ${m === 'track' ? 'в конце трека' : `${m} мин`}`, 'info');
        }}
      />

      <EqualizerModal
        open={eqOpen}
        eq={currentEq}
        playbackRate={engine.state.playbackRate}
        preservesPitch={engine.state.preservesPitch}
        onChange={updateEqualizerOptimistic}
        onApplyVibe={(rate, pitchLocked, eqPatch) => {
          engine.applyVibe(rate, pitchLocked);
          if (eqPatch) updateEqualizerOptimistic({ ...currentEq, ...eqPatch });
        }}
        onSetPreservesPitch={engine.setPreservesPitch}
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

      <CustomLyricsModal
        open={Boolean(lrcTarget)}
        track={lrcTarget}
        initialText={
          lrcTarget
            ? getCustomLyrics(lrcTarget.key) ??
              (lrcTarget.key === engine.state.currentTrack?.key
                ? lyrics && lyrics.timestamps.length >= 2
                  ? lyrics.timestamps
                      .map((t) => {
                        const m = Math.floor(t.begin / 60000);
                        const s = Math.floor((t.begin % 60000) / 1000);
                        const cs = Math.floor((t.begin % 1000) / 10);
                        return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}] ${t.line}`;
                      })
                      .join('\n')
                  : lyrics?.lines?.join('\n') || ''
                : '')
            : ''
        }
        hasCustom={Boolean(lrcTarget && getCustomLyrics(lrcTarget.key))}
        onSave={(raw) => {
          const tr = lrcTarget;
          if (!tr) return;
          saveCustomLyrics(tr.key, raw);
          if (tr.key === engine.state.currentTrack?.key) {
            setLyrics(parseCustomLrcText(raw));
          }
          pushToast('Свой текст сохранён', 'ok');
        }}
        onReset={() => {
          const tr = lrcTarget;
          if (!tr) return;
          deleteCustomLyrics(tr.key);
          if (tr.key === engine.state.currentTrack?.key) {
            loadLyricsForTrack(tr);
          }
          pushToast('Исходный текст восстановлен', 'info');
        }}
        onClose={() => setLrcTarget(null)}
      />
    </div>
  );
}
