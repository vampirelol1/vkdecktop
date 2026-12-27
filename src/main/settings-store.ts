import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import type { AppSettings, SettingsPatch } from '../shared/types';

function mergeSettings(base: AppSettings, patch: SettingsPatch): AppSettings {
  return {
    ...base,
    ...patch,
    equalizer: {
      ...base.equalizer,
      ...(patch.equalizer ?? {}),
      gains: Array.isArray(patch.equalizer?.gains)
        ? [...patch.equalizer.gains]
        : [...base.equalizer.gains],
    },
    discordRpc: {
      ...base.discordRpc,
      ...(patch.discordRpc ?? {}),
    },
  };
}

export class SettingsStore {
  private readonly filePath: string;
  private settings: AppSettings;

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'vkx-settings.json');
    this.settings = this.load();
  }

  private load(): AppSettings {
    try {
      if (!fs.existsSync(this.filePath)) return structuredClone(DEFAULT_SETTINGS);
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as SettingsPatch;
      return mergeSettings(DEFAULT_SETTINGS, parsed);
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.settings, null, 2), 'utf-8');
    } catch (err) {
      console.error('[SettingsStore] save error:', err);
    }
  }

  get(): AppSettings {
    return this.settings;
  }

  update(patch: SettingsPatch): AppSettings {
    this.settings = mergeSettings(this.settings, patch);
    this.save();
    return this.settings;
  }
}
