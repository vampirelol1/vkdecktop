import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  screen,
  session,
  shell,
} from 'electron';
import { APP_TITLE } from '../shared/defaults';
import type {
  FckCensorSettings,
  LoginRequest,
  ManualOverride,
  MediaCommand,
  SettingsPatch,
  ThemeInfo,
  TrackState,
  VkClientProfile,
  VkTrack,
} from '../shared/types';
import { DiscordRpcManager } from './discord-rpc';
import {
  deleteDownloadedTrack,
  downloadTrackToDisk,
  getDefaultDownloadsDir,
  importLocalAudioFiles,
  listDownloadedTracks,
} from './downloader';
import { FckCensorMatcher, runMatcherSelfTest } from './fckcensor-matcher';
import { FckCensorRuntime } from './fckcensor-runtime';
import { MediaKeysManager } from './media-keys';
import { SettingsStore } from './settings-store';
import { TrayManager } from './tray-manager';
import { VkApiClient } from './vk-api';

const isSmokeTest = process.argv.includes('--smoke-test');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vkd-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

const APP_ROOT = path.resolve(__dirname, '..', '..');
const RESOURCES_ROOT = app.isPackaged ? process.resourcesPath : APP_ROOT;
const ASSETS_DIR = path.join(RESOURCES_ROOT, 'assets');
const RENDERER_DIR = path.join(APP_ROOT, 'dist', 'renderer');
const PRELOAD_DIR = path.join(APP_ROOT, 'dist', 'preload');
const THEMES_DIR = path.join(RESOURCES_ROOT, 'themes');

const BUILT_IN_THEMES: ThemeInfo[] = [
  {
    id: 'vkx-dark',
    name: 'VK X Dark',
    description: 'Фирменная тёмная тема VK X Desktop',
    builtIn: true,
    previewColors: ['#0c0c10', '#16161f', '#3f8ae0'],
  },
  {
    id: 'vkx-amoled',
    name: 'VK X AMOLED',
    description: 'Чистый чёрный фон с высоким контрастом',
    builtIn: true,
    previewColors: ['#000000', '#0f0f14', '#5894f0'],
  },
  {
    id: 'vkx-midnight',
    name: 'VK X Midnight',
    description: 'Глубокий тёмно-синий стиль ночного плеера',
    builtIn: true,
    previewColors: ['#080f1c', '#122038', '#4f9cff'],
  },
  {
    id: 'vkx-aurora',
    name: 'VK X Aurora',
    description: 'Живое северное сияние и неоновое стекло',
    builtIn: true,
    previewColors: ['#090814', '#181430', '#9f6bff'],
  },
  {
    id: 'vkx-light',
    name: 'VK X Light',
    description: 'Минималистичная светлая тема',
    builtIn: true,
    previewColors: ['#f3f5f8', '#ffffff', '#3f8ae0'],
  },
];

let mainWindow: BrowserWindow | null = null;
let isQuitting = false;
let isMiniMode = false;
let savedNormalState: { bounds: Electron.Rectangle; maximized: boolean; alwaysOnTop: boolean } | null = null;
let winSaveTimer: NodeJS.Timeout | null = null;

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

function getWindowStatePath(): string {
  return path.join(app.getPath('userData'), 'vkx-window-state.json');
}

function loadWindowState(): WindowState {
  const fallback: WindowState = { width: 1320, height: 840, maximized: false };
  try {
    const file = getWindowStatePath();
    if (!fs.existsSync(file)) return fallback;
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<WindowState>;
    const width = Math.max(940, Number(raw.width) || 1320);
    const height = Math.max(620, Number(raw.height) || 840);
    const state: WindowState = { width, height, maximized: Boolean(raw.maximized) };
    if (typeof raw.x === 'number' && typeof raw.y === 'number') {
      const targetRect = { x: raw.x, y: raw.y, width, height };
      const visible = screen.getAllDisplays().some((d) => {
        const b = d.workArea;
        return (
          targetRect.x < b.x + b.width - 80 &&
          targetRect.x + targetRect.width > b.x + 80 &&
          targetRect.y < b.y + b.height - 60 &&
          targetRect.y + targetRect.height > b.y + 40
        );
      });
      if (visible) {
        state.x = Math.round(raw.x);
        state.y = Math.round(raw.y);
      }
    }
    return state;
  } catch {
    return fallback;
  }
}

function scheduleSaveWindowState(): void {
  if (isSmokeTest || isMiniMode || !mainWindow || mainWindow.isDestroyed()) return;
  if (winSaveTimer) clearTimeout(winSaveTimer);
  winSaveTimer = setTimeout(() => {
    winSaveTimer = null;
    if (isSmokeTest || isMiniMode || !mainWindow || mainWindow.isDestroyed()) return;
    try {
      const maximized = mainWindow.isMaximized();
      const bounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
      fs.writeFileSync(
        getWindowStatePath(),
        JSON.stringify({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, maximized }),
        'utf-8'
      );
    } catch {
      // Ignore write error
    }
  }, 450);
}

let settingsStore: SettingsStore;
let fckMatcher: FckCensorMatcher;
let fckCensor: FckCensorRuntime;
let vkApi: VkApiClient;
let discordRpc: DiscordRpcManager;
let trayManager: TrayManager;
let mediaKeys: MediaKeysManager;

function sendToUi(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function sendMediaCommand(cmd: MediaCommand): void {
  sendToUi('media:command', cmd);
}

function listThemes(): ThemeInfo[] {
  const result = [...BUILT_IN_THEMES];
  try {
    fs.mkdirSync(THEMES_DIR, { recursive: true });
    for (const file of fs.readdirSync(THEMES_DIR)) {
      if (!file.toLowerCase().endsWith('.css')) continue;
      const css = fs.readFileSync(path.join(THEMES_DIR, file), 'utf-8');
      const label = file.replace(/\.css$/i, '').replace(/[-_]+/g, ' ');
      result.push({
        id: `file:${file}`,
        name: label.charAt(0).toUpperCase() + label.slice(1),
        description: `Пользовательская тема: ${file}`,
        builtIn: false,
        previewColors: ['#1b1826', '#282338', '#9b6bff'],
        css,
      });
    }
  } catch {
    // Ignore
  }
  return result;
}

function configureMediaHeaders(ses: Electron.Session): void {
  const mediaUrls = [
    '*://*.vkuseraudio.net/*',
    '*://*.vkuseraudio.com/*',
    '*://*.userapi.com/*',
    '*://*.vk-cdn.net/*',
    '*://*.vk.me/*',
    '*://avatars.yandex.net/*',
    '*://music-avatars.music.yandex.net/*',
    '*://raw.githubusercontent.com/*',
  ];

  ses.webRequest.onBeforeSendHeaders({ urls: mediaUrls }, (details, callback) => {
    const headers = { ...details.requestHeaders };
    if (details.url.includes('vkuseraudio') || details.url.includes('userapi.com')) {
      if (!headers.Referer && !headers.referer) headers.Referer = 'https://vk.com/';
      if (!headers.Origin && !headers.origin) headers.Origin = 'https://vk.com';
    }
    callback({ requestHeaders: headers });
  });

  ses.webRequest.onHeadersReceived({ urls: ['https://*/*', 'http://*/*'] }, (details, callback) => {
    if (
      details.resourceType === 'media' ||
      details.resourceType === 'xhr' ||
      details.resourceType === 'image' ||
      details.url.includes('vkuseraudio')
    ) {
      const responseHeaders = { ...(details.responseHeaders ?? {}) };
      const hasCors = Object.keys(responseHeaders).some((k) => k.toLowerCase() === 'access-control-allow-origin');
      if (!hasCors) {
        responseHeaders['Access-Control-Allow-Origin'] = ['*'];
      }
      callback({ responseHeaders });
      return;
    }
    callback({});
  });
}

function registerIpc(): void {
  // Window controls
  ipcMain.on('window:minimize', () => mainWindow?.minimize());
  ipcMain.on('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window:close', () => {
    if (!mainWindow) return;
    if (settingsStore.get().minimizeToTray && !isQuitting) {
      mainWindow.hide();
    } else {
      isQuitting = true;
      app.quit();
    }
  });
  ipcMain.handle('window:is-maximized', () => Boolean(mainWindow?.isMaximized()));
  ipcMain.handle('window:is-always-on-top', () => Boolean(mainWindow?.isAlwaysOnTop()));
  ipcMain.handle('window:set-always-on-top', (_event, flag: boolean) => {
    if (!mainWindow) return false;
    mainWindow.setAlwaysOnTop(Boolean(flag));
    return mainWindow.isAlwaysOnTop();
  });
  ipcMain.handle('window:set-mini-mode', (_event, enabled: boolean) => {
    if (!mainWindow) return false;
    const next = Boolean(enabled);
    if (next === isMiniMode) return isMiniMode;
    isMiniMode = next;
    if (next) {
      savedNormalState = {
        bounds: mainWindow.getBounds(),
        maximized: mainWindow.isMaximized(),
        alwaysOnTop: mainWindow.isAlwaysOnTop(),
      };
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      mainWindow.setMinimumSize(360, 148);
      mainWindow.setSize(410, 168);
      mainWindow.setResizable(false);
      mainWindow.setAlwaysOnTop(true, 'floating');
    } else {
      mainWindow.setResizable(true);
      mainWindow.setMinimumSize(940, 620);
      if (savedNormalState) {
        mainWindow.setAlwaysOnTop(savedNormalState.alwaysOnTop);
        mainWindow.setBounds(savedNormalState.bounds);
        if (savedNormalState.maximized) mainWindow.maximize();
        savedNormalState = null;
      } else {
        mainWindow.setAlwaysOnTop(false);
        mainWindow.setSize(1320, 840);
        mainWindow.center();
      }
    }
    return isMiniMode;
  });

  // Pure Native Auth (QR + Code + Password/2FA + Token)
  ipcMain.handle('auth:get', () => vkApi.getAuthState());
  ipcMain.handle('auth:qr-start', () => vkApi.qrStart());
  ipcMain.handle('auth:qr-poll', (_event, authHash: string) => vkApi.qrPoll(authHash));
  ipcMain.handle('auth:qr-verify', (_event, authHash: string, code: string) => vkApi.qrVerifyCode(authHash, code));
  ipcMain.handle('auth:login-password', (_event, req: LoginRequest) => vkApi.loginWithPassword(req));
  ipcMain.handle('auth:login-token', (_event, tokenOrUrl: string, profile: VkClientProfile) =>
    vkApi.loginWithToken(tokenOrUrl, profile)
  );
  ipcMain.handle('auth:open-oauth-browser', (_event, profile: VkClientProfile) =>
    vkApi.openOAuthInBrowser(profile)
  );
  ipcMain.handle('auth:logout', () => vkApi.logout());

  // Direct VK Audio API + FckCensor Matcher
  ipcMain.handle('vk:my-tracks', (_event, offset = 0) => vkApi.getMyTracks(offset));
  ipcMain.handle('vk:playlists', () => vkApi.getPlaylists());
  ipcMain.handle('vk:playlist-tracks', (_event, ownerId: number, playlistId: number, accessHash: string, offset = 0) =>
    vkApi.getPlaylistTracks(ownerId, playlistId, accessHash, offset)
  );
  ipcMain.handle('vk:search', (_event, query: string, offset = 0) => vkApi.search(query, offset));
  ipcMain.handle('vk:recoms', (_event, offset = 0) => vkApi.getRecommendations(offset));
  ipcMain.handle('vk:popular', (_event, offset = 0) => vkApi.getPopular(offset));
  ipcMain.handle('vk:artist-profile', (_event, name: string, artistId?: string) =>
    vkApi.getArtistProfile(name, artistId)
  );
  ipcMain.handle('vk:similar-tracks', (_event, targetAudioKey: string) =>
    vkApi.getSimilarTracks(targetAudioKey)
  );
  ipcMain.handle('vk:resolve-audio', (_event, track: VkTrack, forceRefresh = false) =>
    vkApi.resolveAudio(track, Boolean(forceRefresh))
  );
  ipcMain.handle('vk:lyrics', async (_event, track: VkTrack) => {
    const fckRes = await fckCensor.fetchLyrics(track.title, track.artist, track.duration, track.lyricsUrl);
    if (fckRes.lines && fckRes.lines.length > 0) return fckRes;
    return vkApi.getVkLyrics(track.lyricsId);
  });
  ipcMain.handle('vk:add-track', (_event, track: VkTrack) => vkApi.addTrack(track));
  ipcMain.handle('vk:delete-track', (_event, track: VkTrack) => vkApi.deleteTrack(track));

  // Offline Downloads
  ipcMain.handle('downloads:save', async (_event, track: VkTrack) => {
    const resolved = await vkApi.resolveAudio(track);
    if (!resolved.ok || !resolved.url) {
      return { ok: false, error: resolved.error || 'Не удалось получить ссылку на аудио' };
    }
    return downloadTrackToDisk(
      {
        ...track,
        title: resolved.title || track.title,
        artist: resolved.artist || track.artist,
        coverUrl: resolved.coverUrl || track.coverUrl,
        isReplaced: Boolean(resolved.isReplaced || track.isReplaced),
      },
      resolved.url,
      settingsStore.get().downloadsDir
    );
  });
  ipcMain.handle('downloads:list', () =>
    listDownloadedTracks((p) => fckCensor.resolveMediaUrl(p), settingsStore.get().downloadsDir)
  );
  ipcMain.handle('downloads:delete', (_event, filePath: string) => deleteDownloadedTrack(filePath));
  ipcMain.handle('downloads:open-folder', async () => {
    await shell.openPath(getDefaultDownloadsDir(settingsStore.get().downloadsDir));
  });
  ipcMain.handle('downloads:import-files', (_event, filePaths: string[]) =>
    importLocalAudioFiles(Array.isArray(filePaths) ? filePaths : [], settingsStore.get().downloadsDir)
  );

  // Playback state sync -> Tray / Thumbar / Discord RPC
  ipcMain.on('media:report-state', (_event, track: TrackState | null) => {
    if (mainWindow) trayManager.updateTrack(mainWindow, track);
    void discordRpc.updateTrack(track);
  });

  // FckCensor UI controls + manual overrides
  ipcMain.handle('fck:get-state', () => fckCensor.getSyncState());
  ipcMain.handle('fck:update-settings', (_event, patch: Partial<FckCensorSettings>) => fckCensor.updateSettings(patch));
  ipcMain.handle('fck:refresh-db', async () => {
    const res = await fckCensor.refreshDatabase();
    fckMatcher.rebuildIndex(fckCensor.getStorageSnapshot());
    return res;
  });
  ipcMain.handle('fck:list-overrides', () => fckCensor.listManualOverrides());
  ipcMain.handle('fck:save-override', async (_event, entry: ManualOverride) => {
    const list = await fckCensor.saveManualOverride(entry);
    fckMatcher.rebuildIndex(fckCensor.getStorageSnapshot());
    return list;
  });
  ipcMain.handle('fck:delete-override', async (_event, key: string) => {
    const list = await fckCensor.deleteManualOverride(key);
    fckMatcher.rebuildIndex(fckCensor.getStorageSnapshot());
    return list;
  });
  ipcMain.handle('dialog:pick-audio', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Выберите аудиофайл для подмены',
      properties: ['openFile'],
      filters: [{ name: 'Аудио', extensions: ['mp3', 'm4a', 'flac', 'ogg', 'wav', 'opus', 'aac'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
  ipcMain.handle('dialog:pick-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Выберите папку для скачанных треков',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
  ipcMain.handle('fck:build-report', async () => {
    const res = await fckCensor.buildReport();
    if (!res.ok || !res.text) return res;
    try {
      const target = await dialog.showSaveDialog(mainWindow!, {
        title: 'Сохранить отчёт FckCensor VK',
        defaultPath: path.join(app.getPath('desktop'), `fckcensor-vk-report-${Date.now()}.txt`),
        filters: [{ name: 'Text Files', extensions: ['txt'] }],
      });
      if (!target.canceled && target.filePath) {
        fs.writeFileSync(target.filePath, res.text, 'utf-8');
        return { ok: true, text: res.text, filePath: target.filePath };
      }
    } catch {
      // Return text only
    }
    return { ok: true, text: res.text };
  });

  // Settings & Themes
  ipcMain.handle('settings:get', () => settingsStore.get());
  ipcMain.handle('settings:update', async (_event, patch: SettingsPatch) => {
    const prev = settingsStore.get();
    const next = settingsStore.update(patch);
    sendToUi('settings:changed', next);

    if (patch.apiDomain && patch.apiDomain !== prev.apiDomain) {
      vkApi.setApiDomain(next.apiDomain);
    }

    mediaKeys.setEnabled(next.globalMediaKeys);
    await discordRpc.applySettings(next.discordRpc);
    return next;
  });
  ipcMain.handle('themes:list', () => listThemes());
  ipcMain.handle('themes:open-folder', async () => {
    fs.mkdirSync(THEMES_DIR, { recursive: true });
    await shell.openPath(THEMES_DIR);
  });

  // Discord RPC
  ipcMain.handle('discord:get-status', () => discordRpc.getStatus());
  ipcMain.handle('discord:reconnect', () => discordRpc.reconnect());

  // Backup Export / Import
  ipcMain.handle('backup:export', async (_event, json: string) => {
    try {
      const res = await dialog.showSaveDialog(mainWindow!, {
        title: 'Сохранить резервную копию VK X Desktop',
        defaultPath: path.join(app.getPath('desktop'), `vkx-desktop-backup-${new Date().toISOString().slice(0, 10)}.json`),
        filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePath) return { ok: false };
      fs.writeFileSync(res.filePath, json, 'utf-8');
      return { ok: true, filePath: res.filePath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Ошибка сохранения копии' };
    }
  });
  ipcMain.handle('backup:import', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: 'Выберите резервную копию VK X Desktop (.json)',
        properties: ['openFile'],
        filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      });
      if (res.canceled || res.filePaths.length === 0) return { ok: false };
      const json = fs.readFileSync(res.filePaths[0], 'utf-8');
      return { ok: true, json };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Ошибка чтения копии' };
    }
  });
}

async function createApp(): Promise<void> {
  const settings = settingsStore.get();
  const winState = loadWindowState();

  fckCensor.registerMediaProtocol(session.defaultSession);
  configureMediaHeaders(session.defaultSession);

  mainWindow = new BrowserWindow({
    title: APP_TITLE,
    ...(typeof winState.x === 'number' && typeof winState.y === 'number'
      ? { x: winState.x, y: winState.y }
      : {}),
    width: winState.width,
    height: winState.height,
    minWidth: 940,
    minHeight: 620,
    frame: false,
    show: !isSmokeTest,
    backgroundColor: '#0c0c10',
    icon: path.join(ASSETS_DIR, 'icon.png'),
    webPreferences: {
      preload: path.join(PRELOAD_DIR, 'shell-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (winState.maximized && !isSmokeTest) {
    mainWindow.maximize();
  }

  mainWindow.on('resize', scheduleSaveWindowState);
  mainWindow.on('move', scheduleSaveWindowState);

  mainWindow.on('maximize', () => {
    sendToUi('window:maximized-changed', true);
    scheduleSaveWindowState();
  });
  mainWindow.on('unmaximize', () => {
    sendToUi('window:maximized-changed', false);
    scheduleSaveWindowState();
  });
  mainWindow.on('close', (event) => {
    if (!isQuitting && settingsStore.get().minimizeToTray && !isSmokeTest) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  await mainWindow.loadFile(path.join(RENDERER_DIR, 'app.html'));

  trayManager.init(mainWindow);
  mediaKeys.setEnabled(settings.globalMediaKeys);
  fckCensor.start();
  fckMatcher.rebuildIndex(fckCensor.getStorageSnapshot());
  discordRpc.onStatusChange((status) => sendToUi('discord:status-changed', status));

  if (!isSmokeTest) {
    void discordRpc.applySettings(settings.discordRpc);
  } else {
    const matcherOk = runMatcherSelfTest();
    const fckState = fckCensor.getSyncState();
    const themes = listThemes();
    const windowCount = BrowserWindow.getAllWindows().length;
    const icoExists = fs.existsSync(path.join(ASSETS_DIR, 'icon.ico'));
    console.log(
      JSON.stringify({
        smoke: true,
        packaged: app.isPackaged,
        zeroWebsiteMode: true,
        windowCount,
        matcherOk,
        icoExists,
        fckInstalled: fckState.installed,
        fckVersion: fckState.version,
        themesCount: themes.length,
        activeTheme: settings.activeTheme,
      })
    );

    if (!matcherOk || !fckState.installed || windowCount !== 1) {
      console.error('SMOKE_TEST_FAIL');
      app.exit(1);
      return;
    }

    setTimeout(() => {
      console.log('SMOKE_TEST_OK');
      isQuitting = true;
      fckCensor.dispose();
      trayManager.destroy();
      mediaKeys.dispose();
      void discordRpc.dispose().finally(() => app.exit(0));
    }, 800);
  }
}

const gotLock = isSmokeTest ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    settingsStore = new SettingsStore();
    fckMatcher = new FckCensorMatcher();
    fckCensor = new FckCensorRuntime({
      rootDir: RESOURCES_ROOT,
      userDataDir: app.getPath('userData'),
      isSmokeTest,
      onStateChange: (state) => sendToUi('fck:state-changed', state),
      onStorageUpdated: (storage) => fckMatcher.rebuildIndex(storage),
    });
    vkApi = new VkApiClient({
      apiDomain: settingsStore.get().apiDomain,
      matcher: fckMatcher,
      getFckSettings: () => fckCensor.getSyncState().settings,
      resolveMediaUrl: (u) => fckCensor.resolveMediaUrl(u),
      onAuthChange: (auth) => sendToUi('auth:changed', auth),
    });
    discordRpc = new DiscordRpcManager(settingsStore.get().discordRpc);
    mediaKeys = new MediaKeysManager((cmd) => sendMediaCommand(cmd));
    trayManager = new TrayManager(ASSETS_DIR, {
      onShowWindow: () => {
        if (!mainWindow) return;
        mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      },
      onMediaControl: (cmd) => sendMediaCommand(cmd),
      onQuit: () => {
        isQuitting = true;
        app.quit();
      },
    });

    registerIpc();
    void createApp();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    fckCensor?.dispose();
    mediaKeys?.dispose();
    trayManager?.destroy();
    void discordRpc?.dispose();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit();
    }
  });
}
