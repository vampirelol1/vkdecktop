import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import vm from 'node:vm';
import type { Session } from 'electron';
import type {
  FckCensorSettings,
  FckCensorState,
  ManualOverride,
  SyncedLyricLine,
  VkLyricsResult,
} from '../shared/types';

type StorageRecord = Record<string, unknown>;
type StorageChanges = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type RuntimeMsgListener = (
  message: unknown,
  sender: Record<string, unknown>,
  sendResponse: (response?: unknown) => void
) => boolean | void;

const DEFAULT_FCK_SETTINGS: FckCensorSettings = {
  enabled: true,
  markReplaced: true,
  nameMatch: true,
  insertTracks: true,
  lite: false,
  yandexToken: '',
  listUrl: 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json',
  refreshHours: 6,
};

const MAX_TIMEOUT_MS = 2_147_483_647;
const MANUAL_OVERRIDES_KEY = 'vkx_manual_overrides';

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
  '.ts': 'video/mp2t',
  '.m3u8': 'application/vnd.apple.mpegurl',
};

function encodeMediaToken(filePath: string): string {
  return Buffer.from(path.resolve(filePath), 'utf-8').toString('base64url');
}

function decodeMediaToken(token: string): string | null {
  try {
    return Buffer.from(token, 'base64url').toString('utf-8');
  } catch {
    return null;
  }
}

function normalizeFckSettings(raw: unknown): FckCensorSettings {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const hours = Number(r.refreshHours);
  return {
    enabled: r.enabled !== false,
    markReplaced: r.markReplaced !== false,
    nameMatch: r.nameMatch !== false,
    insertTracks: r.insertTracks !== false,
    lite: r.lite === true,
    yandexToken: typeof r.yandexToken === 'string' ? r.yandexToken : '',
    listUrl: typeof r.listUrl === 'string' ? r.listUrl : DEFAULT_FCK_SETTINGS.listUrl,
    refreshHours: Number.isFinite(hours) ? Math.min(168, Math.max(1, Math.round(hours))) : DEFAULT_FCK_SETTINGS.refreshHours,
  };
}

function cloneJson<T>(value: T): T {
  if (value === undefined) return value;
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

interface AlarmRecord {
  name: string;
  scheduledTime: number;
  periodInMinutes?: number;
  timer: NodeJS.Timeout;
}

interface FckRuntimeOptions {
  rootDir: string;
  userDataDir: string;
  isSmokeTest: boolean;
  onStateChange: (state: FckCensorState) => void;
  onStorageUpdated?: (storage: StorageRecord) => void;
}

export class FckCensorRuntime {
  private readonly extDir: string;
  private readonly storagePath: string;
  private readonly options: FckRuntimeOptions;

  private installed = false;
  private manifest: Record<string, unknown> = {};
  private injectCode = '';
  private contentCode = '';
  private bgCode = '';

  private storage: StorageRecord = {};
  private saveTimer: NodeJS.Timeout | null = null;
  private actionReady = false;
  private badgeText = '';

  private bgMessageListeners: RuntimeMsgListener[] = [];
  private storageListeners: Array<(changes: StorageChanges, area: string) => void> = [];
  private installedListeners: Array<(details: { reason: string }) => void> = [];
  private startupListeners: Array<() => void> = [];
  private alarmListeners: Array<(alarm: { name: string; scheduledTime: number; periodInMinutes?: number }) => void> = [];
  private alarms = new Map<string, AlarmRecord>();
  private bgTimers = new Set<NodeJS.Timeout>();
  private bgIntervals = new Set<NodeJS.Timeout>();

  private tabReplyWaiters = new Map<string, (response: unknown) => void>();
  private reqCounter = 1;
  private disposed = false;

  constructor(options: FckRuntimeOptions) {
    this.options = options;
    this.extDir = path.join(options.rootDir, 'extensions', 'fckcensor-vk');
    this.storagePath = path.join(options.userDataDir, 'fckcensor-storage.json');

    this.loadExtensionFiles();
    this.loadStorage();
  }

  registerMediaProtocol(ses: Session): void {
    ses.protocol.handle('vkd-media', (request) => {
      try {
        const parsed = new URL(request.url);
        const token = parsed.pathname.replace(/^\/+/, '');
        const filePath = decodeMediaToken(token);
        if (!filePath || !fs.existsSync(filePath)) {
          return new Response('Audio file not found', { status: 404 });
        }

        const stat = fs.statSync(filePath);
        const total = stat.size;
        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
        const rangeHeader = request.headers.get('range');

        if (rangeHeader) {
          const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
          if (match) {
            const start = match[1] ? parseInt(match[1], 10) : 0;
            const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
            if (start >= total || start > end) {
              return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
            }
            const length = end - start + 1;
            const nodeStream = fs.createReadStream(filePath, { start, end });
            const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
            return new Response(webStream, {
              status: 206,
              headers: {
                'Content-Type': contentType,
                'Content-Range': `bytes ${start}-${end}/${total}`,
                'Accept-Ranges': 'bytes',
                'Content-Length': String(length),
                'Access-Control-Allow-Origin': '*',
              },
            });
          }
        }

        const nodeStream = fs.createReadStream(filePath);
        const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
        return new Response(webStream, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(total),
            'Access-Control-Allow-Origin': '*',
          },
        });
      } catch (err) {
        console.error('[FckCensor] vkd-media error:', err);
        return new Response('Internal error', { status: 500 });
      }
    });
  }

  resolveMediaUrl(localOrRemote: string): string {
    if (/^https?:\/\//i.test(localOrRemote) || localOrRemote.startsWith('vkd-media://')) {
      return localOrRemote;
    }
    return `vkd-media://local/${encodeMediaToken(localOrRemote)}`;
  }

  private loadExtensionFiles(): void {
    const manifestPath = path.join(this.extDir, 'manifest.json');
    const bgPath = path.join(this.extDir, 'background.js');
    const contentPath = path.join(this.extDir, 'content.js');
    const injectPath = path.join(this.extDir, 'inject.js');

    if (
      !fs.existsSync(manifestPath) ||
      !fs.existsSync(bgPath) ||
      !fs.existsSync(contentPath) ||
      !fs.existsSync(injectPath)
    ) {
      this.installed = false;
      return;
    }

    try {
      this.manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as Record<string, unknown>;
      this.bgCode = fs.readFileSync(bgPath, 'utf-8');
      this.contentCode = fs.readFileSync(contentPath, 'utf-8');
      this.injectCode = fs.readFileSync(injectPath, 'utf-8');
      this.installed = true;
    } catch (err) {
      console.error('[FckCensor] Failed to load extension files:', err);
      this.installed = false;
    }
  }

  private loadStorage(): void {
    try {
      if (fs.existsSync(this.storagePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storagePath, 'utf-8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          this.storage = parsed as StorageRecord;
        }
      }
    } catch {
      this.storage = {};
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushStorage();
    }, 200);
  }

  private flushStorage(): void {
    try {
      fs.mkdirSync(path.dirname(this.storagePath), { recursive: true });
      fs.writeFileSync(this.storagePath, JSON.stringify(this.storage), 'utf-8');
    } catch (err) {
      console.error('[FckCensor] Failed to write storage:', err);
    }
  }

  private emitStorageChanged(changes: StorageChanges): void {
    if (Object.keys(changes).length === 0) return;

    for (const listener of this.storageListeners) {
      try {
        listener(cloneJson(changes), 'local');
      } catch {
        // Ignore
      }
    }

    this.options.onStorageUpdated?.(this.storage);
    this.options.onStateChange(this.getSyncState());
  }

  getStorageSnapshot(): StorageRecord {
    return this.storage;
  }

  getSyncState(): FckCensorState {
    const version = typeof this.manifest.version === 'string' ? this.manifest.version : '0.0.0';
    const overrides = this.listManualOverrides();
    return {
      installed: this.installed,
      version,
      ready: this.actionReady,
      settings: normalizeFckSettings(this.storage.settings),
      remoteMeta:
        this.storage.remote_meta && typeof this.storage.remote_meta === 'object'
          ? (cloneJson(this.storage.remote_meta) as Record<string, unknown>)
          : null,
      yandexMeta:
        this.storage.yandex_meta && typeof this.storage.yandex_meta === 'object'
          ? (cloneJson(this.storage.yandex_meta) as Record<string, unknown>)
          : null,
      overridesCount: overrides.length,
    };
  }

  listManualOverrides(): ManualOverride[] {
    const raw = this.storage[MANUAL_OVERRIDES_KEY];
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is ManualOverride => Boolean(item && typeof item === 'object' && typeof (item as ManualOverride).key === 'string'));
  }

  getManualOverride(key: string): ManualOverride | undefined {
    return this.listManualOverrides().find((o) => o.key === key);
  }

  async saveManualOverride(entry: ManualOverride): Promise<ManualOverride[]> {
    const list = this.listManualOverrides().filter((o) => o.key !== entry.key);
    list.unshift(entry);
    await this.storageSet({ [MANUAL_OVERRIDES_KEY]: list });
    return list;
  }

  async deleteManualOverride(key: string): Promise<ManualOverride[]> {
    const list = this.listManualOverrides().filter((o) => o.key !== key);
    await this.storageSet({ [MANUAL_OVERRIDES_KEY]: list });
    return list;
  }

  async storageGet(keys?: string | string[] | Record<string, unknown> | null): Promise<StorageRecord> {
    if (keys === undefined || keys === null) return cloneJson(this.storage);
    if (typeof keys === 'string') {
      return Object.prototype.hasOwnProperty.call(this.storage, keys)
        ? { [keys]: cloneJson(this.storage[keys]) }
        : {};
    }
    if (Array.isArray(keys)) {
      const out: StorageRecord = {};
      for (const k of keys) {
        if (Object.prototype.hasOwnProperty.call(this.storage, k)) {
          out[k] = cloneJson(this.storage[k]);
        }
      }
      return out;
    }
    if (typeof keys === 'object') {
      const out: StorageRecord = {};
      for (const [k, defVal] of Object.entries(keys)) {
        out[k] = Object.prototype.hasOwnProperty.call(this.storage, k)
          ? cloneJson(this.storage[k])
          : cloneJson(defVal);
      }
      return out;
    }
    return {};
  }

  async storageSet(items: StorageRecord): Promise<void> {
    if (!items || typeof items !== 'object') return;
    const changes: StorageChanges = {};
    for (const [k, v] of Object.entries(items)) {
      const oldValue = Object.prototype.hasOwnProperty.call(this.storage, k) ? cloneJson(this.storage[k]) : undefined;
      this.storage[k] = cloneJson(v);
      changes[k] = { oldValue, newValue: cloneJson(v) };
    }
    this.scheduleSave();
    this.emitStorageChanged(changes);
  }

  async storageRemove(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    const changes: StorageChanges = {};
    for (const k of list) {
      if (Object.prototype.hasOwnProperty.call(this.storage, k)) {
        changes[k] = { oldValue: cloneJson(this.storage[k]), newValue: undefined };
        delete this.storage[k];
      }
    }
    if (Object.keys(changes).length > 0) {
      this.scheduleSave();
      this.emitStorageChanged(changes);
    }
  }

  async storageClear(): Promise<void> {
    const changes: StorageChanges = {};
    for (const [k, v] of Object.entries(this.storage)) {
      changes[k] = { oldValue: cloneJson(v), newValue: undefined };
    }
    this.storage = {};
    this.scheduleSave();
    this.emitStorageChanged(changes);
  }

  private scheduleAlarm(name: string, info?: { delayInMinutes?: number; periodInMinutes?: number; when?: number }): void {
    const existing = this.alarms.get(name);
    if (existing) {
      clearTimeout(existing.timer);
      this.alarms.delete(name);
    }
    if (this.disposed) return;

    const now = Date.now();
    let delayMs = 60_000;
    if (typeof info?.when === 'number') delayMs = Math.max(1000, info.when - now);
    else if (typeof info?.delayInMinutes === 'number') delayMs = Math.max(1000, info.delayInMinutes * 60_000);
    else if (typeof info?.periodInMinutes === 'number') delayMs = Math.max(1000, info.periodInMinutes * 60_000);

    const clamped = Math.min(delayMs, MAX_TIMEOUT_MS);
    const periodInMinutes = info?.periodInMinutes;

    const timer = setTimeout(() => {
      if (this.disposed) return;
      const alarmPayload = { name, scheduledTime: Date.now(), periodInMinutes };
      if (periodInMinutes && periodInMinutes > 0) this.scheduleAlarm(name, { periodInMinutes });
      else this.alarms.delete(name);
      for (const listener of this.alarmListeners) {
        try {
          listener(alarmPayload);
        } catch {
          // Ignore
        }
      }
    }, clamped);

    this.alarms.set(name, { name, scheduledTime: now + clamped, periodInMinutes, timer });
  }

  start(): void {
    if (!this.installed) return;

    const isFirstInstall = !Object.prototype.hasOwnProperty.call(this.storage, 'settings');
    const runtime = this;

    const wrappedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers ?? {});
      if (urlStr.includes('api.music.yandex.net/tracks?fck=web')) {
        headers.set('origin', 'https://music.yandex.ru');
        headers.set('referer', 'https://music.yandex.ru/');
      } else if (urlStr.includes('api.music.yandex.net/tracks?fck=plain')) {
        headers.delete('origin');
      }
      return fetch(input, { ...init, headers });
    };

    const safeSetTimeout = (fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const timer = setTimeout(() => {
        runtime.bgTimers.delete(timer);
        if (!runtime.disposed) fn(...args);
      }, Math.min(Math.max(0, Number(ms) || 0), MAX_TIMEOUT_MS));
      runtime.bgTimers.add(timer);
      return timer;
    };

    const safeClearTimeout = (timer: NodeJS.Timeout) => {
      runtime.bgTimers.delete(timer);
      clearTimeout(timer);
    };

    const safeSetInterval = (fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const timer = setInterval(() => {
        if (!runtime.disposed) fn(...args);
      }, Math.max(10, Number(ms) || 10));
      runtime.bgIntervals.add(timer);
      return timer;
    };

    const safeClearInterval = (timer: NodeJS.Timeout) => {
      runtime.bgIntervals.delete(timer);
      clearInterval(timer);
    };

    const chromeShim = {
      runtime: {
        getManifest: () => cloneJson(runtime.manifest),
        getURL: (p: string) => p,
        onInstalled: { addListener: (cb: (d: { reason: string }) => void) => runtime.installedListeners.push(cb) },
        onStartup: { addListener: (cb: () => void) => runtime.startupListeners.push(cb) },
        onMessage: { addListener: (cb: RuntimeMsgListener) => runtime.bgMessageListeners.push(cb) },
        reload: () => {},
      },
      storage: {
        local: {
          get: (keys?: string | string[] | Record<string, unknown> | null) => runtime.storageGet(keys),
          set: (items: StorageRecord) => runtime.storageSet(items),
          remove: (keys: string | string[]) => runtime.storageRemove(keys),
          clear: () => runtime.storageClear(),
        },
        onChanged: {
          addListener: (cb: (changes: StorageChanges, area: string) => void) => runtime.storageListeners.push(cb),
        },
      },
      alarms: {
        create: async (name: string, info?: { delayInMinutes?: number; periodInMinutes?: number; when?: number }) => {
          if (!runtime.options.isSmokeTest) runtime.scheduleAlarm(name, info);
        },
        get: async (name: string) => {
          const rec = runtime.alarms.get(name);
          return rec ? { name: rec.name, scheduledTime: rec.scheduledTime, periodInMinutes: rec.periodInMinutes } : undefined;
        },
        onAlarm: {
          addListener: (cb: (alarm: { name: string; scheduledTime: number; periodInMinutes?: number }) => void) =>
            runtime.alarmListeners.push(cb),
        },
      },
      permissions: { contains: async () => true, request: async () => true },
      declarativeNetRequest: { updateSessionRules: async () => {} },
      action: {
        setBadgeText: async ({ text }: { text?: string }) => {
          runtime.badgeText = text || '';
        },
        setBadgeBackgroundColor: async () => {},
        setIcon: async ({ path: iconPath }: { path?: Record<string, string> | string }) => {
          const str = typeof iconPath === 'string' ? iconPath : JSON.stringify(iconPath ?? '');
          runtime.actionReady = str.includes('ready');
          runtime.options.onStateChange(runtime.getSyncState());
        },
      },
      commands: { onCommand: { addListener: () => {} } },
      tabs: {
        query: async () => [],
        sendMessage: async () => ({ ok: false, error: 'direct-api-mode' }),
        reload: async () => {},
      },
    };

    const sandbox: Record<string, unknown> = {
      chrome: chromeShim,
      fetch: wrappedFetch,
      console,
      setTimeout: safeSetTimeout,
      clearTimeout: safeClearTimeout,
      setInterval: safeSetInterval,
      clearInterval: safeClearInterval,
      URL,
      URLSearchParams,
      AbortController,
      TextEncoder,
      TextDecoder,
      btoa,
      atob,
      Blob,
      Response,
      Headers,
      Request,
      crypto,
      structuredClone,
      Uint8Array,
      ArrayBuffer,
      Map,
      Set,
      Promise,
      Intl,
      Math,
      Date,
      JSON,
      RegExp,
      Error,
      TypeError,
    };
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    try {
      vm.runInNewContext(this.bgCode, sandbox, { filename: 'fckcensor-background.js' });
      console.log(`[FckCensor] Background runtime started (v${this.manifest.version})`);
    } catch (err) {
      console.error('[FckCensor] Failed to start background.js:', err);
      return;
    }

    if (this.options.isSmokeTest) return;

    if (isFirstInstall) {
      for (const listener of this.installedListeners) {
        try {
          listener({ reason: 'install' });
        } catch {
          // Ignore
        }
      }
    } else {
      for (const listener of this.startupListeners) {
        try {
          listener();
        } catch {
          // Ignore
        }
      }
    }
  }

  getScripts(): { installed: boolean; manifest: Record<string, unknown>; injectCode: string; contentCode: string } {
    return {
      installed: this.installed,
      manifest: cloneJson(this.manifest),
      injectCode: this.injectCode,
      contentCode: this.contentCode,
    };
  }

  handleBgMessage(message: unknown): Promise<unknown> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (reply?: unknown) => {
        if (settled) return;
        settled = true;
        resolve(reply);
      };

      const timer = setTimeout(() => done(undefined), 180_000);
      let anyAsync = false;

      for (const listener of this.bgMessageListeners) {
        try {
          if (listener(message, {}, (reply) => { clearTimeout(timer); done(reply); }) === true) {
            anyAsync = true;
          }
        } catch {
          // Ignore
        }
      }

      if (!anyAsync && !settled) {
        clearTimeout(timer);
        done(undefined);
      }
    });
  }

  handleTabReply(reqId: string, response: unknown): void {
    const waiter = this.tabReplyWaiters.get(reqId);
    if (!waiter) return;
    this.tabReplyWaiters.delete(reqId);
    waiter(response);
  }

  sendToVkTab(_msg: unknown, _timeoutMs = 2500): Promise<unknown> {
    return Promise.resolve({ ok: false, error: 'direct-api-mode' });
  }

  private normalizeSyncedTimestamps(
    raw: unknown,
    fallbackLines: string[]
  ): SyncedLyricLine[] {
    if (!Array.isArray(raw) || raw.length === 0) return [];
    const out: SyncedLyricLine[] = [];

    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (item && typeof item === 'object' && 'begin' in item) {
        const obj = item as { begin?: unknown; end?: unknown; line?: unknown };
        const begin = Number(obj.begin);
        const line = typeof obj.line === 'string' ? obj.line.trim() : '';
        if (!Number.isFinite(begin) || !line) continue;
        const endRaw = Number(obj.end);
        const end = Number.isFinite(endRaw) && endRaw > begin ? endRaw : begin + 4000;
        out.push({ begin: Math.max(0, Math.round(begin)), end: Math.round(end), line });
      } else if (typeof item === 'number' && Number.isFinite(item)) {
        const line = (fallbackLines[i] || '').trim();
        if (!line) continue;
        const begin = Math.max(0, Math.round(item));
        const nextNum = typeof raw[i + 1] === 'number' ? Number(raw[i + 1]) : NaN;
        const end = Number.isFinite(nextNum) && nextNum > begin ? Math.round(nextNum) : begin + 4000;
        out.push({ begin, end, line });
      }
    }

    out.sort((a, b) => a.begin - b.begin);
    for (let i = 0; i < out.length - 1; i++) {
      if (out[i + 1].begin > out[i].begin && out[i].end > out[i + 1].begin) {
        out[i].end = out[i + 1].begin;
      }
    }
    return out;
  }

  private parseLrcToSynced(lrcText: string): SyncedLyricLine[] {
    if (!lrcText) return [];
    const rows = lrcText.replace(/^\uFEFF/, '').split(/\r?\n/);
    let offsetMs = 0;
    for (const r of rows) {
      const om = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(r.trim());
      if (om) {
        offsetMs = Number(om[1]) || 0;
        break;
      }
    }

    const timed: Array<{ begin: number; line: string }> = [];
    const timeCap = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    for (const raw of rows) {
      const trimmed = raw.trim();
      if (!trimmed || /^\[(?:ar|ti|al|by|offset|re|ve|length):/i.test(trimmed)) continue;
      const marks = [...trimmed.matchAll(timeCap)];
      if (marks.length === 0) continue;
      const line = trimmed.replace(timeCap, '').replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
      for (const m of marks) {
        const frac = m[3] || '';
        const fracMs = frac.length === 1 ? Number(frac) * 100 : frac.length === 2 ? Number(frac) * 10 : frac ? Number(frac.slice(0, 3)) : 0;
        const ms = Number(m[1]) * 60_000 + Number(m[2]) * 1000 + fracMs + offsetMs;
        timed.push({ begin: Math.max(0, Math.round(ms)), line });
      }
    }

    timed.sort((a, b) => a.begin - b.begin);
    const out: SyncedLyricLine[] = [];
    for (let i = 0; i < timed.length; i++) {
      if (!timed[i].line) continue;
      const next = timed[i + 1];
      const end = next && next.begin > timed[i].begin ? next.begin : timed[i].begin + 4000;
      out.push({ begin: timed[i].begin, end, line: timed[i].line });
    }
    return out;
  }

  private async fallbackLrclibSynced(title: string, artist: string, duration: number): Promise<VkLyricsResult | null> {
    const cleanTitle = title
      .replace(/\([^)]*(?:feat|ft|prod|remix|edit|explicit|clean|bonus|version|remaster)[^)]*\)/gi, '')
      .replace(/\[[^\]]*(?:feat|ft|prod|remix|edit|explicit|clean|bonus|version|remaster)[^\]]*\]/gi, '')
      .replace(/\s+(?:feat|ft|featuring)\.?\s+.+$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const primaryArtist = artist.split(/\s*(?:,|&|feat\.?|ft\.?|×|\sx\s)\s*/i)[0]?.trim() || artist.trim();
    if (!cleanTitle || !primaryArtist) return null;

    const norm = (s: string) =>
      s.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const wantT = norm(cleanTitle);
    const wantA = norm(primaryArtist);

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      const url = `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(primaryArtist)}`;
      const res = await fetch(url, { headers: { accept: 'application/json' }, signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      const list = (await res.json()) as Array<{
        trackName?: string;
        artistName?: string;
        duration?: number;
        syncedLyrics?: string;
        plainLyrics?: string;
        instrumental?: boolean;
      }>;
      if (!Array.isArray(list)) return null;

      let best: { synced: SyncedLyricLine[]; score: number } | null = null;
      for (const item of list) {
        if (!item || item.instrumental || !item.syncedLyrics) continue;
        const tNorm = norm(item.trackName || '');
        const aNorm = norm(item.artistName || '');
        if (!tNorm || !aNorm) continue;
        const titleHit = tNorm === wantT || tNorm.includes(wantT) || wantT.includes(tNorm);
        const artistHit = aNorm.includes(wantA) || wantA.includes(aNorm);
        if (!titleHit || !artistHit) continue;
        const diff = duration > 0 && Number(item.duration) > 0 ? Math.abs(Number(item.duration) - duration) : 0;
        if (duration > 0 && Number(item.duration) > 0 && diff > 25) continue;
        const synced = this.parseLrcToSynced(item.syncedLyrics);
        if (synced.length < 2) continue;
        const score = diff + (tNorm === wantT ? 0 : 10);
        if (!best || score < best.score) best = { synced, score };
      }
      if (!best) return null;
      return {
        lines: best.synced.map((s) => s.line),
        timestamps: best.synced,
        source: 'lrclib',
      };
    } catch {
      return null;
    }
  }

  async fetchLyrics(title: string, artist: string, duration: number, lyricsUrl?: string): Promise<VkLyricsResult> {
    let unsyncedFallback: VkLyricsResult | null = null;
    try {
      const res = (await this.handleBgMessage({
        type: 'fck:lyrics',
        url: lyricsUrl || '',
        title,
        artist,
        duration,
      })) as { lines?: string[] | null; timestamps?: unknown; source?: string } | undefined;

      if (res && Array.isArray(res.lines) && res.lines.length > 0) {
        const timestamps = this.normalizeSyncedTimestamps(res.timestamps, res.lines);
        const source = typeof res.source === 'string' ? res.source : 'fckcensor';
        if (timestamps.length >= 2) {
          return { lines: res.lines, timestamps, source };
        }
        unsyncedFallback = { lines: res.lines, timestamps: [], source };
      }
    } catch {
      // Ignore
    }

    const extra = await this.fallbackLrclibSynced(title, artist, duration);
    if (extra) return extra;
    return unsyncedFallback ?? { lines: null, timestamps: [], source: '' };
  }

  async refreshDatabase(): Promise<{ ok: boolean; error?: string }> {
    if (!this.installed) return { ok: false, error: 'FckCensor VK не установлен' };
    try {
      const listRes = (await this.handleBgMessage({ type: 'fck:refresh', force: true })) as
        | { ok?: boolean; error?: string }
        | undefined;
      if (listRes && listRes.ok === false) {
        this.options.onStateChange(this.getSyncState());
        return { ok: false, error: listRes.error || 'Не удалось загрузить список' };
      }
      await this.handleBgMessage({ type: 'fck:resolve-names' });
      this.options.onStateChange(this.getSyncState());
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async updateSettings(patch: Partial<FckCensorSettings>): Promise<FckCensorState> {
    const current = this.storage.settings && typeof this.storage.settings === 'object'
      ? (this.storage.settings as Record<string, unknown>)
      : {};
    const merged = { ...DEFAULT_FCK_SETTINGS, ...current, ...patch };
    await this.storageSet({ settings: merged });
    return this.getSyncState();
  }

  async buildReport(): Promise<{ ok: boolean; text?: string }> {
    const reply = await this.sendToVkTab({ type: 'fck:report' }, 3000);
    const state = this.getSyncState();
    const lines = [
      `FckCensor VK ${state.version} (VK X Desktop Pure App)`,
      `date: ${new Date().toISOString()}`,
      `enabled: ${state.settings.enabled}`,
      `markReplaced: ${state.settings.markReplaced}`,
      `nameMatch: ${state.settings.nameMatch}`,
      `insertTracks: ${state.settings.insertTracks}`,
      `lite: ${state.settings.lite}`,
      `badge: ${this.badgeText || '-'}`,
      `overrides: ${state.overridesCount}`,
      `remoteMeta: ${JSON.stringify(state.remoteMeta)}`,
      `yandexMeta: ${JSON.stringify(state.yandexMeta)}`,
      `engineReply: ${JSON.stringify(reply ?? null, null, 2)}`,
    ];
    return { ok: true, text: lines.join('\n') };
  }

  dispose(): void {
    this.disposed = true;
    for (const alarm of this.alarms.values()) clearTimeout(alarm.timer);
    this.alarms.clear();
    for (const t of this.bgTimers) clearTimeout(t);
    this.bgTimers.clear();
    for (const i of this.bgIntervals) clearInterval(i);
    this.bgIntervals.clear();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.flushStorage();
  }
}
