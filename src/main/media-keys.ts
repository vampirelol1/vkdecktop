import { globalShortcut } from 'electron';
import type { MediaCommand } from '../shared/types';

export class MediaKeysManager {
  private registered = false;
  private readonly onCommand: (cmd: MediaCommand) => void;

  constructor(onCommand: (cmd: MediaCommand) => void) {
    this.onCommand = onCommand;
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.registered) return;
    if (enabled) {
      this.register();
    } else {
      this.unregister();
    }
  }

  private register(): void {
    try {
      globalShortcut.register('MediaPlayPause', () => this.onCommand('playPause'));
      globalShortcut.register('MediaNextTrack', () => this.onCommand('next'));
      globalShortcut.register('MediaPreviousTrack', () => this.onCommand('prev'));
      this.registered = true;
    } catch (err) {
      console.warn('[MediaKeys] Failed to register global shortcuts:', err);
    }
  }

  private unregister(): void {
    if (!this.registered) return;
    try {
      globalShortcut.unregister('MediaPlayPause');
      globalShortcut.unregister('MediaNextTrack');
      globalShortcut.unregister('MediaPreviousTrack');
    } catch {
      // Ignore unregister errors
    }
    this.registered = false;
  }

  dispose(): void {
    this.unregister();
  }
}
