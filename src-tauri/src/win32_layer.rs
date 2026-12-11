use std::sync::atomic::{AtomicBool, AtomicI32, AtomicIsize, AtomicU8, Ordering};
use tauri::{LogicalSize, PhysicalPosition, PhysicalSize, WebviewWindow};

pub const LAYER_DESKTOP: u8 = 0;
pub const LAYER_NORMAL: u8 = 1;
pub const LAYER_TOPMOST: u8 = 2;
pub const MINI_LOGICAL_HEIGHT: f64 = 88.0;

static CURRENT_LAYER: AtomicU8 = AtomicU8::new(LAYER_DESKTOP);
static IS_LOCKED: AtomicBool = AtomicBool::new(false);
static IS_PASSTHROUGH: AtomicBool = AtomicBool::new(false);
static IS_MINI: AtomicBool = AtomicBool::new(false);
static CURRENT_IGNORE_CURSOR: AtomicBool = AtomicBool::new(false);
static INTENTIONALLY_HIDDEN: AtomicBool = AtomicBool::new(false);
static TEMP_RAISED: AtomicBool = AtomicBool::new(false);
static MAIN_HWND: AtomicIsize = AtomicIsize::new(0);
static WIN_EVENT_HOOK: AtomicIsize = AtomicIsize::new(0);

// Lock button rect in physical window-relative pixels
static LOCK_BTN_X: AtomicI32 = AtomicI32::new(0);
static LOCK_BTN_Y: AtomicI32 = AtomicI32::new(0);
static LOCK_BTN_W: AtomicI32 = AtomicI32::new(0);
static LOCK_BTN_H: AtomicI32 = AtomicI32::new(0);

pub fn layer_str_to_u8(layer: &str) -> u8 {
    match layer {
        "normal" => LAYER_NORMAL,
        "topmost" => LAYER_TOPMOST,
        _ => LAYER_DESKTOP,
    }
}

pub fn set_intentionally_hidden(hidden: bool) {
    INTENTIONALLY_HIDDEN.store(hidden, Ordering::SeqCst);
}

pub fn update_lock_button_rect(window: &WebviewWindow, x: f64, y: f64, width: f64, height: f64) {
    let scale = window.scale_factor().unwrap_or(1.0);
    LOCK_BTN_X.store((x * scale).round() as i32, Ordering::Relaxed);
    LOCK_BTN_Y.store((y * scale).round() as i32, Ordering::Relaxed);
    LOCK_BTN_W.store((width * scale).round() as i32, Ordering::Relaxed);
    LOCK_BTN_H.store((height * scale).round() as i32, Ordering::Relaxed);
}

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MonitorFromRect, MonitorFromWindow, MONITORINFO,
        MONITOR_DEFAULTTOPRIMARY, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
    use windows::Win32::UI::Shell::{
        DefSubclassProc, FileOpenDialog, IFileOpenDialog, RemoveWindowSubclass, SetWindowSubclass,
        FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, FindWindowW, GetClassNameW, GetCursorPos, GetWindow,
        GetWindowLongPtrW, GetWindowRect, IsWindow, KillTimer, SetForegroundWindow, SetTimer,
        SetWindowLongPtrW, SetWindowPos, ShowWindow, EVENT_SYSTEM_FOREGROUND, GWL_EXSTYLE,
        GW_HWNDPREV, HWND_BOTTOM, HWND_NOTOPMOST, HWND_TOP, HWND_TOPMOST, SC_MINIMIZE,
        SET_WINDOW_POS_FLAGS, SIZE_MINIMIZED, SWP_FRAMECHANGED, SWP_HIDEWINDOW, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_RESTORE, WINDOWPOS,
        WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_DISPLAYCHANGE, WM_EXITSIZEMOVE,
        WM_NCDESTROY, WM_SIZE, WM_SYSCOMMAND, WM_TIMER, WM_WINDOWPOSCHANGING, WS_EX_APPWINDOW,
        WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    };

    const SUBCLASS_ID: usize = 0x444F4401;
    const LOCK_HITTEST_TIMER_ID: usize = 0x444F4402;
    const DESKTOP_Z_GUARD_TIMER_ID: usize = 0x444F4403;

    fn get_hwnd(window: &WebviewWindow) -> Option<HWND> {
        window.hwnd().ok().map(|h| HWND(h.0 as *mut core::ffi::c_void))
    }

    unsafe extern "system" fn enum_find_defview_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if let Ok(defview) = FindWindowExW(hwnd, HWND::default(), w!("SHELLDLL_DefView"), PCWSTR::null()) {
            if !defview.0.is_null() {
                *(lparam.0 as *mut isize) = hwnd.0 as isize;
                return BOOL(0); // stop enumerating
            }
        }
        BOOL(1)
    }

    /// Finds the top-level desktop shell window (`WorkerW` or `Progman`) that hosts `SHELLDLL_DefView`.
    unsafe fn find_desktop_shell_hwnd() -> Option<HWND> {
        if let Ok(progman) = FindWindowW(w!("Progman"), PCWSTR::null()) {
            if !progman.0.is_null() {
                if let Ok(defview) =
                    FindWindowExW(progman, HWND::default(), w!("SHELLDLL_DefView"), PCWSTR::null())
                {
                    if !defview.0.is_null() {
                        return Some(progman);
                    }
                }
            }
        }
        let mut found: isize = 0;
        let _ = EnumWindows(Some(enum_find_defview_proc), LPARAM(&mut found as *mut isize as isize));
        if found != 0 {
            Some(HWND(found as *mut core::ffi::c_void))
        } else {
            None
        }
    }

    /// Computes the exact Z-order `hwndInsertAfter` that keeps Dod STRICTLY ABOVE the desktop shell
    /// (`WorkerW` / `Progman` — even after Win+D / "Show Desktop" raises it!) while staying BELOW
    /// all normal non-topmost application windows.
    unsafe fn compute_desktop_insert_after(dod_hwnd: HWND) -> HWND {
        let Some(shell_hwnd) = find_desktop_shell_hwnd() else {
            return HWND_BOTTOM;
        };
        let mut cur = shell_hwnd;
        // Walk upward from desktop shell to find the first non-topmost window right above it (excluding Dod itself)
        for _ in 0..64 {
            match GetWindow(cur, GW_HWNDPREV) {
                Ok(prev) if !prev.0.is_null() => {
                    if prev == dod_hwnd {
                        cur = prev;
                        continue;
                    }
                    let ex = GetWindowLongPtrW(prev, GWL_EXSTYLE) as u32;
                    if (ex & WS_EX_TOPMOST.0) != 0 {
                        // Reached the topmost band -> desktop shell is currently at the top of normal windows (Show Desktop active!)
                        return HWND_TOP;
                    }
                    return prev;
                }
                _ => {
                    // Desktop shell is at the very top of Z-order (Show Desktop active!)
                    return HWND_TOP;
                }
            }
        }
        HWND_TOP
    }

    /// Places Dod strictly above the desktop wallpaper/icons and beneath active work apps.
    unsafe fn place_on_desktop_layer(hwnd: HWND) {
        if INTENTIONALLY_HIDDEN.load(Ordering::Relaxed) || TEMP_RAISED.load(Ordering::Relaxed) {
            return;
        }
        let insert_after = compute_desktop_insert_after(hwnd);
        let _ = SetWindowPos(
            hwnd,
            insert_after,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }

    unsafe fn is_desktop_shell_class(hwnd: HWND) -> bool {
        if hwnd.0.is_null() {
            return false;
        }
        let mut buf = [0u16; 64];
        let len = GetClassNameW(hwnd, &mut buf);
        if len <= 0 {
            return false;
        }
        let name = String::from_utf16_lossy(&buf[..len as usize]);
        name == "WorkerW" || name == "Progman" || name == "Shell_TrayWnd"
    }

    /// Event hook fired whenever foreground window changes (catches Win+D & far-right "Show Desktop" click!)
    unsafe extern "system" fn foreground_event_proc(
        _hook: HWINEVENTHOOK,
        _event: u32,
        fg_hwnd: HWND,
        _id_object: i32,
        _id_child: i32,
        _event_thread: u32,
        _event_time: u32,
    ) {
        if CURRENT_LAYER.load(Ordering::Relaxed) != LAYER_DESKTOP
            || INTENTIONALLY_HIDDEN.load(Ordering::Relaxed)
        {
            return;
        }
        let raw_dod = MAIN_HWND.load(Ordering::Relaxed);
        if raw_dod == 0 {
            return;
        }
        let dod_hwnd = HWND(raw_dod as *mut core::ffi::c_void);
        if !IsWindow(dod_hwnd).as_bool() || fg_hwnd == dod_hwnd {
            return;
        }
        if is_desktop_shell_class(fg_hwnd) {
            // User clicked "Show Desktop" or pressed Win+D -> keep Dod visibly on top of the desktop!
            TEMP_RAISED.store(false, Ordering::SeqCst);
            let _ = ShowWindow(dod_hwnd, SW_RESTORE);
            place_on_desktop_layer(dod_hwnd);
            // Schedule one short follow-up tick (120ms) because Explorer finishes raising WorkerW asynchronously
            SetTimer(dod_hwnd, DESKTOP_Z_GUARD_TIMER_ID, 120, None);
        }
    }

    unsafe fn set_hwnd_click_through(hwnd: HWND, ignore: bool) {
        let prev = CURRENT_IGNORE_CURSOR.swap(ignore, Ordering::SeqCst);
        if prev == ignore {
            return;
        }
        let mut ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if ignore {
            ex_style |= (WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0) as isize;
        } else {
            ex_style &= !(WS_EX_TRANSPARENT.0 as isize);
        }
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);
        let _ = SetWindowPos(
            hwnd,
            HWND::default(),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }

    unsafe fn is_cursor_over_lock_button(hwnd: HWND) -> bool {
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_err() {
            return false;
        }
        let mut wr = RECT::default();
        if GetWindowRect(hwnd, &mut wr).is_err() {
            return false;
        }
        let bw = LOCK_BTN_W.load(Ordering::Relaxed);
        let bh = LOCK_BTN_H.load(Ordering::Relaxed);
        if bw <= 0 || bh <= 0 {
            let pad = 44;
            return pt.x >= wr.right - pad - 44
                && pt.x <= wr.right
                && pt.y >= wr.top
                && pt.y <= wr.top + pad;
        }
        let bx = wr.left + LOCK_BTN_X.load(Ordering::Relaxed);
        let by = wr.top + LOCK_BTN_Y.load(Ordering::Relaxed);
        let pad = 6;
        pt.x >= bx - pad && pt.x <= bx + bw + pad && pt.y >= by - pad && pt.y <= by + bh + pad
    }

    unsafe extern "system" fn dod_subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _uid_subclass: usize,
        _dw_ref_data: usize,
    ) -> LRESULT {
        match msg {
            WM_TIMER => {
                if wparam.0 == LOCK_HITTEST_TIMER_ID {
                    if IS_PASSTHROUGH.load(Ordering::Relaxed) {
                        let over_lock = is_cursor_over_lock_button(hwnd);
                        set_hwnd_click_through(hwnd, !over_lock);
                    } else {
                        let _ = KillTimer(hwnd, LOCK_HITTEST_TIMER_ID);
                        set_hwnd_click_through(hwnd, false);
                    }
                    return LRESULT(0);
                }
                if wparam.0 == DESKTOP_Z_GUARD_TIMER_ID {
                    let _ = KillTimer(hwnd, DESKTOP_Z_GUARD_TIMER_ID);
                    if CURRENT_LAYER.load(Ordering::Relaxed) == LAYER_DESKTOP
                        && !INTENTIONALLY_HIDDEN.load(Ordering::Relaxed)
                        && !TEMP_RAISED.load(Ordering::Relaxed)
                    {
                        let _ = ShowWindow(hwnd, SW_RESTORE);
                        place_on_desktop_layer(hwnd);
                    }
                    return LRESULT(0);
                }
            }
            WM_WINDOWPOSCHANGING => {
                if CURRENT_LAYER.load(Ordering::Relaxed) == LAYER_DESKTOP
                    && !TEMP_RAISED.load(Ordering::Relaxed)
                    && lparam.0 != 0
                {
                    let wp = &mut *(lparam.0 as *mut WINDOWPOS);
                    // Place strictly above desktop shell (never behind raised WorkerW!) and below normal apps
                    wp.hwndInsertAfter = compute_desktop_insert_after(hwnd);
                    wp.flags = SET_WINDOW_POS_FLAGS(wp.flags.0 & !SWP_NOZORDER.0);
                    if !INTENTIONALLY_HIDDEN.load(Ordering::Relaxed) {
                        wp.flags = SET_WINDOW_POS_FLAGS(wp.flags.0 & !SWP_HIDEWINDOW.0);
                    }
                }
            }
            WM_SYSCOMMAND => {
                if CURRENT_LAYER.load(Ordering::Relaxed) == LAYER_DESKTOP {
                    let cmd = (wparam.0 & 0xFFF0) as u32;
                    if cmd == SC_MINIMIZE {
                        return LRESULT(0);
                    }
                }
            }
            WM_SIZE => {
                if CURRENT_LAYER.load(Ordering::Relaxed) == LAYER_DESKTOP
                    && wparam.0 == SIZE_MINIMIZED as usize
                    && !INTENTIONALLY_HIDDEN.load(Ordering::Relaxed)
                {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                    place_on_desktop_layer(hwnd);
                }
            }
            WM_EXITSIZEMOVE | WM_DISPLAYCHANGE => {
                clamp_hwnd_to_monitor(hwnd);
            }
            WM_NCDESTROY => {
                let _ = KillTimer(hwnd, LOCK_HITTEST_TIMER_ID);
                let _ = KillTimer(hwnd, DESKTOP_Z_GUARD_TIMER_ID);
                let hook_raw = WIN_EVENT_HOOK.swap(0, Ordering::SeqCst);
                if hook_raw != 0 {
                    let _ = UnhookWinEvent(HWINEVENTHOOK(hook_raw as *mut core::ffi::c_void));
                }
                let _ = RemoveWindowSubclass(hwnd, Some(dod_subclass_proc), SUBCLASS_ID);
            }
            _ => {}
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    pub fn install_subclass(window: &WebviewWindow) {
        if let Some(hwnd) = get_hwnd(window) {
            MAIN_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
            unsafe {
                let _ = SetWindowSubclass(hwnd, Some(dod_subclass_proc), SUBCLASS_ID, 0);
                if WIN_EVENT_HOOK.load(Ordering::Relaxed) == 0 {
                    let hook = SetWinEventHook(
                        EVENT_SYSTEM_FOREGROUND,
                        EVENT_SYSTEM_FOREGROUND,
                        None,
                        Some(foreground_event_proc),
                        0,
                        0,
                        WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
                    );
                    if !hook.0.is_null() {
                        WIN_EVENT_HOOK.store(hook.0 as isize, Ordering::SeqCst);
                    }
                }
            }
        }
    }

    pub fn apply_layer(window: &WebviewWindow, layer: &str) {
        let mode = layer_str_to_u8(layer);
        CURRENT_LAYER.store(mode, Ordering::SeqCst);
        TEMP_RAISED.store(false, Ordering::SeqCst);

        if let Some(hwnd) = get_hwnd(window) {
            unsafe {
                let mut ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                match mode {
                    LAYER_DESKTOP => {
                        ex_style |= WS_EX_TOOLWINDOW.0 as isize;
                        ex_style &= !(WS_EX_APPWINDOW.0 as isize);
                        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);
                        let _ = window.set_always_on_top(false);
                        let _ = window.set_skip_taskbar(true);
                        let insert_after = compute_desktop_insert_after(hwnd);
                        let _ = SetWindowPos(
                            hwnd,
                            insert_after,
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                        );
                    }
                    LAYER_NORMAL => {
                        ex_style &= !(WS_EX_TOOLWINDOW.0 as isize);
                        ex_style |= WS_EX_APPWINDOW.0 as isize;
                        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);
                        let _ = window.set_always_on_top(false);
                        let _ = window.set_skip_taskbar(false);
                        let _ = SetWindowPos(
                            hwnd,
                            HWND_NOTOPMOST,
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_FRAMECHANGED,
                        );
                    }
                    LAYER_TOPMOST => {
                        ex_style |= WS_EX_TOOLWINDOW.0 as isize;
                        ex_style &= !(WS_EX_APPWINDOW.0 as isize);
                        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);
                        let _ = window.set_skip_taskbar(true);
                        let _ = window.set_always_on_top(true);
                        let _ = SetWindowPos(
                            hwnd,
                            HWND_TOPMOST,
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_FRAMECHANGED,
                        );
                    }
                    _ => {}
                }
            }
        }
    }

    pub fn apply_locked(window: &WebviewWindow, locked: bool) {
        IS_LOCKED.store(locked, Ordering::SeqCst);
        let _ = window.set_resizable(!locked);
    }

    pub fn apply_passthrough(window: &WebviewWindow, enabled: bool) {
        IS_PASSTHROUGH.store(enabled, Ordering::SeqCst);
        if let Some(hwnd) = get_hwnd(window) {
            unsafe {
                if enabled {
                    clamp_hwnd_to_monitor(hwnd);
                    CURRENT_IGNORE_CURSOR.store(false, Ordering::SeqCst);
                    let over_lock = is_cursor_over_lock_button(hwnd);
                    set_hwnd_click_through(hwnd, !over_lock);
                    SetTimer(hwnd, LOCK_HITTEST_TIMER_ID, 30, None);
                } else {
                    let _ = KillTimer(hwnd, LOCK_HITTEST_TIMER_ID);
                    CURRENT_IGNORE_CURSOR.store(true, Ordering::SeqCst);
                    set_hwnd_click_through(hwnd, false);
                }
            }
        }
    }

    unsafe fn clamp_hwnd_to_monitor(hwnd: HWND) {
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return;
        }
        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(hmon, &mut mi).as_bool() {
            return;
        }
        let work = mi.rcWork;
        let min_h = if IS_MINI.load(Ordering::Relaxed) { 78 } else { 220 };
        let work_w = (work.right - work.left).max(260);
        let work_h = (work.bottom - work.top).max(min_h);

        let w = (rect.right - rect.left).clamp(260, work_w);
        let h = (rect.bottom - rect.top).clamp(min_h, work_h);
        let x = rect.left.clamp(work.left, work.right - w);
        let y = rect.top.clamp(work.top, work.bottom - h);

        if x != rect.left
            || y != rect.top
            || w != (rect.right - rect.left)
            || h != (rect.bottom - rect.top)
        {
            let _ = SetWindowPos(
                hwnd,
                HWND::default(),
                x,
                y,
                w,
                h,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    }

    pub fn apply_mini_mode(
        window: &WebviewWindow,
        mini: bool,
        restore_height: Option<u32>,
    ) -> (i32, i32, u32, u32) {
        IS_MINI.store(mini, Ordering::SeqCst);
        let scale = window.scale_factor().unwrap_or(1.0);
        let pos = window.outer_position().unwrap_or(PhysicalPosition::new(100, 80));
        let size = window.outer_size().unwrap_or(PhysicalSize::new(
            (320.0 * scale).round() as u32,
            (440.0 * scale).round() as u32,
        ));

        if mini {
            let _ = window.set_min_size(Some(LogicalSize::new(260.0, MINI_LOGICAL_HEIGHT)));
            let target_h = (MINI_LOGICAL_HEIGHT * scale).round() as u32;
            let _ = window.set_size(PhysicalSize::new(size.width, target_h));
        } else {
            let _ = window.set_min_size(Some(LogicalSize::new(260.0, 220.0)));
            let min_phys_h = (220.0 * scale).round() as u32;
            let default_phys_h = (440.0 * scale).round() as u32;
            let target_h = restore_height.unwrap_or(default_phys_h).max(min_phys_h);
            let _ = window.set_size(PhysicalSize::new(size.width, target_h));
        }

        if let Some(hwnd) = get_hwnd(window) {
            unsafe {
                clamp_hwnd_to_monitor(hwnd);
            }
        }

        let new_pos = window.outer_position().unwrap_or(pos);
        let new_size = window.outer_size().unwrap_or(size);
        (new_pos.x, new_pos.y, new_size.width, new_size.height)
    }

    pub fn restore_and_clamp_bounds(
        window: &WebviewWindow,
        saved_x: Option<i32>,
        saved_y: Option<i32>,
        saved_w: u32,
        saved_h: u32,
        is_mini: bool,
    ) -> (i32, i32, u32, u32) {
        IS_MINI.store(is_mini, Ordering::SeqCst);
        let scale = window.scale_factor().unwrap_or(1.0);
        let min_logical_h = if is_mini { MINI_LOGICAL_HEIGHT } else { 220.0 };
        let _ = window.set_min_size(Some(LogicalSize::new(260.0, min_logical_h)));
        let min_w = (260.0 * scale).round() as i32;
        let min_h = (min_logical_h * scale).round() as i32;

        let (init_w, init_h) = if is_mini {
            let w = if saved_x.is_some() {
                saved_w as i32
            } else {
                (saved_w as f64 * scale).round() as i32
            };
            (w, (MINI_LOGICAL_HEIGHT * scale).round() as i32)
        } else if saved_x.is_some() && saved_y.is_some() {
            (saved_w as i32, saved_h as i32)
        } else {
            (
                (saved_w as f64 * scale).round() as i32,
                (saved_h as f64 * scale).round() as i32,
            )
        };

        unsafe {
            let hmon = if let (Some(x), Some(y)) = (saved_x, saved_y) {
                let target_rect = RECT {
                    left: x,
                    top: y,
                    right: x + init_w,
                    bottom: y + init_h,
                };
                MonitorFromRect(&target_rect, MONITOR_DEFAULTTONEAREST)
            } else {
                MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY)
            };

            let mut mi = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };

            let (x, y, w, h) = if GetMonitorInfoW(hmon, &mut mi).as_bool() {
                let work = mi.rcWork;
                let work_w = (work.right - work.left).max(min_w);
                let work_h = (work.bottom - work.top).max(min_h);
                let w = init_w.clamp(min_w, work_w);
                let h = init_h.clamp(min_h, work_h);
                let margin = (24.0 * scale).round() as i32;

                let raw_x = saved_x.unwrap_or(work.right - w - margin);
                let raw_y = saved_y.unwrap_or(work.top + margin);

                let clamped_x = raw_x.clamp(work.left, (work.right - w).max(work.left));
                let clamped_y = raw_y.clamp(work.top, (work.bottom - h).max(work.top));
                (clamped_x, clamped_y, w as u32, h as u32)
            } else {
                (
                    saved_x.unwrap_or(100),
                    saved_y.unwrap_or(80),
                    init_w.max(min_w) as u32,
                    init_h.max(min_h) as u32,
                )
            };

            let _ = window.set_size(PhysicalSize::new(w, h));
            let _ = window.set_position(PhysicalPosition::new(x, y));
            (x, y, w, h)
        }
    }

    pub fn clamp_current_bounds(window: &WebviewWindow) -> (i32, i32, u32, u32) {
        let pos = window.outer_position().unwrap_or(PhysicalPosition::new(100, 80));
        let size = window.outer_size().unwrap_or(PhysicalSize::new(320, 440));
        let mini = IS_MINI.load(Ordering::Relaxed);
        restore_and_clamp_bounds(window, Some(pos.x), Some(pos.y), size.width, size.height, mini)
    }

    /// Reliably surfaces Dod above desktop / other apps (used by Tray click, "显示主面板", and Alt+N).
    pub fn bring_to_front_visible(window: &WebviewWindow) {
        set_intentionally_hidden(false);
        if CURRENT_LAYER.load(Ordering::Relaxed) == LAYER_DESKTOP {
            TEMP_RAISED.store(true, Ordering::SeqCst);
        }
        let _ = window.show();
        let _ = window.unminimize();
        if let Some(hwnd) = get_hwnd(window) {
            unsafe {
                let _ = ShowWindow(hwnd, SW_RESTORE);
                clamp_hwnd_to_monitor(hwnd);
                let insert_after = if CURRENT_LAYER.load(Ordering::Relaxed) == LAYER_TOPMOST {
                    HWND_TOPMOST
                } else {
                    HWND_TOP
                };
                let _ = SetWindowPos(
                    hwnd,
                    insert_after,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
                );
                let _ = SetForegroundWindow(hwnd);
            }
        }
        let _ = window.set_focus();
    }

    pub fn bring_to_focus_for_quick_add(window: &WebviewWindow) {
        bring_to_front_visible(window);
    }

    pub fn settle_back_to_desktop_if_needed(window: &WebviewWindow) {
        if CURRENT_LAYER.load(Ordering::Relaxed) == LAYER_DESKTOP
            && TEMP_RAISED.swap(false, Ordering::SeqCst)
        {
            if let Some(hwnd) = get_hwnd(window) {
                unsafe {
                    place_on_desktop_layer(hwnd);
                }
            }
        }
    }

    /// Native Windows modern folder picker using COM IFileOpenDialog (FOS_PICKFOLDERS)
    pub fn pick_folder_dialog(
        owner: Option<&WebviewWindow>,
        title: &str,
    ) -> Result<Option<String>, String> {
        let owner_hwnd = owner.and_then(get_hwnd).unwrap_or_default();
        let title_wide: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();

        unsafe {
            let hr_init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let should_uninit = hr_init.is_ok();

            let result = (|| -> Result<Option<String>, String> {
                let dialog: IFileOpenDialog =
                    CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
                        .map_err(|e| format!("无法初始化文件夹选择框: {e}"))?;

                let opts = dialog
                    .GetOptions()
                    .map_err(|e| format!("获取对话框选项失败: {e}"))?;
                dialog
                    .SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)
                    .map_err(|e| format!("设置目录选择模式失败: {e}"))?;
                let _ = dialog.SetTitle(PCWSTR(title_wide.as_ptr()));

                if dialog.Show(owner_hwnd).is_err() {
                    return Ok(None);
                }

                let item = dialog
                    .GetResult()
                    .map_err(|e| format!("获取选中目录失败: {e}"))?;
                let pwstr = item
                    .GetDisplayName(SIGDN_FILESYSPATH)
                    .map_err(|e| format!("读取目录路径失败: {e}"))?;

                let path_str = pwstr.to_string().map_err(|e| format!("路径解码失败: {e}"))?;
                CoTaskMemFree(Some(pwstr.0 as *const core::ffi::c_void));
                Ok(Some(path_str))
            })();

            if should_uninit {
                CoUninitialize();
            }
            result
        }
    }

    pub fn open_in_explorer(data_file: &str) -> Result<(), String> {
        let path = std::path::Path::new(data_file);
        if path.exists() {
            std::process::Command::new("explorer.exe")
                .arg(format!("/select,{}", data_file))
                .spawn()
                .map_err(|e| format!("打开资源管理器失败: {e}"))?;
        } else if let Some(parent) = path.parent() {
            std::process::Command::new("explorer.exe")
                .arg(parent)
                .spawn()
                .map_err(|e| format!("打开目录失败: {e}"))?;
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub fn install_subclass(_window: &WebviewWindow) {}
    pub fn apply_layer(window: &WebviewWindow, layer: &str) {
        CURRENT_LAYER.store(layer_str_to_u8(layer), Ordering::SeqCst);
        let _ = window.set_always_on_top(layer == "topmost");
    }
    pub fn apply_locked(window: &WebviewWindow, locked: bool) {
        IS_LOCKED.store(locked, Ordering::SeqCst);
        let _ = window.set_resizable(!locked);
    }
    pub fn apply_passthrough(window: &WebviewWindow, enabled: bool) {
        IS_PASSTHROUGH.store(enabled, Ordering::SeqCst);
        let _ = window.set_ignore_cursor_events(enabled);
    }
    pub fn apply_mini_mode(
        window: &WebviewWindow,
        mini: bool,
        restore_height: Option<u32>,
    ) -> (i32, i32, u32, u32) {
        IS_MINI.store(mini, Ordering::SeqCst);
        let pos = window.outer_position().unwrap_or(PhysicalPosition::new(100, 80));
        let size = window.outer_size().unwrap_or(PhysicalSize::new(320, 440));
        (pos.x, pos.y, size.width, restore_height.unwrap_or(size.height))
    }
    pub fn restore_and_clamp_bounds(
        _window: &WebviewWindow,
        saved_x: Option<i32>,
        saved_y: Option<i32>,
        saved_w: u32,
        saved_h: u32,
        _is_mini: bool,
    ) -> (i32, i32, u32, u32) {
        (saved_x.unwrap_or(100), saved_y.unwrap_or(80), saved_w, saved_h)
    }
    pub fn clamp_current_bounds(window: &WebviewWindow) -> (i32, i32, u32, u32) {
        let pos = window.outer_position().unwrap_or(PhysicalPosition::new(100, 80));
        let size = window.outer_size().unwrap_or(PhysicalSize::new(320, 440));
        (pos.x, pos.y, size.width, size.height)
    }
    pub fn bring_to_front_visible(window: &WebviewWindow) {
        let _ = window.show();
        let _ = window.set_focus();
    }
    pub fn bring_to_focus_for_quick_add(window: &WebviewWindow) {
        bring_to_front_visible(window);
    }
    pub fn settle_back_to_desktop_if_needed(_window: &WebviewWindow) {}
    pub fn pick_folder_dialog(
        _owner: Option<&WebviewWindow>,
        _title: &str,
    ) -> Result<Option<String>, String> {
        Ok(None)
    }
    pub fn open_in_explorer(_data_file: &str) -> Result<(), String> {
        Ok(())
    }
}

pub use imp::*;
