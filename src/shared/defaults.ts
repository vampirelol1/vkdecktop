import type { AppSettings } from './types';

export const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_PRESETS: Record<string, { label: string; gains: number[] }> = {
  flat: { label: 'Ровный', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  bass: { label: 'Бас', gains: [6, 5.5, 4, 2, 0, 0, 0, 1, 2, 2.5] },
  electronic: { label: 'Электроника', gains: [5, 4, 1, 0, -1, 1, 2, 4, 5, 4] },
  rock: { label: 'Рок', gains: [4.5, 3, 1.5, -1, -1.5, 0.5, 2.5, 4, 4.5, 3.5] },
  pop: { label: 'Поп', gains: [-1, 1.5, 3, 4, 3, 0, -1, -1, 1.5, 2] },
  vocal: { label: 'Вокал', gains: [-2, -1, 0, 2, 4.5, 4.5, 3, 1, 0, -1] },
  acoustic: { label: 'Акустика', gains: [3, 2, 1, 1, 2, 1.5, 2.5, 3, 2, 1.5] },
  night: { label: 'Ночной', gains: [-3, -1, 1, 2, 2, 1.5, 0, -1.5, -2.5, -3] },
};

export const DEFAULT_SETTINGS: AppSettings = {
  activeTheme: 'vkx-dark',
  accentColor: '#3f8ae0',
  customCss: '',
  sidebarCollapsed: false,
  minimizeToTray: true,
  globalMediaKeys: false,
  volume: 0.85,
  downloadsDir: '',
  visualizer: true,
  visualizerMode: 'bars',
  autoWave: true,
  dynamicAccent: true,
  crossfadeSec: 0,
  compactMode: false,
  reducedEffects: false,
  normalizeVolume: false,
  autostart: false,
  startMinimized: false,
  broadcastStatus: false,
  lyricsSize: 'normal',
  lyricsAlign: 'left',
  focusLayout: 'classic',
  cinemaBeatGlow: true,
  autoplaySimilar: true,
  autoCheckUpdates: true,
  playerBarStyle: 'classic',
  capsuleDark: false,
  garland: true,
  equalizer: {
    enabled: false,
    preset: 'flat',
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    preamp: 0,
    bassBoost: 0,
    surround: 'off',
  },
  discordRpc: {
    enabled: false,
    clientId: '',
    showTimestamps: true,
    showCoverArt: true,
    showWhenPaused: false,
  },
};

export const APP_TITLE = 'Vexa';
