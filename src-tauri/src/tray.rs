use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::types::TrackState;

pub struct TrayManager {
    tray: Mutex<Option<TrayIcon>>,
    title_item: Mutex<Option<MenuItem<tauri::Wry>>>,
    toggle_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

impl TrayManager {
    pub fn new() -> Self {
        Self {
            tray: Mutex::new(None),
            title_item: Mutex::new(None),
            toggle_item: Mutex::new(None),
        }
    }

    pub fn init(&self, app: &AppHandle, is_quitting: Arc<AtomicBool>) -> Result<(), String> {
        let title_item = MenuItem::with_id(app, "title", "Ничего не играет", false, None::<&str>)
            .map_err(|e| e.to_string())?;
        let sep1 = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
        let toggle_item =
            MenuItem::with_id(app, "playPause", "Воспроизвести", true, None::<&str>)
                .map_err(|e| e.to_string())?;
        let next_item = MenuItem::with_id(app, "next", "Следующий трек", true, None::<&str>)
            .map_err(|e| e.to_string())?;
        let prev_item = MenuItem::with_id(app, "prev", "Предыдущий трек", true, None::<&str>)
            .map_err(|e| e.to_string())?;
        let sep2 = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
        let show_item = MenuItem::with_id(app, "show", "Показать окно", true, None::<&str>)
            .map_err(|e| e.to_string())?;
        let sep3 = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
        let quit_item = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)
            .map_err(|e| e.to_string())?;

        let menu = Menu::with_items(
            app,
            &[
                &title_item,
                &sep1,
                &toggle_item,
                &next_item,
                &prev_item,
                &sep2,
                &show_item,
                &sep3,
                &quit_item,
            ],
        )
        .map_err(|e| e.to_string())?;

        let icon = app
            .default_window_icon()
            .cloned()
            .ok_or_else(|| "Missing app icon".to_string())?;

        let quit_flag = Arc::clone(&is_quitting);
        let tray = TrayIconBuilder::with_id("vkx-tray")
            .icon(icon)
            .tooltip("Vexa")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(move |app, event| match event.id.as_ref() {
                "playPause" => {
                    let _ = app.emit("media:command", "playPause");
                }
                "next" => {
                    let _ = app.emit("media:command", "next");
                }
                "prev" => {
                    let _ = app.emit("media:command", "prev");
                }
                "show" => {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.show();
                        let _ = w.unminimize();
                        let _ = w.set_focus();
                    }
                }
                "quit" => {
                    quit_flag.store(true, Ordering::SeqCst);
                    if let Some(state) = app.try_state::<crate::AppState>() {
                        if let Some(w) = app.get_webview_window("main") {
                            state.window_state.save_from_window(&w);
                        }
                        state.discord.shutdown();
                    }
                    app.exit(0);
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    let app = tray.app_handle();
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.show();
                        let _ = w.unminimize();
                        let _ = w.set_focus();
                    }
                }
            })
            .build(app)
            .map_err(|e| e.to_string())?;

        if let Ok(mut g) = self.tray.lock() {
            *g = Some(tray);
        }
        if let Ok(mut g) = self.title_item.lock() {
            *g = Some(title_item);
        }
        if let Ok(mut g) = self.toggle_item.lock() {
            *g = Some(toggle_item);
        }
        Ok(())
    }

    pub fn update_track(&self, track: Option<&TrackState>) {
        let tip: String = match track {
            Some(t) => format!("{} — {}", t.artist, t.title).chars().take(120).collect(),
            None => "Vexa".to_string(),
        };
        let label: String = {
            let raw: String = match track {
                Some(t) => format!("{} — {}", t.artist, t.title).chars().take(60).collect(),
                None => "Ничего не играет".to_string(),
            };
            #[cfg(windows)]
            {
                raw.replace('&', "&&")
            }
            #[cfg(not(windows))]
            {
                raw
            }
        };
        let toggle_label = if track.map(|t| t.is_playing).unwrap_or(false) {
            "Пауза"
        } else {
            "Воспроизвести"
        };

        if let Ok(g) = self.tray.lock() {
            if let Some(ref tray) = *g {
                let _ = tray.set_tooltip(Some(tip));
            }
        }
        if let Ok(g) = self.title_item.lock() {
            if let Some(ref item) = *g {
                let _ = item.set_text(label);
            }
        }
        if let Ok(g) = self.toggle_item.lock() {
            if let Some(ref item) = *g {
                let _ = item.set_text(toggle_label);
            }
        }
    }
}
