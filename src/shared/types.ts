export type VkApiDomain = 'api.vk.com' | 'api.vk.ru';
export type VkClientProfile = 'kate' | 'vk_android';

export interface DiscordRpcSettings {
  enabled: boolean;
  clientId: string;
  showTimestamps: boolean;
  showCoverArt: boolean;
  showWhenPaused: boolean;
}

export interface EqSettings {
  enabled: boolean;
  preset: string;
  gains: number[];
  preamp?: number;
  bassBoost?: number;
  surround?: 'off' | 'studio' | 'hall';
}

export type SleepTimerMode = 'off' | 'track' | '15' | '30' | '45' | '60';
export type VisualizerMode = 'bars' | 'wave' | 'halo';

export interface AppSettings {
  apiDomain: VkApiDomain;
  activeTheme: string;
  accentColor: string;
  customCss: string;
  sidebarCollapsed: boolean;
  minimizeToTray: boolean;
  globalMediaKeys: boolean;
  volume: number;
  downloadsDir: string;
  visualizer: boolean;
  visualizerMode: VisualizerMode;
  autoWave: boolean;
  dynamicAccent: boolean;
  crossfadeSec: number;
  compactMode: boolean;
  reducedEffects: boolean;
  autoCheckUpdates: boolean;
  equalizer: EqSettings;
  discordRpc: DiscordRpcSettings;
}

export type SettingsPatch = Partial<Omit<AppSettings, 'discordRpc' | 'equalizer'>> & {
  discordRpc?: Partial<DiscordRpcSettings>;
  equalizer?: Partial<EqSettings>;
};

export interface VkUser {
  id: number;
  name: string;
  avatarUrl: string;
}

export interface AuthState {
  authenticated: boolean;
  loading: boolean;
  user: VkUser | null;
  profile: VkClientProfile;
}

export interface QrSession {
  ok: boolean;
  authHash?: string;
  authCode?: string;
  authId?: string;
  authUrl?: string;
  qrDataUrl?: string;
  expiresAt?: number;
  error?: string;
}

export interface QrPollResult {
  status: 'waiting' | 'scanned' | 'need_code' | 'confirmed' | 'expired' | 'error';
  auth?: AuthState;
  codeLength?: number;
  detail?: string;
  error?: string;
}

export interface LoginRequest {
  username: string;
  password: string;
  profile: VkClientProfile;
  code?: string;
  captchaSid?: string;
  captchaKey?: string;
  forceSms?: boolean;
}

export interface LoginResult {
  ok: boolean;
  auth?: AuthState;
  need2fa?: boolean;
  validationType?: string;
  phoneMask?: string;
  validationSid?: string;
  needCaptcha?: boolean;
  captchaSid?: string;
  captchaImg?: string;
  needTokenFallback?: boolean;
  error?: string;
}

export interface VkArtistRef {
  id?: string;
  name: string;
}

export interface VkAlbumRef {
  id: number;
  ownerId: number;
  accessKey: string;
  title: string;
  coverUrl: string;
}

export interface VkTrack {
  key: string;
  ownerId: number;
  audioId: number;
  title: string;
  subtitle?: string;
  artist: string;
  artists?: VkArtistRef[];
  album?: VkAlbumRef;
  duration: number;
  coverUrl: string;
  url: string;
  accessKey?: string;
  lyricsId?: number;
  lyricsUrl?: string;
  isReplaced: boolean;
  isRestricted: boolean;
  isInLibrary?: boolean;
  localPath?: string;
  fileSizeBytes?: number;
}

export interface VkArtistProfile {
  id?: string;
  name: string;
  photoUrl: string;
  tracks: VkTrack[];
  albums: VkPlaylist[];
  relatedArtists: string[];
  error?: string;
}

export interface CustomPlaylist {
  id: string;
  title: string;
  accent: string;
  tracks: VkTrack[];
  createdAt: number;
}

export interface VkPlaylist {
  key: string;
  ownerId: number;
  playlistId: number;
  accessHash: string;
  title: string;
  subtitle?: string;
  authorName: string;
  coverUrl: string;
  totalCount: number;
}

export interface VkSectionResult {
  tracks: VkTrack[];
  playlists: VkPlaylist[];
  nextOffset: number;
  hasMore: boolean;
  error?: string;
}

export interface ResolvedAudio {
  ok: boolean;
  url?: string;
  isHls?: boolean;
  title?: string;
  artist?: string;
  coverUrl?: string;
  lyricsUrl?: string;
  isReplaced?: boolean;
  error?: string;
}

export interface DownloadResult {
  ok: boolean;
  filePath?: string;
  error?: string;
}

export interface SyncedLyricLine {
  begin: number;
  end: number;
  line: string;
}

export interface VkLyricsResult {
  lines: string[] | null;
  timestamps: SyncedLyricLine[];
  source: string;
}

export interface ManualOverride {
  key: string;
  title?: string;
  artist?: string;
  coverUrl?: string;
  audioUrl?: string;
}

export interface TrackState {
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  isReplaced?: boolean;
  updatedAt: number;
}

export interface ThemeInfo {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  previewColors: [string, string, string];
  css?: string;
}

export interface DiscordStatus {
  state: 'disabled' | 'connecting' | 'connected' | 'error';
  username?: string;
  error?: string;
}

export interface FckCensorSettings {
  enabled: boolean;
  markReplaced: boolean;
  nameMatch: boolean;
  insertTracks: boolean;
  lite: boolean;
  yandexToken: string;
  listUrl: string;
  refreshHours: number;
}

export interface FckCensorState {
  installed: boolean;
  version: string;
  ready: boolean;
  settings: FckCensorSettings;
  remoteMeta: Record<string, unknown> | null;
  yandexMeta: Record<string, unknown> | null;
  overridesCount: number;
}

export type AppPage =
  | 'my'
  | 'playlists'
  | 'search'
  | 'recoms'
  | 'popular'
  | 'artist'
  | 'history'
  | 'stats'
  | 'downloads'
  | 'fckcensor'
  | 'themes'
  | 'discord'
  | 'settings';

export type RepeatMode = 'off' | 'all' | 'one';
export type MediaCommand = 'playPause' | 'next' | 'prev';

export interface AppUpdateInfo {
  available: boolean;
  currentVersion: string;
  version?: string;
  date?: string;
  notes?: string;
  error?: string;
}

export interface AppUpdateProgress {
  phase: 'downloading' | 'installing' | 'restarting';
  downloaded: number;
  total: number;
  percent: number;
}

export interface ShellApi {
  // Window controls
  minimize: () => void;
  maximize: () => void;
  close: () => void;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
  isAlwaysOnTop: () => Promise<boolean>;
  setAlwaysOnTop: (flag: boolean) => Promise<boolean>;
  setMiniMode: (enabled: boolean) => Promise<boolean>;
  startDragging?: () => void;
  proxyImageUrl?: (url: string) => string;
  onFileDrop?: (cb: (event: { type: 'enter' | 'leave' | 'drop'; paths?: string[] }) => void) => () => void;

  // Native Auth (QR + Password/2FA + Token)
  getAuth: () => Promise<AuthState>;
  qrStart: () => Promise<QrSession>;
  qrPoll: (authHash: string) => Promise<QrPollResult>;
  qrVerifyCode: (authHash: string, code: string) => Promise<QrPollResult>;
  loginWithPassword: (req: LoginRequest) => Promise<LoginResult>;
  loginWithToken: (tokenOrUrl: string, profile: VkClientProfile) => Promise<LoginResult>;
  openOAuthInBrowser: (profile: VkClientProfile) => Promise<void>;
  logout: () => Promise<AuthState>;
  onAuthChange: (cb: (auth: AuthState) => void) => () => void;

  // Direct VK Audio API + FckCensor Matcher
  getMyTracks: (offset?: number) => Promise<VkSectionResult>;
  getPlaylists: () => Promise<VkSectionResult>;
  getPlaylistTracks: (
    ownerId: number,
    playlistId: number,
    accessHash: string,
    offset?: number
  ) => Promise<VkSectionResult>;
  search: (query: string, offset?: number) => Promise<VkSectionResult>;
  getRecommendations: (offset?: number) => Promise<VkSectionResult>;
  getPopular: (offset?: number) => Promise<VkSectionResult>;
  getArtistProfile: (name: string, artistId?: string) => Promise<VkArtistProfile>;
  getSimilarTracks: (targetAudioKey: string) => Promise<VkSectionResult>;
  resolveAudio: (track: VkTrack, forceRefresh?: boolean) => Promise<ResolvedAudio>;
  getLyrics: (track: VkTrack) => Promise<VkLyricsResult>;
  addTrack: (track: VkTrack) => Promise<{ ok: boolean; error?: string }>;
  deleteTrack: (track: VkTrack) => Promise<{ ok: boolean; error?: string }>;

  // Offline Downloads
  downloadTrack: (track: VkTrack) => Promise<DownloadResult>;
  listDownloadedTracks: () => Promise<VkTrack[]>;
  deleteDownloadedTrack: (filePath: string) => Promise<boolean>;
  openDownloadsFolder: () => Promise<void>;
  importLocalAudioFiles: (filePaths: string[]) => Promise<{ ok: boolean; imported: number; error?: string }>;
  getPathForFile: (file: File) => string;

  // Playback sync -> Tray / Thumbar / Discord RPC
  reportTrackState: (track: TrackState | null) => void;
  onMediaCommand: (cb: (cmd: MediaCommand) => void) => () => void;

  // FckCensor VK native runtime + manual overrides
  fckGetState: () => Promise<FckCensorState>;
  fckUpdateSettings: (patch: Partial<FckCensorSettings>) => Promise<FckCensorState>;
  fckRefreshDatabase: () => Promise<{ ok: boolean; error?: string }>;
  fckBuildReport: () => Promise<{ ok: boolean; text?: string; filePath?: string; error?: string }>;
  fckListOverrides: () => Promise<ManualOverride[]>;
  fckSaveOverride: (entry: ManualOverride) => Promise<ManualOverride[]>;
  fckDeleteOverride: (key: string) => Promise<ManualOverride[]>;
  pickAudioFile: () => Promise<string | null>;
  pickFolder: () => Promise<string | null>;
  onFckStateChange: (cb: (state: FckCensorState) => void) => () => void;

  // Settings & Themes
  getSettings: () => Promise<AppSettings>;
  updateSettings: (patch: SettingsPatch) => Promise<AppSettings>;
  onSettingsChange: (cb: (settings: AppSettings) => void) => () => void;
  listThemes: () => Promise<ThemeInfo[]>;
  openThemesFolder: () => Promise<void>;

  // Discord RPC
  getDiscordStatus: () => Promise<DiscordStatus>;
  reconnectDiscord: () => Promise<DiscordStatus>;
  onDiscordStatus: (cb: (status: DiscordStatus) => void) => () => void;

  // Backup Export / Import
  exportBackup: (json: string) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  importBackup: () => Promise<{ ok: boolean; json?: string; error?: string }>;

  // App Auto-Updater
  getAppVersion?: () => Promise<string>;
  checkAppUpdate?: () => Promise<AppUpdateInfo>;
  installAppUpdate?: (
    onProgress?: (p: AppUpdateProgress) => void
  ) => Promise<{ ok: boolean; error?: string }>;
}

declare global {
  interface Window {
    vkDesktop: ShellApi;
  }
}
