import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import type {
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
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
  WaveConfig,
} from '../../shared/types';

function makeEventSub<T>(eventName: string, cb: (payload: T) => void): () => void {
  let active = true;
  let unlisten: (() => void) | null = null;
  void listen<T>(eventName, (ev) => {
    if (active) cb(ev.payload);
  })
    .then((fn) => {
      if (active) unlisten = fn;
      else fn();
    })
    .catch(() => {});
  return () => {
    active = false;
    if (unlisten) {
      unlisten();
      unlisten = null;
    }
  };
}

export async function initPlatformBridge(): Promise<void> {
  if (typeof window === 'undefined') return;
  // Already injected by Electron preload
  if (window.vkDesktop) return;
  if (!('__TAURI_INTERNALS__' in window)) return;

  let proxyBaseUrl = '';
  let pendingUpdate: Update | null = null;
  try {
    const cfg = await invoke<{ baseUrl: string }>('get_proxy_config');
    proxyBaseUrl = cfg?.baseUrl || '';
  } catch {
    proxyBaseUrl = '';
  }

  const proxyImageUrl = (url: string): string => {
    if (!url || !proxyBaseUrl || !/^https?:\/\//i.test(url)) return url;
    if (url.startsWith(proxyBaseUrl)) return url;
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
      if (
        !host ||
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        /^169\.254\./.test(host)
      ) {
        return url;
      }
      return `${proxyBaseUrl}/proxy/cover.bin?url=${encodeURIComponent(url)}`;
    } catch {
      return url;
    }
  };

  const api: ShellApi = {
    minimize: () => {
      void invoke('window_minimize');
    },
    maximize: () => {
      void invoke('window_maximize');
    },
    close: () => {
      void invoke('window_close');
    },
    isMaximized: () => invoke<boolean>('window_is_maximized'),
    onMaximizedChange: (cb) => makeEventSub<boolean>('window:maximized-changed', cb),
    isAlwaysOnTop: () => invoke<boolean>('window_is_always_on_top'),
    setAlwaysOnTop: (flag: boolean) => invoke<boolean>('window_set_always_on_top', { flag }),
    setMiniMode: (enabled: boolean) => invoke<boolean>('window_set_mini_mode', { enabled }),
    startDragging: () => {
      void getCurrentWindow().startDragging().catch(() => {});
    },
    proxyImageUrl,
    onFileDrop: (cb) => {
      let active = true;
      let unlisten: (() => void) | null = null;
      void getCurrentWebview()
        .onDragDropEvent((event) => {
          if (!active) return;
          const p = event.payload;
          if (p.type === 'enter' || p.type === 'over') {
            cb({ type: 'enter' });
          } else if (p.type === 'leave') {
            cb({ type: 'leave' });
          } else if (p.type === 'drop') {
            cb({ type: 'drop', paths: p.paths });
          }
        })
        .then((fn) => {
          if (active) unlisten = fn;
          else fn();
        })
        .catch(() => {});
      return () => {
        active = false;
        if (unlisten) {
          unlisten();
          unlisten = null;
        }
      };
    },

    getAuth: () => invoke<AuthState>('auth_get'),
    qrStart: () => invoke('auth_qr_start'),
    qrPoll: (authHash: string) => invoke('auth_qr_poll', { authHash }),
    qrVerifyCode: (authHash: string, code: string) => invoke('auth_qr_verify', { authHash, code }),
    loginWithPassword: (req: LoginRequest) => invoke('auth_login_password', { req }),
    loginWithToken: (tokenOrUrl: string, profile: VkClientProfile) =>
      invoke('auth_login_token', { tokenOrUrl, profile }),
    openOAuthInBrowser: async (profile: VkClientProfile) => {
      await invoke('auth_open_oauth_browser', { profile });
    },
    logout: () => invoke<AuthState>('auth_logout'),
    onAuthChange: (cb) => makeEventSub<AuthState>('auth:changed', cb),

    getMyTracks: (offset = 0) => invoke('vk_my_tracks', { offset }),
    getPlaylists: () => invoke('vk_playlists'),
    getPlaylistTracks: (ownerId: number, playlistId: number, accessHash: string, offset = 0) =>
      invoke('vk_playlist_tracks', { ownerId, playlistId, accessHash, offset }),
    search: (query: string, offset = 0) => invoke('vk_search', { query, offset }),
    searchLyrics: (query: string, offset = 0) => invoke('vk_search_lyrics', { query, offset }),
    getRecommendationArtists: () => invoke('vk_recoms_artists'),
    getRecommendations: (offset = 0) => invoke('vk_recoms', { offset }),
    getPopular: (offset = 0) => invoke('vk_popular', { offset }),
    getArtistProfile: (name: string, artistId?: string) =>
      invoke('vk_artist_profile', { name, artistId }),
    followArtist: (artistId: string, follow: boolean) =>
      invoke('vk_follow_artist', { artistId, follow }),
    getMiniAppUrl: (appId: number, hash?: string) =>
      invoke('vk_mini_app_url', { appId, hash }),
    searchCollections: (query: string, offset = 0) =>
      invoke('vk_search_collections', { query, offset }),
    openExternalUrl: async (url: string) => {
      await invoke('open_external_url', { url });
    },
    openInAppWebview: async (url: string, title?: string) => {
      await invoke('open_in_app_webview', { url, title });
    },
    resolveAlbumGenres: (albums) =>
      invoke('vk_resolve_album_genres', { albums }),
    getSimilarTracks: (targetAudioKey: string) =>
      invoke('vk_similar_tracks', { targetAudioKey }),
    getWaveTracks: (config: WaveConfig, excludeKeys: string[] = []) =>
      invoke('vk_wave_tracks', { config, excludeKeys }),
    getCatalog: (sectionId?: string) => invoke('vk_catalog', { sectionId }),
    getStreamMixSettings: () => invoke('vk_stream_mix_settings'),
    getStreamMixAudios: (
      settings?: Record<string, string[]>,
      count = 18,
      options?: { mixId?: string; entityId?: string; excludeKeys?: string[] }
    ) =>
      invoke('vk_stream_mix_audios', {
        settings,
        count,
        mixId: options?.mixId,
        entityId: options?.entityId,
        excludeKeys: options?.excludeKeys,
      }),
    resolveAudio: (track: VkTrack, forceRefresh = false) =>
      invoke('vk_resolve_audio', { track, forceRefresh }),
    getLyrics: (track: VkTrack) => invoke('vk_lyrics', { track }),
    addTrack: (track: VkTrack) => invoke('vk_add_track', { track }),
    deleteTrack: (track: VkTrack) => invoke('vk_delete_track', { track }),
    addToVkPlaylist: (playlistId: number, ownerId: number, track: VkTrack) =>
      invoke('vk_add_to_playlist', { playlistId, ownerId, track }),
    createVkPlaylist: (title: string, track?: VkTrack) =>
      invoke('vk_create_playlist', { title, track }),
    followPlaylist: (ownerId: number, playlistId: number, accessKey: string) =>
      invoke('vk_follow_playlist', { ownerId, playlistId, accessKey }),
    deletePlaylist: (ownerId: number, playlistId: number) =>
      invoke('vk_delete_playlist', { ownerId, playlistId }),
    searchArtists: (query: string, count = 10) => invoke('vk_search_artists', { query, count }),
    searchMusicVideo: (artist: string, title: string, duration: number) =>
      invoke('vk_search_music_video', { artist, title, duration }),
    pickLocalVideo: () => invoke<string | null>('pick_local_video'),
    translateLyrics: (lines: string[], targetLang = 'ru') =>
      invoke<string[]>('vk_translate_lyrics', { lines, targetLang }),
    setBroadcast: (audioKey: string | null) => invoke('vk_set_broadcast', { audioKey }),

    downloadTrack: (track: VkTrack) => invoke('downloads_save', { track }),
    listDownloadedTracks: () => invoke('downloads_list'),
    deleteDownloadedTrack: (filePath: string) => invoke('downloads_delete', { filePath }),
    openDownloadsFolder: async () => {
      await invoke('downloads_open_folder');
    },
    importLocalAudioFiles: (filePaths: string[]) => invoke('downloads_import_files', { filePaths }),
    getPathForFile: (_file: File) => '',

    reportTrackState: (track: TrackState | null) => {
      void invoke('media_report_state', { track });
    },
    onMediaCommand: (cb) => makeEventSub<MediaCommand>('media:command', cb),

    fckGetState: () => invoke<FckCensorState>('fck_get_state'),
    fckUpdateSettings: (patch: Partial<FckCensorSettings>) =>
      invoke<FckCensorState>('fck_update_settings', { patch }),
    fckRefreshDatabase: () => invoke('fck_refresh_db'),
    fckBuildReport: () => invoke('fck_build_report'),
    fckListOverrides: () => invoke('fck_list_overrides'),
    fckSaveOverride: (entry: ManualOverride) => invoke('fck_save_override', { entry }),
    fckDeleteOverride: (key: string) => invoke('fck_delete_override', { key }),
    pickAudioFile: () => invoke<string | null>('dialog_pick_audio'),
    pickFolder: () => invoke<string | null>('dialog_pick_folder'),
    onFckStateChange: (cb) => makeEventSub<FckCensorState>('fck:state-changed', cb),

    getSettings: () => invoke<AppSettings>('settings_get'),
    updateSettings: (patch: SettingsPatch) => invoke<AppSettings>('settings_update', { patch }),
    onSettingsChange: (cb) => makeEventSub<AppSettings>('settings:changed', cb),
    listThemes: () => invoke('themes_list'),
    openThemesFolder: async () => {
      await invoke('themes_open_folder');
    },

    getDiscordStatus: () => invoke<DiscordStatus>('discord_get_status'),
    reconnectDiscord: () => invoke<DiscordStatus>('discord_reconnect'),
    onDiscordStatus: (cb) => makeEventSub<DiscordStatus>('discord:status-changed', cb),

    exportBackup: (json: string) => invoke('backup_export', { json }),
    importBackup: () => invoke('backup_import'),

    getAppVersion: () => getVersion().catch(() => '1.0.5'),
    checkAppUpdate: async (): Promise<AppUpdateInfo> => {
      const currentVersion = await getVersion().catch(() => '1.0.5');
      try {
        const update = await check();
        if (pendingUpdate && pendingUpdate !== update) {
          await pendingUpdate.close().catch(() => {});
          pendingUpdate = null;
        }
        if (update) {
          pendingUpdate = update;
          return {
            available: true,
            currentVersion,
            version: update.version,
            date: update.date,
            notes: update.body ?? '',
          };
        }
        pendingUpdate = null;
        return { available: false, currentVersion };
      } catch (err) {
        if (pendingUpdate) {
          await pendingUpdate.close().catch(() => {});
          pendingUpdate = null;
        }
        return {
          available: false,
          currentVersion,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    installAppUpdate: async (onProgress?: (p: AppUpdateProgress) => void) => {
      try {
        const target = pendingUpdate ?? (await check());
        if (!target) {
          return { ok: false, error: 'Обновление не найдено' };
        }
        pendingUpdate = target;
        let downloaded = 0;
        let total = 0;
        await target.downloadAndInstall((event) => {
          if (event.event === 'Started') {
            total = event.data.contentLength ?? 0;
            onProgress?.({ phase: 'downloading', downloaded: 0, total, percent: 0 });
          } else if (event.event === 'Progress') {
            downloaded += event.data.chunkLength;
            const percent = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 0;
            onProgress?.({ phase: 'downloading', downloaded, total, percent });
          } else if (event.event === 'Finished') {
            onProgress?.({ phase: 'installing', downloaded, total, percent: 100 });
          }
        });
        pendingUpdate = null;
        onProgress?.({ phase: 'restarting', downloaded, total, percent: 100 });
        await relaunch();
        return { ok: true };
      } catch (err) {
        if (pendingUpdate) {
          await pendingUpdate.close().catch(() => {});
          pendingUpdate = null;
        }
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };

  window.vkDesktop = api;
}
