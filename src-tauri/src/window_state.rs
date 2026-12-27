use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{LogicalSize, PhysicalPosition, PhysicalSize, Size, WebviewWindow};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersistedWindowState {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

impl Default for PersistedWindowState {
    fn default() -> Self {
        Self {
            x: None,
            y: None,
            width: 1320,
            height: 840,
            maximized: false,
        }
    }
}

struct SavedNormalState {
    pos: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    maximized: bool,
    always_on_top: bool,
}

pub struct WindowStateManager {
    file_path: PathBuf,
    is_mini: AtomicBool,
    normal_state: Mutex<Option<SavedNormalState>>,
}

impl WindowStateManager {
    pub fn new(app_data_dir: &Path) -> Self {
        Self {
            file_path: app_data_dir.join("vkx-window-state.json"),
            is_mini: AtomicBool::new(false),
            normal_state: Mutex::new(None),
        }
    }

    pub fn is_mini_mode(&self) -> bool {
        self.is_mini.load(Ordering::SeqCst)
    }

    pub fn load(&self) -> PersistedWindowState {
        if let Ok(raw) = fs::read_to_string(&self.file_path) {
            if let Ok(mut s) = serde_json::from_str::<PersistedWindowState>(&raw) {
                s.width = s.width.max(940);
                s.height = s.height.max(620);
                return s;
            }
        }
        PersistedWindowState::default()
    }

    pub fn restore_to_window(&self, win: &WebviewWindow) {
        let state = self.load();
        let _ = win.set_size(Size::Logical(LogicalSize {
            width: state.width as f64,
            height: state.height as f64,
        }));

        if let (Some(x), Some(y)) = (state.x, state.y) {
            let visible = win
                .available_monitors()
                .ok()
                .map(|mons| {
                    mons.iter().any(|m| {
                        let p = m.position();
                        let s = m.size();
                        let sf = m.scale_factor();
                        let pw = (state.width as f64 * sf).round() as i32;
                        let ph = (state.height as f64 * sf).round() as i32;
                        x < p.x + s.width as i32 - 80
                            && x + pw > p.x + 80
                            && y < p.y + s.height as i32 - 60
                            && y + ph > p.y + 40
                    })
                })
                .unwrap_or(false);
            if visible {
                let _ = win.set_position(PhysicalPosition::new(x, y));
            } else {
                let _ = win.center();
            }
        } else {
            let _ = win.center();
        }

        if state.maximized {
            let _ = win.maximize();
        }
    }

    pub fn save_from_window(&self, win: &WebviewWindow) {
        if self.is_mini_mode()
            || win.is_minimized().unwrap_or(false)
            || !win.is_visible().unwrap_or(true)
        {
            return;
        }
        let maximized = win.is_maximized().unwrap_or(false);
        let prev = self.load();
        let (x, y, width, height) = if maximized {
            (prev.x, prev.y, prev.width, prev.height)
        } else {
            let scale = win.scale_factor().unwrap_or(1.0);
            let pos = win.outer_position().ok();
            let sz = win.inner_size().ok();
            let lw = sz
                .map(|s| ((s.width as f64 / scale).round() as u32).max(940))
                .unwrap_or(prev.width);
            let lh = sz
                .map(|s| ((s.height as f64 / scale).round() as u32).max(620))
                .unwrap_or(prev.height);
            (pos.map(|p| p.x), pos.map(|p| p.y), lw, lh)
        };
        let next = PersistedWindowState {
            x,
            y,
            width,
            height,
            maximized,
        };
        if let Some(parent) = self.file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string(&next) {
            let _ = fs::write(&self.file_path, json);
        }
    }

    pub fn set_mini_mode(&self, win: &WebviewWindow, enabled: bool) -> bool {
        let prev = self.is_mini.swap(enabled, Ordering::SeqCst);
        if prev == enabled {
            return enabled;
        }
        if enabled {
            let maximized = win.is_maximized().unwrap_or(false);
            let always_on_top = win.is_always_on_top().unwrap_or(false);
            let (pos, size) = if maximized {
                let saved_disk = self.load();
                let scale = win.scale_factor().unwrap_or(1.0);
                let px = saved_disk.x.unwrap_or(100);
                let py = saved_disk.y.unwrap_or(100);
                let pw = ((saved_disk.width as f64) * scale).round() as u32;
                let ph = ((saved_disk.height as f64) * scale).round() as u32;
                (PhysicalPosition::new(px, py), PhysicalSize::new(pw, ph))
            } else {
                (
                    win.outer_position().unwrap_or(PhysicalPosition::new(100, 100)),
                    win.inner_size().unwrap_or(PhysicalSize::new(1320, 840)),
                )
            };
            if let Ok(mut g) = self.normal_state.lock() {
                *g = Some(SavedNormalState {
                    pos,
                    size,
                    maximized,
                    always_on_top,
                });
            }
            if maximized {
                let _ = win.unmaximize();
            }
            let _ = win.set_min_size(Some(Size::Logical(LogicalSize::new(360.0, 148.0))));
            let _ = win.set_size(Size::Logical(LogicalSize::new(410.0, 168.0)));
            let _ = win.set_resizable(false);
            let _ = win.set_always_on_top(true);
        } else {
            let _ = win.set_resizable(true);
            let _ = win.set_min_size(Some(Size::Logical(LogicalSize::new(940.0, 620.0))));
            let saved = self.normal_state.lock().ok().and_then(|mut g| g.take());
            if let Some(s) = saved {
                let _ = win.set_always_on_top(s.always_on_top);
                let _ = win.set_size(Size::Physical(s.size));
                let _ = win.set_position(s.pos);
                if s.maximized {
                    let _ = win.maximize();
                }
            } else {
                let _ = win.set_always_on_top(false);
                let _ = win.set_size(Size::Logical(LogicalSize::new(1320.0, 840.0)));
                let _ = win.center();
            }
        }
        enabled
    }
}
