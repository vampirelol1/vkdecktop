import { Client } from '@xhayper/discord-rpc';
import type { DiscordRpcSettings, DiscordStatus, TrackState } from '../shared/types';

type StatusListener = (status: DiscordStatus) => void;

export class DiscordRpcManager {
  private client: Client | null = null;
  private settings: DiscordRpcSettings;
  private status: DiscordStatus = { state: 'disabled' };
  private currentTrack: TrackState | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private listeners = new Set<StatusListener>();
  private disposed = false;

  constructor(initialSettings: DiscordRpcSettings) {
    this.settings = initialSettings;
  }

  getStatus(): DiscordStatus {
    return this.status;
  }

  onStatusChange(cb: StatusListener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private setStatus(next: DiscordStatus): void {
    this.status = next;
    for (const cb of this.listeners) {
      cb(next);
    }
  }

  private clearRetry(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  async applySettings(nextSettings: DiscordRpcSettings): Promise<DiscordStatus> {
    const clientIdChanged = nextSettings.clientId.trim() !== this.settings.clientId.trim();
    const enabledChanged = nextSettings.enabled !== this.settings.enabled;
    this.settings = nextSettings;

    if (!this.settings.enabled) {
      await this.disconnect();
      this.setStatus({ state: 'disabled' });
      return this.status;
    }

    if (!this.settings.clientId.trim()) {
      await this.disconnect();
      this.setStatus({
        state: 'error',
        error: 'Укажите Discord Application Client ID',
      });
      return this.status;
    }

    if (enabledChanged || clientIdChanged || !this.client) {
      return this.reconnect();
    }

    await this.pushActivity();
    return this.status;
  }

  async reconnect(): Promise<DiscordStatus> {
    if (this.disposed) return this.status;
    this.clearRetry();
    await this.disconnect();

    if (!this.settings.enabled) {
      this.setStatus({ state: 'disabled' });
      return this.status;
    }

    const clientId = this.settings.clientId.trim();
    if (!clientId) {
      this.setStatus({
        state: 'error',
        error: 'Укажите Discord Application Client ID',
      });
      return this.status;
    }

    this.setStatus({ state: 'connecting' });
    const client = new Client({ clientId });
    this.client = client;

    client.on('ready', () => {
      if (this.client !== client) return;
      this.setStatus({
        state: 'connected',
        username: client.user?.username ?? 'Discord',
      });
      void this.pushActivity();
    });

    client.on('disconnected', () => {
      if (this.client !== client) return;
      this.client = null;
      if (this.settings.enabled && !this.disposed) {
        this.setStatus({ state: 'error', error: 'Отключено от Discord. Повтор через 15 сек...' });
        this.scheduleRetry();
      }
    });

    try {
      await client.login();
    } catch (err) {
      if (this.client === client) {
        this.client = null;
      }
      const msg = err instanceof Error ? err.message : 'Не удалось подключиться к Discord';
      this.setStatus({ state: 'error', error: msg });
      this.scheduleRetry();
    }

    return this.status;
  }

  private scheduleRetry(): void {
    this.clearRetry();
    if (this.disposed || !this.settings.enabled) return;
    this.retryTimer = setTimeout(() => {
      void this.reconnect();
    }, 15000);
  }

  async updateTrack(track: TrackState | null): Promise<void> {
    this.currentTrack = track;
    if (this.status.state === 'connected') {
      await this.pushActivity();
    }
  }

  private async pushActivity(): Promise<void> {
    const client = this.client;
    if (!client || !client.user || this.status.state !== 'connected') return;

    const track = this.currentTrack;
    if (!track || (!track.isPlaying && !this.settings.showWhenPaused)) {
      try {
        await client.user.clearActivity();
      } catch {
        // Ignore clear errors
      }
      return;
    }

    const details = track.title.slice(0, 128) || 'VK Музыка';
    const state = track.artist.slice(0, 128) || 'VK X Desktop';
    const startMs = Date.now() - Math.max(0, Math.round(track.currentTime * 1000));
    const endMs = track.duration > 0 ? startMs + Math.round(track.duration * 1000) : undefined;

    try {
      await client.user.setActivity({
        details,
        state: track.isPlaying ? state : `${state} (пауза)`,
        ...(this.settings.showTimestamps && track.isPlaying
          ? {
              startTimestamp: startMs,
              ...(endMs ? { endTimestamp: endMs } : {}),
            }
          : {}),
        ...(this.settings.showCoverArt && track.coverUrl && /^https?:\/\//.test(track.coverUrl)
          ? { largeImageKey: track.coverUrl }
          : {}),
        largeImageText: 'VK X Desktop • VK Музыка',
        instance: false,
      });
    } catch (err) {
      console.warn('[DiscordRPC] Failed to update activity:', err);
    }
  }

  async disconnect(): Promise<void> {
    this.clearRetry();
    const client = this.client;
    this.client = null;
    if (!client) return;
    try {
      await client.destroy();
    } catch {
      // Ignore destroy errors
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.disconnect();
  }
}
