use std::sync::Mutex;

use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};

pub struct MediaKeysManager {
    enabled: Mutex<bool>,
}

impl MediaKeysManager {
    pub fn new() -> Self {
        Self {
            enabled: Mutex::new(false),
        }
    }

    pub fn set_enabled(&self, app: &AppHandle, enable: bool) {
        let mut cur = self.enabled.lock().unwrap_or_else(|e| e.into_inner());
        if *cur == enable {
            return;
        }
        let s_play = Shortcut::new(None, Code::MediaPlayPause);
        let s_next = Shortcut::new(None, Code::MediaTrackNext);
        let s_prev = Shortcut::new(None, Code::MediaTrackPrevious);
        let gs = app.global_shortcut();

        if enable {
            let _ = gs.on_shortcut(s_play, |app, _sc, ev| {
                if ev.state() == ShortcutState::Pressed {
                    let _ = app.emit("media:command", "playPause");
                }
            });
            let _ = gs.on_shortcut(s_next, |app, _sc, ev| {
                if ev.state() == ShortcutState::Pressed {
                    let _ = app.emit("media:command", "next");
                }
            });
            let _ = gs.on_shortcut(s_prev, |app, _sc, ev| {
                if ev.state() == ShortcutState::Pressed {
                    let _ = app.emit("media:command", "prev");
                }
            });
        } else {
            let _ = gs.unregister(s_play);
            let _ = gs.unregister(s_next);
            let _ = gs.unregister(s_prev);
        }
        *cur = enable;
    }
}
