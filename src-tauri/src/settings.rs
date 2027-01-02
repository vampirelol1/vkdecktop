use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use crate::types::{AppSettings, SettingsPatch};

pub fn migrate_from_electron_if_needed(app_data_dir: &Path) {
    let _ = fs::create_dir_all(app_data_dir);
    let Some(config_dir) = dirs::config_dir() else {
        return;
    };
    let legacy_dir = config_dir.join("vkdesktop");
    if !legacy_dir.exists() || legacy_dir == app_data_dir {
        return;
    }

    for name in [
        "vk-auth.json",
        "vkx-settings.json",
        "fckcensor-storage.json",
        "vkx-window-state.json",
    ] {
        let src = legacy_dir.join(name);
        let dst = app_data_dir.join(name);
        if src.exists() && !dst.exists() {
            let _ = fs::copy(&src, &dst);
        }
    }
}

pub struct SettingsStore {
    file_path: PathBuf,
    settings: RwLock<AppSettings>,
}

impl SettingsStore {
    pub fn new(app_data_dir: &Path) -> Self {
        let file_path = app_data_dir.join("vkx-settings.json");
        let loaded = Self::load_from(&file_path);
        Self {
            file_path,
            settings: RwLock::new(loaded),
        }
    }

    fn load_from(path: &Path) -> AppSettings {
        if let Ok(raw) = fs::read_to_string(path) {
            if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
                match parsed.active_theme.as_str() {
                    "vkx-amoled" => parsed.active_theme = "vkx-graphite".to_string(),
                    "file:midnight-purple.css" => parsed.active_theme = "vkx-paper".to_string(),
                    _ => {}
                }
                return parsed;
            }
        }
        AppSettings::default()
    }

    fn save_to(&self, settings: &AppSettings) {
        if let Some(parent) = self.file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(settings) {
            let _ = fs::write(&self.file_path, json);
        }
    }

    pub fn get(&self) -> AppSettings {
        self.settings.read().map(|s| s.clone()).unwrap_or_default()
    }

    pub fn update(&self, patch: SettingsPatch) -> (AppSettings, AppSettings) {
        let mut guard = self.settings.write().unwrap_or_else(|e| e.into_inner());
        let prev = guard.clone();

        if let Some(v) = patch.active_theme {
            guard.active_theme = v;
        }
        if let Some(v) = patch.accent_color {
            guard.accent_color = v;
        }
        if let Some(v) = patch.custom_css {
            guard.custom_css = v;
        }
        if let Some(v) = patch.sidebar_collapsed {
            guard.sidebar_collapsed = v;
        }
        if let Some(v) = patch.minimize_to_tray {
            guard.minimize_to_tray = v;
        }
        if let Some(v) = patch.global_media_keys {
            guard.global_media_keys = v;
        }
        if let Some(v) = patch.volume {
            guard.volume = v.clamp(0.0, 1.0);
        }
        if let Some(v) = patch.downloads_dir {
            guard.downloads_dir = v;
        }
        if let Some(v) = patch.visualizer {
            guard.visualizer = v;
        }
        if let Some(v) = patch.visualizer_mode {
            guard.visualizer_mode = v;
        }
        if let Some(v) = patch.auto_wave {
            guard.auto_wave = v;
        }
        if let Some(v) = patch.dynamic_accent {
            guard.dynamic_accent = v;
        }
        if let Some(v) = patch.crossfade_sec {
            guard.crossfade_sec = v.clamp(0.0, 12.0);
        }
        if let Some(v) = patch.compact_mode {
            guard.compact_mode = v;
        }
        if let Some(v) = patch.reduced_effects {
            guard.reduced_effects = v;
        }
        if let Some(v) = patch.normalize_volume {
            guard.normalize_volume = v;
        }
        if let Some(v) = patch.autostart {
            guard.autostart = v;
        }
        if let Some(v) = patch.start_minimized {
            guard.start_minimized = v;
        }
        if let Some(v) = patch.broadcast_status {
            guard.broadcast_status = v;
        }
        if let Some(v) = patch.lyrics_size {
            guard.lyrics_size = match v.as_str() {
                "large" => "large".to_string(),
                "bold" => "bold".to_string(),
                _ => "normal".to_string(),
            };
        }
        if let Some(v) = patch.lyrics_align {
            guard.lyrics_align = match v.as_str() {
                "center" => "center".to_string(),
                _ => "left".to_string(),
            };
        }
        if let Some(v) = patch.focus_layout {
            guard.focus_layout = match v.as_str() {
                "cinema" => "cinema".to_string(),
                _ => "classic".to_string(),
            };
        }
        if let Some(v) = patch.cinema_beat_glow {
            guard.cinema_beat_glow = v;
        }
        if let Some(v) = patch.autoplay_similar {
            guard.autoplay_similar = v;
        }
        if let Some(v) = patch.auto_check_updates {
            guard.auto_check_updates = v;
        }
        if let Some(v) = patch.player_bar_style {
            guard.player_bar_style = match v.as_str() {
                "capsule" => "capsule".to_string(),
                _ => "classic".to_string(),
            };
        }
        if let Some(v) = patch.capsule_dark {
            guard.capsule_dark = v;
        }
        if let Some(v) = patch.garland {
            guard.garland = v;
        }
        if let Some(v) = patch.auto_theme_mode {
            guard.auto_theme_mode = match v.as_str() {
                "system" => "system".to_string(),
                "schedule" => "schedule".to_string(),
                _ => "off".to_string(),
            };
        }
        if let Some(v) = patch.auto_theme_light {
            if !v.trim().is_empty() {
                guard.auto_theme_light = v;
            }
        }
        if let Some(v) = patch.auto_theme_dark {
            if !v.trim().is_empty() {
                guard.auto_theme_dark = v;
            }
        }
        if let Some(v) = patch.auto_theme_day_hour {
            guard.auto_theme_day_hour = v.min(23);
        }
        if let Some(v) = patch.auto_theme_night_hour {
            guard.auto_theme_night_hour = v.min(23);
        }
        if let Some(eq_p) = patch.equalizer {
            if let Some(v) = eq_p.enabled {
                guard.equalizer.enabled = v;
            }
            if let Some(v) = eq_p.preset {
                guard.equalizer.preset = v;
            }
            if let Some(v) = eq_p.gains {
                guard.equalizer.gains = v;
            }
            if let Some(v) = eq_p.preamp {
                guard.equalizer.preamp = Some(v);
            }
            if let Some(v) = eq_p.bass_boost {
                guard.equalizer.bass_boost = Some(v);
            }
            if let Some(v) = eq_p.surround {
                guard.equalizer.surround = Some(v);
            }
        }
        if let Some(d_p) = patch.discord_rpc {
            if let Some(v) = d_p.enabled {
                guard.discord_rpc.enabled = v;
            }
            if let Some(v) = d_p.client_id {
                guard.discord_rpc.client_id = v;
            }
            if let Some(v) = d_p.show_timestamps {
                guard.discord_rpc.show_timestamps = v;
            }
            if let Some(v) = d_p.show_cover_art {
                guard.discord_rpc.show_cover_art = v;
            }
            if let Some(v) = d_p.show_when_paused {
                guard.discord_rpc.show_when_paused = v;
            }
        }

        let next = guard.clone();
        self.save_to(&next);
        (prev, next)
    }
}
