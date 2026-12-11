use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: String,
    pub name: String,
    pub color: String,
    pub is_default: bool,
    pub sort_order: i32,
    #[serde(rename = "updated_at")]
    pub updated_at: i64,
    #[serde(rename = "deleted_at")]
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub group_id: String,
    pub title: String,
    pub note: String,
    pub is_completed: bool,
    pub is_pinned: bool,
    pub due_date: String,
    pub sort_order: i32,
    pub created_at: i64,
    #[serde(rename = "updated_at")]
    pub updated_at: i64,
    #[serde(rename = "deleted_at")]
    pub deleted_at: Option<i64>,
}

fn default_close_action() -> String {
    "ask".to_string()
}

fn default_view_mode() -> String {
    "list".to_string()
}

fn default_auto_start() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelConfig {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: u32,
    pub height: u32,
    /// "desktop" | "normal" | "topmost"
    pub layer: String,
    pub is_locked: bool,
    pub is_passthrough: bool,
    pub auto_silent: bool,
    pub silent_opacity: u8,
    /// "ask" | "tray" | "quit"
    #[serde(default = "default_close_action")]
    pub close_action: String,
    #[serde(default)]
    pub is_mini: bool,
    #[serde(default)]
    pub expanded_height: Option<u32>,
    /// "list" | "grid"
    #[serde(default = "default_view_mode")]
    pub view_mode: String,
    #[serde(default = "default_auto_start")]
    pub auto_start: bool,
}

impl Default for PanelConfig {
    fn default() -> Self {
        Self {
            x: None,
            y: None,
            width: 320,
            height: 440,
            layer: "desktop".to_string(),
            is_locked: false,
            is_passthrough: false,
            auto_silent: true,
            silent_opacity: 78,
            close_action: "ask".to_string(),
            is_mini: false,
            expanded_height: None,
            view_mode: "list".to_string(),
            auto_start: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutConfig {
    pub quick_add: String,
    pub unlock: String,
}

impl Default for ShortcutConfig {
    fn default() -> Self {
        Self {
            quick_add: "Alt+N".to_string(),
            unlock: "Alt+Shift+L".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WebDavConfig {
    pub enabled: bool,
    pub url: String,
    pub username: String,
    pub password: String,
    pub last_sync_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppData {
    #[serde(default = "default_version")]
    pub version: u32,
    pub groups: Vec<Group>,
    pub tasks: Vec<Task>,
    pub active_group_id: String,
    pub completed_expanded: bool,
    #[serde(default)]
    pub panel: PanelConfig,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub shortcuts: ShortcutConfig,
    #[serde(default)]
    pub webdav: WebDavConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct StoragePointer {
    custom_data_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub current_dir: String,
    pub data_file_path: String,
    pub default_dir: String,
    pub is_custom: bool,
    pub is_portable_default: bool,
}

fn default_version() -> u32 {
    1
}

fn default_theme() -> String {
    "dark".to_string()
}

/// Seed items carry `updated_at = 0` so that on a fresh device they can never override
/// real data pulled from the cloud (any genuine edit always has a newer timestamp).
pub fn create_default_data() -> AppData {
    let mut data = seed_default_data();
    data.groups.iter_mut().for_each(|g| g.updated_at = 0);
    data.tasks.iter_mut().for_each(|t| t.updated_at = 0);
    data
}

fn seed_default_data() -> AppData {
    let ts = now_ms();
    AppData {
        version: 1,
        groups: vec![
            Group {
                id: "default".to_string(),
                name: "默认".to_string(),
                color: "#64748B".to_string(),
                is_default: true,
                sort_order: 0,
                updated_at: ts,
                deleted_at: None,
            },
            Group {
                id: "priority".to_string(),
                name: "今日优先".to_string(),
                color: "#3B82F6".to_string(),
                is_default: false,
                sort_order: 1,
                updated_at: ts,
                deleted_at: None,
            },
            Group {
                id: "product".to_string(),
                name: "工作跟进".to_string(),
                color: "#8B5CF6".to_string(),
                is_default: false,
                sort_order: 2,
                updated_at: ts,
                deleted_at: None,
            },
            Group {
                id: "daily".to_string(),
                name: "日常清单".to_string(),
                color: "#F59E0B".to_string(),
                is_default: false,
                sort_order: 3,
                updated_at: ts,
                deleted_at: None,
            },
        ],
        tasks: vec![
            Task {
                id: "t_welcome_1".to_string(),
                group_id: "priority".to_string(),
                title: "双击或点击任务标题，展开编辑备注与截止日期".to_string(),
                note: "支持组内拖拽排序，也可以直接拖入顶部分组胶囊跨组移动。".to_string(),
                is_completed: false,
                is_pinned: true,
                due_date: "".to_string(),
                sort_order: 0,
                created_at: ts - 3600_000 * 2,
                updated_at: ts,
                deleted_at: None,
            },
            Task {
                id: "t_welcome_2".to_string(),
                group_id: "priority".to_string(),
                title: "点击右上角锁图标一键锁定并穿透，再点锁图标即可直接解锁".to_string(),
                note: "也随时可按 Alt+N 唤起快录，或按 Alt+Shift+L 一键解锁。".to_string(),
                is_completed: false,
                is_pinned: false,
                due_date: "".to_string(),
                sort_order: 1,
                created_at: ts - 3600_000,
                updated_at: ts,
                deleted_at: None,
            },
            Task {
                id: "t_welcome_3".to_string(),
                group_id: "daily".to_string(),
                title: "打开设置可自定义数据保存位置，默认与程序同目录存放".to_string(),
                note: "".to_string(),
                is_completed: false,
                is_pinned: false,
                due_date: "".to_string(),
                sort_order: 2,
                created_at: ts - 1800_000,
                updated_at: ts,
                deleted_at: None,
            },
        ],
        active_group_id: "all".to_string(),
        completed_expanded: false,
        panel: PanelConfig::default(),
        theme: "dark".to_string(),
        shortcuts: ShortcutConfig::default(),
        webdav: WebDavConfig::default(),
    }
}

fn get_appdata_dod_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .map(|p| PathBuf::from(p).join("AppData").join("Roaming"))
        })
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("Dod")
}

fn get_pointer_file_path() -> PathBuf {
    get_appdata_dod_dir().join("path.json")
}

fn is_dir_writable(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".dod_write_probe");
    match fs::File::create(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// Prefer `<exe_dir>\data` when writable so program & data stay together (both portable and custom-installed).
/// Falls back cleanly to `%APPDATA%\Dod` when installed inside read-only folders like `Program Files`.
pub fn resolve_default_data_dir() -> (PathBuf, bool) {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let candidate = exe_dir.join("data");
            if is_dir_writable(&candidate) {
                return (candidate, true);
            }
        }
    }
    (get_appdata_dod_dir(), false)
}

fn read_custom_data_dir() -> Option<PathBuf> {
    let pointer_path = get_pointer_file_path();
    let content = fs::read_to_string(pointer_path).ok()?;
    let ptr: StoragePointer = serde_json::from_str(&content).ok()?;
    let raw = ptr.custom_data_dir?.trim().to_string();
    if raw.is_empty() {
        None
    } else {
        Some(PathBuf::from(raw))
    }
}

fn write_custom_data_dir(dir: Option<&Path>) -> Result<(), String> {
    let pointer_path = get_pointer_file_path();
    match dir {
        Some(d) => {
            if let Some(parent) = pointer_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("无法创建配置目录: {e}"))?;
            }
            let ptr = StoragePointer {
                custom_data_dir: Some(d.to_string_lossy().to_string()),
            };
            let json = serde_json::to_string_pretty(&ptr)
                .map_err(|e| format!("序列化路径配置失败: {e}"))?;
            let tmp = pointer_path.with_extension("json.tmp");
            fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入路径配置失败: {e}"))?;
            fs::rename(&tmp, &pointer_path).map_err(|e| format!("保存路径配置失败: {e}"))?;
            Ok(())
        }
        None => {
            if pointer_path.exists() {
                let _ = fs::remove_file(&pointer_path);
            }
            Ok(())
        }
    }
}

pub fn get_storage_info() -> StorageInfo {
    let (default_dir, is_portable_default) = resolve_default_data_dir();
    if let Some(custom_dir) = read_custom_data_dir() {
        if is_dir_writable(&custom_dir) {
            let data_file = custom_dir.join("data.json");
            return StorageInfo {
                current_dir: custom_dir.to_string_lossy().to_string(),
                data_file_path: data_file.to_string_lossy().to_string(),
                default_dir: default_dir.to_string_lossy().to_string(),
                is_custom: true,
                is_portable_default,
            };
        }
    }
    let data_file = default_dir.join("data.json");
    StorageInfo {
        current_dir: default_dir.to_string_lossy().to_string(),
        data_file_path: data_file.to_string_lossy().to_string(),
        default_dir: default_dir.to_string_lossy().to_string(),
        is_custom: false,
        is_portable_default,
    }
}

pub fn get_data_path() -> PathBuf {
    PathBuf::from(get_storage_info().data_file_path)
}

fn ensure_default_group(data: &mut AppData) {
    if !data
        .groups
        .iter()
        .any(|g| g.is_default && g.deleted_at.is_none())
    {
        let ts = now_ms();
        data.groups.insert(
            0,
            Group {
                id: "default".to_string(),
                name: "默认".to_string(),
                color: "#64748B".to_string(),
                is_default: true,
                sort_order: 0,
                updated_at: ts,
                deleted_at: None,
            },
        );
    }
}

pub fn load_data_from_path(path: &Path) -> Option<AppData> {
    let content = fs::read_to_string(path).ok()?;
    let mut parsed = serde_json::from_str::<AppData>(&content).ok()?;
    ensure_default_group(&mut parsed);
    Some(parsed)
}

pub fn load_data() -> AppData {
    let active_path = get_data_path();
    if let Some(data) = load_data_from_path(&active_path) {
        return data;
    }

    // Smooth upgrade: if user previously ran older version storing in %APPDATA%\Dod\data.json,
    // automatically migrate it into the new portable/default location so nothing is lost.
    let legacy_path = get_appdata_dod_dir().join("data.json");
    if legacy_path != active_path {
        if let Some(legacy_data) = load_data_from_path(&legacy_path) {
            let _ = save_data_atomic_to(&active_path, &legacy_data);
            return legacy_data;
        }
    }

    let default_data = create_default_data();
    let _ = save_data_atomic_to(&active_path, &default_data);
    default_data
}

pub fn save_data_atomic_to(path: &Path, data: &AppData) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建数据目录: {e}"))?;
    }

    let tmp_path = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(data)
        .map_err(|e| format!("序列化数据失败: {e}"))?;

    {
        let mut file =
            fs::File::create(&tmp_path).map_err(|e| format!("创建临时文件失败: {e}"))?;
        file.write_all(json.as_bytes())
            .map_err(|e| format!("写入临时文件失败: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("同步写入磁盘失败: {e}"))?;
    }

    fs::rename(&tmp_path, path).map_err(|e| format!("原子替换 data.json 失败: {e}"))?;
    Ok(())
}

pub fn save_data_atomic(data: &AppData) -> Result<(), String> {
    let path = get_data_path();
    save_data_atomic_to(&path, data)
}

pub fn target_dir_has_data(dir: &str) -> bool {
    Path::new(dir).join("data.json").exists()
}

pub fn switch_data_dir(
    new_dir_str: &str,
    strategy: &str,
    current_data: &AppData,
) -> Result<(AppData, StorageInfo), String> {
    let new_dir = PathBuf::from(new_dir_str.trim());
    if new_dir.as_os_str().is_empty() {
        return Err("目录路径不能为空".to_string());
    }
    if !is_dir_writable(&new_dir) {
        return Err("所选目录不可写，请选择其他有写入权限的文件夹".to_string());
    }

    let target_file = new_dir.join("data.json");
    let resulting_data = if strategy == "use_existing" && target_file.exists() {
        load_data_from_path(&target_file)
            .ok_or_else(|| "目标目录中的 data.json 格式无效，无法加载".to_string())?
    } else {
        save_data_atomic_to(&target_file, current_data)?;
        current_data.clone()
    };

    let (default_dir, _) = resolve_default_data_dir();
    if new_dir == default_dir {
        write_custom_data_dir(None)?;
    } else {
        write_custom_data_dir(Some(&new_dir))?;
    }

    Ok((resulting_data, get_storage_info()))
}

pub fn reset_data_dir(current_data: &AppData) -> Result<(AppData, StorageInfo), String> {
    let (default_dir, _) = resolve_default_data_dir();
    let target_file = default_dir.join("data.json");
    save_data_atomic_to(&target_file, current_data)?;
    write_custom_data_dir(None)?;
    Ok((current_data.clone(), get_storage_info()))
}
