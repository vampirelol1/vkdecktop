import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AppSettings,
  AuthState,
  DiscordStatus,
  FckCensorSettings,
  FckCensorState,
  LoginRequest,
  ManualOverride,
  MediaCommand,
  SettingsPatch,
  ShellApi,
  TrackState,
  VkClientProfile,
  VkTrack,
} from '../shared/types';

function onChannel<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: ShellApi = {
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onMaximizedChange: (cb) => onChannel<boolean>('window:maximized-changed', cb),
  isAlwaysOnTop: () => ipcRenderer.invoke('window:is-always-on-top'),
  setAlwaysOnTop: (flag: boolean) => ipcRenderer.invoke('window:set-always-on-top', flag),
  setMiniMode: (enabled: boolean) => ipcRenderer.invoke('window:set-mini-mode', enabled),

  getAuth: () => ipcRenderer.invoke('auth:get'),
  qrStart: () => ipcRenderer.invoke('auth:qr-start'),
  qrPoll: (authHash: string) => ipcRenderer.invoke('auth:qr-poll', authHash),
  qrVerifyCode: (authHash: string, code: string) => ipcRenderer.invoke('auth:qr-verify', authHash, code),
  loginWithPassword: (req: LoginRequest) => ipcRenderer.invoke('auth:login-password', req),
  loginWithToken: (tokenOrUrl: string, profile: VkClientProfile) =>
    ipcRenderer.invoke('auth:login-token', tokenOrUrl, profile),
  openOAuthInBrowser: (profile: VkClientProfile) => ipcRenderer.invoke('auth:open-oauth-browser', profile),
  logout: () => ipcRenderer.invoke('auth:logout'),
  onAuthChange: (cb) => onChannel<AuthState>('auth:changed', cb),

  getMyTracks: (offset?: number) => ipcRenderer.invoke('vk:my-tracks', offset),
  getPlaylists: () => ipcRenderer.invoke('vk:playlists'),
  getPlaylistTracks: (ownerId: number, playlistId: number, accessHash: string, offset?: number) =>
    ipcRenderer.invoke('vk:playlist-tracks', ownerId, playlistId, accessHash, offset),
  search: (query: string, offset?: number) => ipcRenderer.invoke('vk:search', query, offset),
  getRecommendations: (offset?: number) => ipcRenderer.invoke('vk:recoms', offset),
  getPopular: (offset?: number) => ipcRenderer.invoke('vk:popular', offset),
  getArtistProfile: (name: string, artistId?: string) => ipcRenderer.invoke('vk:artist-profile', name, artistId),
  getSimilarTracks: (targetAudioKey: string) => ipcRenderer.invoke('vk:similar-tracks', targetAudioKey),
  resolveAudio: (track: VkTrack, forceRefresh = false) => ipcRenderer.invoke('vk:resolve-audio', track, forceRefresh),
  getLyrics: (track: VkTrack) => ipcRenderer.invoke('vk:lyrics', track),
  addTrack: (track: VkTrack) => ipcRenderer.invoke('vk:add-track', track),
  deleteTrack: (track: VkTrack) => ipcRenderer.invoke('vk:delete-track', track),

  downloadTrack: (track: VkTrack) => ipcRenderer.invoke('downloads:save', track),
  listDownloadedTracks: () => ipcRenderer.invoke('downloads:list'),
  deleteDownloadedTrack: (filePath: string) => ipcRenderer.invoke('downloads:delete', filePath),
  openDownloadsFolder: () => ipcRenderer.invoke('downloads:open-folder'),
  importLocalAudioFiles: (filePaths: string[]) => ipcRenderer.invoke('downloads:import-files', filePaths),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },

  reportTrackState: (track: TrackState | null) => ipcRenderer.send('media:report-state', track),
  onMediaCommand: (cb) => onChannel<MediaCommand>('media:command', cb),

  fckGetState: () => ipcRenderer.invoke('fck:get-state'),
  fckUpdateSettings: (patch: Partial<FckCensorSettings>) => ipcRenderer.invoke('fck:update-settings', patch),
  fckRefreshDatabase: () => ipcRenderer.invoke('fck:refresh-db'),
  fckBuildReport: () => ipcRenderer.invoke('fck:build-report'),
  fckListOverrides: () => ipcRenderer.invoke('fck:list-overrides'),
  fckSaveOverride: (entry: ManualOverride) => ipcRenderer.invoke('fck:save-override', entry),
  fckDeleteOverride: (key: string) => ipcRenderer.invoke('fck:delete-override', key),
  pickAudioFile: () => ipcRenderer.invoke('dialog:pick-audio'),
  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  onFckStateChange: (cb) => onChannel<FckCensorState>('fck:state-changed', cb),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: SettingsPatch) => ipcRenderer.invoke('settings:update', patch),
  onSettingsChange: (cb) => onChannel<AppSettings>('settings:changed', cb),
  listThemes: () => ipcRenderer.invoke('themes:list'),
  openThemesFolder: () => ipcRenderer.invoke('themes:open-folder'),

  getDiscordStatus: () => ipcRenderer.invoke('discord:get-status'),
  reconnectDiscord: () => ipcRenderer.invoke('discord:reconnect'),
  onDiscordStatus: (cb) => onChannel<DiscordStatus>('discord:status-changed', cb),

  exportBackup: (json: string) => ipcRenderer.invoke('backup:export', json),
  importBackup: () => ipcRenderer.invoke('backup:import'),
};

contextBridge.exposeInMainWorld('vkDesktop', api);
