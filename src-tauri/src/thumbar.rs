use std::sync::Mutex;

use tauri::{AppHandle, WebviewWindow};

pub struct ThumbarManager {
    #[cfg(windows)]
    hwnd_raw: Mutex<Option<isize>>,
    #[cfg(not(windows))]
    _dummy: Mutex<bool>,
}

impl ThumbarManager {
    pub fn new() -> Self {
        Self {
            #[cfg(windows)]
            hwnd_raw: Mutex::new(None),
            #[cfg(not(windows))]
            _dummy: Mutex::new(false),
        }
    }

    #[cfg(windows)]
    pub fn init(&self, app: &AppHandle, win: &WebviewWindow) {
        imp::init(self, app, win);
    }

    #[cfg(not(windows))]
    pub fn init(&self, _app: &AppHandle, _win: &WebviewWindow) {}

    #[cfg(windows)]
    pub fn update_playing(&self, _app: &AppHandle, is_playing: bool) {
        imp::update_playing(self, is_playing);
    }

    #[cfg(not(windows))]
    pub fn update_playing(&self, _app: &AppHandle, _is_playing: bool) {}
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use tauri::{AppHandle, Emitter, WebviewWindow};
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::{CreateBitmap, DeleteObject, HBITMAP};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    use windows::Win32::UI::Shell::{
        DefSubclassProc, ITaskbarList3, RemoveWindowSubclass, SetWindowSubclass, TaskbarList,
        THB_FLAGS, THB_ICON, THB_TOOLTIP, THBF_ENABLED, THBN_CLICKED, THUMBBUTTON,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateIconIndirect, DestroyIcon, PostMessageW, RegisterWindowMessageW, HICON, ICONINFO,
        WM_APP, WM_COMMAND, WM_NCDESTROY, WM_SETTINGCHANGE,
    };

    use super::ThumbarManager;

    const SUBCLASS_ID: usize = 0x5645_5841; // "VEXA"
    const ID_PREV: u32 = 1001;
    const ID_PLAY_PAUSE: u32 = 1002;
    const ID_NEXT: u32 = 1003;
    const WM_THUMBAR_STATE: u32 = WM_APP + 77;

    struct SubclassState {
        app: AppHandle,
        taskbar_msg: u32,
        taskbar: Option<ITaskbarList3>,
        buttons_added: bool,
        is_playing: bool,
        light_taskbar: bool,
        icon_prev: HICON,
        icon_play: HICON,
        icon_pause: HICON,
        icon_next: HICON,
    }

    impl Drop for SubclassState {
        fn drop(&mut self) {
            unsafe {
                if !self.icon_prev.0.is_null() {
                    let _ = DestroyIcon(self.icon_prev);
                }
                if !self.icon_play.0.is_null() {
                    let _ = DestroyIcon(self.icon_play);
                }
                if !self.icon_pause.0.is_null() {
                    let _ = DestroyIcon(self.icon_pause);
                }
                if !self.icon_next.0.is_null() {
                    let _ = DestroyIcon(self.icon_next);
                }
            }
        }
    }

    fn is_light_taskbar() -> bool {
        let subkey: Vec<u16> =
            "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\0"
                .encode_utf16()
                .collect();
        let value_name: Vec<u16> = "SystemUsesLightTheme\0".encode_utf16().collect();
        let mut data: u32 = 0;
        let mut size: u32 = std::mem::size_of::<u32>() as u32;
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                PCWSTR(value_name.as_ptr()),
                RRF_RT_REG_DWORD,
                None,
                Some(&mut data as *mut u32 as *mut c_void),
                Some(&mut size),
            )
        };
        status.is_ok() && data == 1
    }

    fn make_icon(kind: &str, light_taskbar: bool) -> HICON {
        const S: i32 = 20;
        let mut pixels = vec![0u32; (S * S) as usize];
        let (cr, cg, cb): (u32, u32, u32) = if light_taskbar {
            (24, 27, 34)
        } else {
            (255, 255, 255)
        };
        let set_px = |buf: &mut [u32], x: i32, y: i32, alpha: u8| {
            if (0..S).contains(&x) && (0..S).contains(&y) {
                let a = alpha as u32;
                let r = (cr * a) / 255;
                let g = (cg * a) / 255;
                let b = (cb * a) / 255;
                // Premultiplied BGRA
                buf[(y * S + x) as usize] = (a << 24) | (r << 16) | (g << 8) | b;
            }
        };

        match kind {
            "play" => {
                for y in 3..=16 {
                    let dist = (y as f32 - 9.5).abs();
                    let w = ((7.4 - dist) * 1.45).round() as i32;
                    for dx in 0..=w {
                        set_px(&mut pixels, 5 + dx, y, 255);
                    }
                }
            }
            "pause" => {
                for y in 3..=16 {
                    for x in 4..=7 {
                        set_px(&mut pixels, x, y, 255);
                    }
                    for x in 12..=15 {
                        set_px(&mut pixels, x, y, 255);
                    }
                }
            }
            "next" => {
                for y in 4..=15 {
                    let dist = (y as f32 - 9.5).abs();
                    let w = ((6.0 - dist) * 1.35).round() as i32;
                    for dx in 0..=w {
                        set_px(&mut pixels, 4 + dx, y, 255);
                    }
                    set_px(&mut pixels, 14, y, 255);
                    set_px(&mut pixels, 15, y, 255);
                }
            }
            "prev" => {
                for y in 4..=15 {
                    set_px(&mut pixels, 4, y, 255);
                    set_px(&mut pixels, 5, y, 255);
                    let dist = (y as f32 - 9.5).abs();
                    let w = ((6.0 - dist) * 1.35).round() as i32;
                    for dx in 0..=w {
                        set_px(&mut pixels, 15 - dx, y, 255);
                    }
                }
            }
            _ => {}
        }

        unsafe {
            let color_bmp: HBITMAP = CreateBitmap(
                S,
                S,
                1,
                32,
                Some(pixels.as_ptr() as *const c_void),
            );
            let mask_bits = vec![0u8; ((S * S) / 8) as usize];
            let mask_bmp: HBITMAP = CreateBitmap(
                S,
                S,
                1,
                1,
                Some(mask_bits.as_ptr() as *const c_void),
            );
            let info = ICONINFO {
                fIcon: true.into(),
                xHotspot: 0,
                yHotspot: 0,
                hbmMask: mask_bmp,
                hbmColor: color_bmp,
            };
            let icon = CreateIconIndirect(&info).unwrap_or_default();
            let _ = DeleteObject(color_bmp.into());
            let _ = DeleteObject(mask_bmp.into());
            icon
        }
    }

    fn rebuild_icons(state: &mut SubclassState, light: bool) {
        unsafe {
            if !state.icon_prev.0.is_null() {
                let _ = DestroyIcon(state.icon_prev);
            }
            if !state.icon_play.0.is_null() {
                let _ = DestroyIcon(state.icon_play);
            }
            if !state.icon_pause.0.is_null() {
                let _ = DestroyIcon(state.icon_pause);
            }
            if !state.icon_next.0.is_null() {
                let _ = DestroyIcon(state.icon_next);
            }
        }
        state.light_taskbar = light;
        state.icon_prev = make_icon("prev", light);
        state.icon_play = make_icon("play", light);
        state.icon_pause = make_icon("pause", light);
        state.icon_next = make_icon("next", light);
    }

    fn write_tip(dst: &mut [u16; 260], text: &str) {
        let mut i = 0;
        for u in text.encode_utf16() {
            if i >= 259 {
                break;
            }
            dst[i] = u;
            i += 1;
        }
        dst[i] = 0;
    }

    fn make_button(id: u32, icon: HICON, tip: &str) -> THUMBBUTTON {
        let mut btn = THUMBBUTTON {
            dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
            iId: id,
            iBitmap: 0,
            hIcon: icon,
            szTip: [0u16; 260],
            dwFlags: THBF_ENABLED,
        };
        write_tip(&mut btn.szTip, tip);
        btn
    }

    fn ensure_taskbar(state: &mut SubclassState) {
        if state.taskbar.is_some() {
            return;
        }
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            if let Ok(tbl) = CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER) {
                if tbl.HrInit().is_ok() {
                    state.taskbar = Some(tbl);
                }
            }
        }
    }

    fn add_or_update_buttons(hwnd: HWND, state: &mut SubclassState) {
        ensure_taskbar(state);
        let Some(ref tbl) = state.taskbar else {
            return;
        };
        let play_icon = if state.is_playing {
            state.icon_pause
        } else {
            state.icon_play
        };
        let play_tip = if state.is_playing {
            "Пауза"
        } else {
            "Воспроизвести"
        };
        let btns = [
            make_button(ID_PREV, state.icon_prev, "Предыдущий трек"),
            make_button(ID_PLAY_PAUSE, play_icon, play_tip),
            make_button(ID_NEXT, state.icon_next, "Следующий трек"),
        ];
        unsafe {
            if !state.buttons_added {
                if tbl.ThumbBarAddButtons(hwnd, &btns).is_ok() {
                    state.buttons_added = true;
                }
            } else {
                let _ = tbl.ThumbBarUpdateButtons(hwnd, &btns);
            }
        }
    }

    unsafe extern "system" fn subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _uid_subclass: usize,
        dw_ref_data: usize,
    ) -> LRESULT {
        let state = &mut *(dw_ref_data as *mut SubclassState);
        if msg == state.taskbar_msg && state.taskbar_msg != 0 {
            add_or_update_buttons(hwnd, state);
            return LRESULT(0);
        }
        if msg == WM_THUMBAR_STATE {
            state.is_playing = wparam.0 != 0;
            add_or_update_buttons(hwnd, state);
            return LRESULT(0);
        }
        if msg == WM_SETTINGCHANGE {
            let light = is_light_taskbar();
            if light != state.light_taskbar {
                rebuild_icons(state, light);
                add_or_update_buttons(hwnd, state);
            }
        }
        if msg == WM_COMMAND {
            let hi = ((wparam.0 >> 16) & 0xFFFF) as u32;
            let lo = (wparam.0 & 0xFFFF) as u32;
            if hi == THBN_CLICKED {
                match lo {
                    ID_PREV => {
                        let _ = state.app.emit("media:command", "prev");
                        return LRESULT(0);
                    }
                    ID_PLAY_PAUSE => {
                        let _ = state.app.emit("media:command", "playPause");
                        return LRESULT(0);
                    }
                    ID_NEXT => {
                        let _ = state.app.emit("media:command", "next");
                        return LRESULT(0);
                    }
                    _ => {}
                }
            }
        }
        if msg == WM_NCDESTROY {
            let _ = RemoveWindowSubclass(hwnd, Some(subclass_proc), SUBCLASS_ID);
            drop(Box::from_raw(dw_ref_data as *mut SubclassState));
            return DefSubclassProc(hwnd, msg, wparam, lparam);
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    pub fn init(mgr: &ThumbarManager, app: &AppHandle, win: &WebviewWindow) {
        let Ok(raw_hwnd) = win.hwnd() else {
            return;
        };
        let hwnd = HWND(raw_hwnd.0);
        let msg_name: Vec<u16> = "TaskbarButtonCreated\0".encode_utf16().collect();
        let taskbar_msg = unsafe { RegisterWindowMessageW(PCWSTR(msg_name.as_ptr())) };

        let light = is_light_taskbar();
        let state = Box::new(SubclassState {
            app: app.clone(),
            taskbar_msg,
            taskbar: None,
            buttons_added: false,
            is_playing: false,
            light_taskbar: light,
            icon_prev: make_icon("prev", light),
            icon_play: make_icon("play", light),
            icon_pause: make_icon("pause", light),
            icon_next: make_icon("next", light),
        });
        let raw_ptr = Box::into_raw(state);
        let ok = unsafe { SetWindowSubclass(hwnd, Some(subclass_proc), SUBCLASS_ID, raw_ptr as usize) };
        if !ok.as_bool() {
            unsafe {
                drop(Box::from_raw(raw_ptr));
            }
            return;
        }
        if let Ok(mut g) = mgr.hwnd_raw.lock() {
            *g = Some(hwnd.0 as isize);
        }
        // Trigger button registration in case TaskbarButtonCreated already fired
        if taskbar_msg != 0 {
            unsafe {
                let _ = PostMessageW(Some(hwnd), taskbar_msg, WPARAM(0), LPARAM(0));
            }
        }
    }

    pub fn update_playing(mgr: &ThumbarManager, is_playing: bool) {
        let Some(raw) = mgr.hwnd_raw.lock().ok().and_then(|g| *g) else {
            return;
        };
        let hwnd = HWND(raw as *mut c_void);
        unsafe {
            let _ = PostMessageW(
                Some(hwnd),
                WM_THUMBAR_STATE,
                WPARAM(usize::from(is_playing)),
                LPARAM(0),
            );
        }
    }
}
