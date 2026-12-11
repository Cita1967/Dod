mod storage;
mod sync;
mod win32_layer;

use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use storage::{
    get_storage_info, load_data, reset_data_dir, save_data_atomic, switch_data_dir,
    target_dir_has_data, AppData, StorageInfo, WebDavConfig,
};
use sync::{SyncRuntime, SyncStatus};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WebviewWindow, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    pub quick_add: String,
    pub quick_add_ok: bool,
    pub quick_add_error: Option<String>,
    pub unlock: String,
    pub unlock_ok: bool,
    pub unlock_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickFolderResult {
    pub path: String,
    pub has_existing_data: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwitchStorageResult {
    pub data: AppData,
    pub storage: StorageInfo,
}

pub(crate) struct SharedState {
    pub(crate) data: Mutex<AppData>,
    shortcuts: Mutex<ShortcutStatus>,
    tray_autostart: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
}

fn register_configured_shortcuts(
    app: &AppHandle,
    quick_add_str: &str,
    unlock_str: &str,
) -> ShortcutStatus {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let mut status = ShortcutStatus {
        quick_add: quick_add_str.to_string(),
        quick_add_ok: false,
        quick_add_error: None,
        unlock: unlock_str.to_string(),
        unlock_ok: false,
        unlock_error: None,
    };

    match quick_add_str.parse::<Shortcut>() {
        Ok(sc) => match gs.register(sc) {
            Ok(_) => status.quick_add_ok = true,
            Err(e) => {
                status.quick_add_error =
                    Some(format!("快捷键 {} 已被其他软件占用 ({})", quick_add_str, e))
            }
        },
        Err(e) => status.quick_add_error = Some(format!("无效快捷键格式: {}", e)),
    }

    match unlock_str.parse::<Shortcut>() {
        Ok(sc) => match gs.register(sc) {
            Ok(_) => status.unlock_ok = true,
            Err(e) => {
                status.unlock_error = Some(format!("快捷键 {} 已被占用 ({})", unlock_str, e))
            }
        },
        Err(e) => status.unlock_error = Some(format!("无效快捷键格式: {}", e)),
    }

    status
}

fn trigger_quick_add(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        // Exit lock/passthrough automatically so user can type immediately
        win32_layer::apply_passthrough(&window, false);
        win32_layer::apply_locked(&window, false);
        if let Some(shared) = app.try_state::<SharedState>() {
            if let Ok(mut data) = shared.data.lock() {
                if data.panel.is_passthrough || data.panel.is_locked {
                    data.panel.is_passthrough = false;
                    data.panel.is_locked = false;
                    let _ = save_data_atomic(&data);
                }
            }
        }
        win32_layer::bring_to_focus_for_quick_add(&window);
        let _ = window.emit("dod://quick-add", ());
    }
}

fn trigger_unlock_all(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        win32_layer::apply_passthrough(&window, false);
        win32_layer::apply_locked(&window, false);
        if let Some(shared) = app.try_state::<SharedState>() {
            if let Ok(mut data) = shared.data.lock() {
                data.panel.is_passthrough = false;
                data.panel.is_locked = false;
                let _ = save_data_atomic(&data);
            }
        }
        let _ = window.emit("dod://unlocked", ());
    }
}

#[tauri::command]
fn load_app_data(state: State<'_, SharedState>) -> Result<AppData, String> {
    let data = state.data.lock().map_err(|e| e.to_string())?;
    Ok(data.clone())
}

#[tauri::command]
fn save_app_data(
    state: State<'_, SharedState>,
    sync_rt: State<'_, SyncRuntime>,
    data: AppData,
) -> Result<(), String> {
    let mut guard = state.data.lock().map_err(|e| e.to_string())?;
    // Union-merge groups/tasks so items that just arrived via sync (and the frontend has not
    // rendered yet) are never dropped by a stale snapshot. WebDAV config is owned by the backend.
    let (groups, tasks) = sync::merge_incoming_save(&guard, &data);
    let content_changed = sync::content_differs(&guard.groups, &guard.tasks, &groups, &tasks);
    let webdav = guard.webdav.clone();
    let mut next = data;
    next.groups = groups;
    next.tasks = tasks;
    next.webdav = webdav;
    *guard = next;
    save_data_atomic(&guard)?;
    if content_changed {
        sync_rt.mark_dirty();
    }
    Ok(())
}

#[tauri::command]
fn get_sync_status(sync_rt: State<'_, SyncRuntime>) -> Result<SyncStatus, String> {
    let s = sync_rt.status.lock().map_err(|e| e.to_string())?;
    Ok(s.clone())
}

#[tauri::command]
fn webdav_save_config(
    app: AppHandle,
    state: State<'_, SharedState>,
    sync_rt: State<'_, SyncRuntime>,
    config: WebDavConfig,
) -> Result<WebDavConfig, String> {
    let mut guard = state.data.lock().map_err(|e| e.to_string())?;
    let mut next = config;
    next.url = next.url.trim().to_string();
    next.username = next.username.trim().to_string();
    let same_account = guard.webdav.url == next.url && guard.webdav.username == next.username;
    next.last_sync_at = if same_account { guard.webdav.last_sync_at } else { None };
    guard.webdav = next.clone();
    save_data_atomic(&guard)?;
    if next.enabled {
        sync_rt.kick.store(true, Ordering::SeqCst);
    } else {
        let status = sync::initial_status(&next);
        if let Ok(mut s) = sync_rt.status.lock() {
            *s = status.clone();
        }
        let _ = app.emit("dod://sync-status", status);
    }
    Ok(next)
}

#[tauri::command]
async fn webdav_test(config: WebDavConfig) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || sync::test_connection(&config))
        .await
        .map_err(|e| format!("测试任务异常: {e}"))?
}

#[tauri::command]
async fn webdav_sync_now(app: AppHandle) -> Result<SyncStatus, String> {
    tauri::async_runtime::spawn_blocking(move || sync::perform_sync(&app))
        .await
        .map_err(|e| format!("同步任务异常: {e}"))?
}

#[tauri::command]
fn save_window_geometry(
    window: WebviewWindow,
    state: State<'_, SharedState>,
) -> Result<(i32, i32, u32, u32), String> {
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let mut guard = state.data.lock().map_err(|e| e.to_string())?;
    guard.panel.x = Some(pos.x);
    guard.panel.y = Some(pos.y);
    guard.panel.width = size.width;
    if !guard.panel.is_mini {
        guard.panel.height = size.height;
        guard.panel.expanded_height = Some(size.height);
    }
    save_data_atomic(&guard)?;
    Ok((pos.x, pos.y, size.width, size.height))
}

#[tauri::command]
fn set_mini_mode(
    window: WebviewWindow,
    state: State<'_, SharedState>,
    mini: bool,
) -> Result<(i32, i32, u32, u32), String> {
    let mut guard = state.data.lock().map_err(|e| e.to_string())?;
    if mini && !guard.panel.is_mini {
        if let Ok(cur_size) = window.outer_size() {
            guard.panel.expanded_height = Some(cur_size.height);
            guard.panel.height = cur_size.height;
        }
    }
    let restore_h = guard.panel.expanded_height.or(Some(guard.panel.height));
    let bounds = win32_layer::apply_mini_mode(&window, mini, restore_h);
    guard.panel.is_mini = mini;
    guard.panel.x = Some(bounds.0);
    guard.panel.y = Some(bounds.1);
    guard.panel.width = bounds.2;
    if !mini {
        guard.panel.height = bounds.3;
    }
    save_data_atomic(&guard)?;
    Ok(bounds)
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    win32_layer::set_intentionally_hidden(true);
    sync::flush_before_exit(&app);
    app.exit(0);
}

#[tauri::command]
fn set_window_layer(
    window: WebviewWindow,
    state: State<'_, SharedState>,
    layer: String,
) -> Result<(), String> {
    win32_layer::apply_layer(&window, &layer);
    let mut guard = state.data.lock().map_err(|e| e.to_string())?;
    guard.panel.layer = layer;
    save_data_atomic(&guard)
}

/// Unified one-click lock + mouse passthrough toggle (with clickable lock icon region)
#[tauri::command]
fn set_lock_passthrough(
    window: WebviewWindow,
    state: State<'_, SharedState>,
    enabled: bool,
) -> Result<(), String> {
    win32_layer::apply_locked(&window, enabled);
    win32_layer::apply_passthrough(&window, enabled);
    let mut guard = state.data.lock().map_err(|e| e.to_string())?;
    guard.panel.is_locked = enabled;
    guard.panel.is_passthrough = enabled;
    save_data_atomic(&guard)
}

#[tauri::command]
fn set_lock_button_rect(
    window: WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    win32_layer::update_lock_button_rect(&window, x, y, width, height);
    Ok(())
}

#[tauri::command]
fn hide_to_tray(window: WebviewWindow) -> Result<(), String> {
    win32_layer::set_intentionally_hidden(true);
    window.hide().map_err(|e| e.to_string())
}

#[tauri::command]
fn show_main_window(window: WebviewWindow) -> Result<(), String> {
    win32_layer::bring_to_front_visible(&window);
    Ok(())
}

#[tauri::command]
fn clamp_window_bounds(
    window: WebviewWindow,
    state: State<'_, SharedState>,
) -> Result<(i32, i32, u32, u32), String> {
    let bounds = win32_layer::clamp_current_bounds(&window);
    let mut guard = state.data.lock().map_err(|e| e.to_string())?;
    guard.panel.x = Some(bounds.0);
    guard.panel.y = Some(bounds.1);
    guard.panel.width = bounds.2;
    guard.panel.height = bounds.3;
    save_data_atomic(&guard)?;
    Ok(bounds)
}

#[tauri::command]
fn get_shortcut_status(state: State<'_, SharedState>) -> Result<ShortcutStatus, String> {
    let status = state.shortcuts.lock().map_err(|e| e.to_string())?;
    Ok(status.clone())
}

#[tauri::command]
fn update_shortcuts(
    app: AppHandle,
    state: State<'_, SharedState>,
    quick_add: String,
    unlock: String,
) -> Result<ShortcutStatus, String> {
    let status = register_configured_shortcuts(&app, &quick_add, &unlock);
    {
        let mut s_guard = state.shortcuts.lock().map_err(|e| e.to_string())?;
        *s_guard = status.clone();
    }
    {
        let mut d_guard = state.data.lock().map_err(|e| e.to_string())?;
        d_guard.shortcuts.quick_add = quick_add;
        d_guard.shortcuts.unlock = unlock;
        save_data_atomic(&d_guard)?;
    }
    Ok(status)
}

#[tauri::command]
fn get_autostart_enabled(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_autostart_enabled(
    app: AppHandle,
    state: State<'_, SharedState>,
    enabled: bool,
) -> Result<bool, String> {
    if enabled {
        app.autolaunch().enable().map_err(|e| e.to_string())?;
    } else {
        app.autolaunch().disable().map_err(|e| e.to_string())?;
    }
    let actual = app.autolaunch().is_enabled().unwrap_or(enabled);
    if let Ok(mut guard) = state.data.lock() {
        guard.panel.auto_start = actual;
        let _ = save_data_atomic(&guard);
    }
    if let Ok(tray_guard) = state.tray_autostart.lock() {
        if let Some(item) = tray_guard.as_ref() {
            let _ = item.set_checked(actual);
        }
    }
    Ok(actual)
}

#[tauri::command]
fn get_storage_info_cmd() -> StorageInfo {
    get_storage_info()
}

#[tauri::command]
async fn pick_data_folder(window: WebviewWindow) -> Result<Option<PickFolderResult>, String> {
    let win_clone = window.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        win32_layer::pick_folder_dialog(Some(&win_clone), "选择 Dod 数据保存目录")
    })
    .await
    .map_err(|e| format!("文件夹选择任务异常: {e}"))??;

    Ok(picked.map(|p| {
        let has_existing_data = target_dir_has_data(&p);
        PickFolderResult {
            path: p,
            has_existing_data,
        }
    }))
}

#[tauri::command]
fn change_data_dir(
    state: State<'_, SharedState>,
    new_dir: String,
    strategy: String,
) -> Result<SwitchStorageResult, String> {
    let mut guard = state.data.lock().map_err(|e| e.to_string())?;
    let (next_data, storage) = switch_data_dir(&new_dir, &strategy, &guard)?;
    *guard = next_data.clone();
    Ok(SwitchStorageResult {
        data: next_data,
        storage,
    })
}

#[tauri::command]
fn reset_data_dir_to_default(
    state: State<'_, SharedState>,
) -> Result<SwitchStorageResult, String> {
    let mut guard = state.data.lock().map_err(|e| e.to_string())?;
    let (next_data, storage) = reset_data_dir(&guard)?;
    *guard = next_data.clone();
    Ok(SwitchStorageResult {
        data: next_data,
        storage,
    })
}

#[tauri::command]
fn open_data_folder() -> Result<(), String> {
    let info = get_storage_info();
    win32_layer::open_in_explorer(&info.data_file_path)
}

pub fn run() {
    let initial_data = load_data();

    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let (qa_str, ul_str) = if let Some(shared) = app.try_state::<SharedState>() {
                        if let Ok(data) = shared.data.lock() {
                            (
                                data.shortcuts.quick_add.clone(),
                                data.shortcuts.unlock.clone(),
                            )
                        } else {
                            ("Alt+N".to_string(), "Alt+Shift+L".to_string())
                        }
                    } else {
                        ("Alt+N".to_string(), "Alt+Shift+L".to_string())
                    };

                    if let Ok(qa_sc) = qa_str.parse::<Shortcut>() {
                        if *shortcut == qa_sc {
                            trigger_quick_add(app);
                            return;
                        }
                    }
                    if let Ok(ul_sc) = ul_str.parse::<Shortcut>() {
                        if *shortcut == ul_sc {
                            trigger_unlock_all(app);
                        }
                    }
                })
                .build(),
        )
        .manage(SharedState {
            data: Mutex::new(initial_data.clone()),
            shortcuts: Mutex::new(ShortcutStatus::default()),
            tray_autostart: Mutex::new(None),
        })
        .manage(SyncRuntime {
            status: Mutex::new(sync::initial_status(&initial_data.webdav)),
            ..Default::default()
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            sync::start_background(handle.clone());

            if let Some(window) = app.get_webview_window("main") {
                win32_layer::install_subclass(&window);

                let bounds = win32_layer::restore_and_clamp_bounds(
                    &window,
                    initial_data.panel.x,
                    initial_data.panel.y,
                    initial_data.panel.width,
                    initial_data.panel.height,
                    initial_data.panel.is_mini,
                );

                if let Some(shared) = app.try_state::<SharedState>() {
                    if let Ok(mut d) = shared.data.lock() {
                        d.panel.x = Some(bounds.0);
                        d.panel.y = Some(bounds.1);
                        d.panel.width = bounds.2;
                        if !d.panel.is_mini {
                            d.panel.height = bounds.3;
                        }
                        let _ = save_data_atomic(&d);
                    }
                }

                let initially_locked = initial_data.panel.is_locked || initial_data.panel.is_passthrough;
                win32_layer::apply_layer(&window, &initial_data.panel.layer);
                win32_layer::apply_locked(&window, initially_locked);
                win32_layer::apply_passthrough(&window, initially_locked);
                win32_layer::set_intentionally_hidden(false);
                let _ = window.show();

                if initial_data.panel.layer == "desktop" {
                    win32_layer::apply_layer(&window, "desktop");
                }
            }

            let shortcut_status = register_configured_shortcuts(
                &handle,
                &initial_data.shortcuts.quick_add,
                &initial_data.shortcuts.unlock,
            );
            if let Some(shared) = app.try_state::<SharedState>() {
                if let Ok(mut s) = shared.shortcuts.lock() {
                    *s = shortcut_status;
                }
            }

            // Apply saved autostart preference (defaults to ON, and refreshes executable path if moved)
            if initial_data.panel.auto_start {
                let _ = app.autolaunch().enable();
            } else if app.autolaunch().is_enabled().unwrap_or(false) {
                let _ = app.autolaunch().disable();
            }

            let autostart_is_on = app.autolaunch().is_enabled().unwrap_or(initial_data.panel.auto_start);
            let show_item = MenuItem::with_id(app, "tray_show", "显示主面板", true, None::<&str>)?;
            let unlock_item =
                MenuItem::with_id(app, "tray_unlock", "解除锁定与穿透", true, None::<&str>)?;
            let autostart_item = CheckMenuItem::with_id(
                app,
                "tray_autostart",
                "开机自启",
                true,
                autostart_is_on,
                None::<&str>,
            )?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "tray_quit", "退出", true, None::<&str>)?;

            let tray_menu = Menu::with_items(
                app,
                &[&show_item, &unlock_item, &autostart_item, &sep, &quit_item],
            )?;

            if let Some(shared) = app.try_state::<SharedState>() {
                if let Ok(mut tray_guard) = shared.tray_autostart.lock() {
                    *tray_guard = Some(autostart_item.clone());
                }
            }

            let autostart_item_clone = autostart_item.clone();

            let mut tray_builder = TrayIconBuilder::with_id("dod-tray")
                .tooltip("Dod 桌面备忘录")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            win32_layer::bring_to_front_visible(&window);
                        }
                    }
                })
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "tray_show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            win32_layer::bring_to_front_visible(&window);
                        }
                    }
                    "tray_unlock" => {
                        trigger_unlock_all(app);
                    }
                    "tray_autostart" => {
                        let currently = app.autolaunch().is_enabled().unwrap_or(false);
                        let next = !currently;
                        let res = if next {
                            app.autolaunch().enable()
                        } else {
                            app.autolaunch().disable()
                        };
                        if res.is_ok() {
                            let actual = app.autolaunch().is_enabled().unwrap_or(next);
                            let _ = autostart_item_clone.set_checked(actual);
                            if let Some(shared) = app.try_state::<SharedState>() {
                                if let Ok(mut d) = shared.data.lock() {
                                    d.panel.auto_start = actual;
                                    let _ = save_data_atomic(&d);
                                }
                            }
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.emit("dod://autostart-changed", actual);
                            }
                        }
                    }
                    "tray_quit" => {
                        win32_layer::set_intentionally_hidden(true);
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.hide();
                        }
                        sync::flush_before_exit(app);
                        app.exit(0);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            let _tray = tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        win32_layer::set_intentionally_hidden(true);
                        let _ = window.hide();
                    }
                    WindowEvent::Focused(false) => {
                        if let Some(wv) = window.app_handle().get_webview_window("main") {
                            win32_layer::settle_back_to_desktop_if_needed(&wv);
                        }
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            load_app_data,
            save_app_data,
            save_window_geometry,
            set_mini_mode,
            quit_app,
            set_window_layer,
            set_lock_passthrough,
            set_lock_button_rect,
            hide_to_tray,
            show_main_window,
            clamp_window_bounds,
            get_shortcut_status,
            update_shortcuts,
            get_autostart_enabled,
            set_autostart_enabled,
            get_storage_info_cmd,
            pick_data_folder,
            change_data_dir,
            reset_data_dir_to_default,
            open_data_folder,
            get_sync_status,
            webdav_save_config,
            webdav_test,
            webdav_sync_now,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Dod application");
}
