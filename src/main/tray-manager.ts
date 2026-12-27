import path from 'node:path';
import { Menu, Tray, nativeImage, type BrowserWindow } from 'electron';
import type { MediaCommand, TrackState } from '../shared/types';

interface TrayCallbacks {
  onShowWindow: () => void;
  onMediaControl: (cmd: MediaCommand) => void;
  onQuit: () => void;
}

export class TrayManager {
  private tray: Tray | null = null;
  private readonly assetsDir: string;
  private readonly callbacks: TrayCallbacks;
  private currentTrack: TrackState | null = null;
  private thumbarIcons: {
    prev: Electron.NativeImage;
    play: Electron.NativeImage;
    pause: Electron.NativeImage;
    next: Electron.NativeImage;
  };

  constructor(assetsDir: string, callbacks: TrayCallbacks) {
    this.assetsDir = assetsDir;
    this.callbacks = callbacks;
    this.thumbarIcons = {
      prev: nativeImage.createFromPath(path.join(assetsDir, 'prev.png')),
      play: nativeImage.createFromPath(path.join(assetsDir, 'play.png')),
      pause: nativeImage.createFromPath(path.join(assetsDir, 'pause.png')),
      next: nativeImage.createFromPath(path.join(assetsDir, 'next.png')),
    };
  }

  init(win: BrowserWindow): void {
    const trayIcon = nativeImage.createFromPath(path.join(this.assetsDir, 'tray.png'));
    this.tray = new Tray(trayIcon);
    this.tray.setToolTip('VK X Desktop');
    this.tray.on('click', () => this.callbacks.onShowWindow());
    this.tray.on('double-click', () => this.callbacks.onShowWindow());
    this.refreshMenu();
    this.updateThumbar(win);
  }

  updateTrack(win: BrowserWindow, track: TrackState | null): void {
    this.currentTrack = track;
    if (this.tray) {
      const tip = track ? `${track.artist} — ${track.title}` : 'VK X Desktop';
      this.tray.setToolTip(tip.slice(0, 120));
      this.refreshMenu();
    }
    this.updateThumbar(win);
  }

  private refreshMenu(): void {
    if (!this.tray) return;
    const track = this.currentTrack;
    const label = track ? `${track.artist} — ${track.title}` : 'Ничего не играет';

    const menu = Menu.buildFromTemplate([
      { label: label.slice(0, 60), enabled: false },
      { type: 'separator' },
      {
        label: track?.isPlaying ? 'Пауза' : 'Воспроизвести',
        click: () => this.callbacks.onMediaControl('playPause'),
      },
      { label: 'Следующий трек', click: () => this.callbacks.onMediaControl('next') },
      { label: 'Предыдущий трек', click: () => this.callbacks.onMediaControl('prev') },
      { type: 'separator' },
      { label: 'Показать окно', click: () => this.callbacks.onShowWindow() },
      { type: 'separator' },
      { label: 'Выход', click: () => this.callbacks.onQuit() },
    ]);

    this.tray.setContextMenu(menu);
  }

  updateThumbar(win: BrowserWindow): void {
    if (process.platform !== 'win32' || win.isDestroyed()) return;
    try {
      const isPlaying = Boolean(this.currentTrack?.isPlaying);
      win.setThumbarButtons([
        { tooltip: 'Предыдущий', icon: this.thumbarIcons.prev, click: () => this.callbacks.onMediaControl('prev') },
        {
          tooltip: isPlaying ? 'Пауза' : 'Воспроизвести',
          icon: isPlaying ? this.thumbarIcons.pause : this.thumbarIcons.play,
          click: () => this.callbacks.onMediaControl('playPause'),
        },
        { tooltip: 'Следующий', icon: this.thumbarIcons.next, click: () => this.callbacks.onMediaControl('next') },
      ]);
    } catch {
      // Ignore if window isn't ready
    }
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
