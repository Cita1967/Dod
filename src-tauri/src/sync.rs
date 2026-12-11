//! WebDAV (坚果云) cross-device sync.
//!
//! Remote layout: `<base_url>/Dod/data.json` containing only shared content (groups + tasks).
//! Device-specific settings (window position, theme, shortcuts, WebDAV credentials) never leave the device.
//!
//! Merge rule: union by id, newer `updated_at` wins. Deletions are tombstones (`deleted_at`),
//! so a deletion on one device is never resurrected by stale data from another.

use crate::storage::{self, now_ms, AppData, Group, Task, WebDavConfig};
use crate::SharedState;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const DEFAULT_DAV_URL: &str = "https://dav.jianguoyun.com/dav/";
const REMOTE_DIR: &str = "Dod/";
const REMOTE_FILE: &str = "data.json";

/// Upload this long after the last local edit (debounce).
const DIRTY_DEBOUNCE_MS: i64 = 4_000;
/// Background pull interval (坚果云免费版有请求频率限制，5 分钟一次足够轻量).
const POLL_INTERVAL_MS: i64 = 5 * 60_000;
/// Minimum gap before retrying after a failure.
const ERROR_BACKOFF_MS: i64 = 60_000;

// ───────────────────────────── State ─────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    /// "disabled" | "idle" | "syncing" | "ok" | "error"
    pub state: String,
    pub message: String,
    pub last_sync_at: Option<i64>,
}

#[derive(Default)]
pub struct SyncRuntime {
    pub dirty_since: AtomicI64,
    pub running: AtomicBool,
    pub kick: AtomicBool,
    pub status: Mutex<SyncStatus>,
}

impl SyncRuntime {
    pub fn mark_dirty(&self) {
        self.dirty_since.store(now_ms(), Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemotePayload {
    #[serde(default)]
    app: String,
    #[serde(default)]
    version: u32,
    #[serde(default)]
    synced_at: i64,
    #[serde(default)]
    groups: Vec<Group>,
    #[serde(default)]
    tasks: Vec<Task>,
}

// ───────────────────────────── Merge ─────────────────────────────

trait Syncable: Clone {
    fn sid(&self) -> &str;
    fn ts(&self) -> i64;
}

impl Syncable for Group {
    fn sid(&self) -> &str {
        &self.id
    }
    fn ts(&self) -> i64 {
        self.updated_at
    }
}

impl Syncable for Task {
    fn sid(&self) -> &str {
        &self.id
    }
    fn ts(&self) -> i64 {
        self.updated_at
    }
}

/// Union by id. For the same id the newer `updated_at` wins; on a tie `primary` is kept
/// unless `other_wins_tie` is set.
fn merge_vec<T: Syncable>(primary: &[T], other: &[T], other_wins_tie: bool) -> Vec<T> {
    let mut out: Vec<T> = primary.to_vec();
    let mut index: HashMap<String, usize> = out
        .iter()
        .enumerate()
        .map(|(i, t)| (t.sid().to_string(), i))
        .collect();
    for item in other {
        match index.get(item.sid()) {
            Some(&i) => {
                let cur_ts = out[i].ts();
                if item.ts() > cur_ts || (other_wins_tie && item.ts() == cur_ts) {
                    out[i] = item.clone();
                }
            }
            None => {
                index.insert(item.sid().to_string(), out.len());
                out.push(item.clone());
            }
        }
    }
    out
}

/// Keep exactly one live default group and move orphaned tasks into it.
fn normalize(mut groups: Vec<Group>, mut tasks: Vec<Task>) -> (Vec<Group>, Vec<Task>) {
    // Pick a single live default group (prefer id "default").
    let live_defaults: Vec<usize> = groups
        .iter()
        .enumerate()
        .filter(|(_, g)| g.is_default && g.deleted_at.is_none())
        .map(|(i, _)| i)
        .collect();
    let keep = live_defaults
        .iter()
        .copied()
        .find(|&i| groups[i].id == "default")
        .or_else(|| live_defaults.first().copied());
    for &i in &live_defaults {
        if Some(i) != keep {
            groups[i].is_default = false;
        }
    }
    let default_id = match keep {
        Some(i) => groups[i].id.clone(),
        None => {
            if let Some(g) = groups.iter_mut().find(|g| g.id == "default") {
                g.is_default = true;
                g.deleted_at = None;
                g.updated_at = now_ms();
                g.id.clone()
            } else {
                groups.insert(
                    0,
                    Group {
                        id: "default".to_string(),
                        name: "默认".to_string(),
                        color: "#64748B".to_string(),
                        is_default: true,
                        sort_order: 0,
                        updated_at: 0,
                        deleted_at: None,
                    },
                );
                "default".to_string()
            }
        }
    };

    let live_ids: HashSet<&str> = groups
        .iter()
        .filter(|g| g.deleted_at.is_none())
        .map(|g| g.id.as_str())
        .collect();
    let ts = now_ms();
    for t in tasks.iter_mut() {
        if t.deleted_at.is_none() && !live_ids.contains(t.group_id.as_str()) {
            t.group_id = default_id.clone();
            t.updated_at = ts;
        }
    }
    (groups, tasks)
}

fn fingerprint(groups: &[Group], tasks: &[Task]) -> String {
    let mut g: Vec<&Group> = groups.iter().collect();
    g.sort_by(|a, b| a.id.cmp(&b.id));
    let mut t: Vec<&Task> = tasks.iter().collect();
    t.sort_by(|a, b| a.id.cmp(&b.id));
    format!(
        "{}|{}",
        serde_json::to_string(&g).unwrap_or_default(),
        serde_json::to_string(&t).unwrap_or_default()
    )
}

pub fn content_differs(a_groups: &[Group], a_tasks: &[Task], b_groups: &[Group], b_tasks: &[Task]) -> bool {
    fingerprint(a_groups, a_tasks) != fingerprint(b_groups, b_tasks)
}

/// Merge for `save_app_data`: the frontend snapshot is authoritative for ties, but anything
/// newer that arrived via sync (and that the frontend has not seen yet) is preserved.
pub fn merge_incoming_save(current: &AppData, incoming: &AppData) -> (Vec<Group>, Vec<Task>) {
    let groups = merge_vec(&current.groups, &incoming.groups, true);
    let tasks = merge_vec(&current.tasks, &incoming.tasks, true);
    (groups, tasks)
}

/// Untouched freshly-seeded data (welcome tasks only). Its timestamps are neutralised on the
/// first sync so it can never override real data from another device.
fn neutralize_pristine_seed(data: &mut AppData) {
    const SEED_GROUPS: [&str; 4] = ["default", "priority", "product", "daily"];
    let pristine = data.tasks.iter().all(|t| t.id.starts_with("t_welcome_"))
        && data.groups.iter().all(|g| SEED_GROUPS.contains(&g.id.as_str()))
        && data.groups.iter().all(|g| g.deleted_at.is_none())
        && data.tasks.iter().all(|t| t.deleted_at.is_none());
    if pristine {
        data.groups.iter_mut().for_each(|g| g.updated_at = 0);
        data.tasks.iter_mut().for_each(|t| t.updated_at = 0);
    }
}

// ───────────────────────────── WebDAV client ─────────────────────────────

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn map_http_err(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(401, _) => "账号或应用密码错误（401），请使用坚果云「第三方应用密码」".to_string(),
        ureq::Error::Status(403, _) => "没有访问权限（403），请检查服务器地址与应用密码".to_string(),
        ureq::Error::Status(404, _) => "服务器地址不存在（404），请检查服务器地址".to_string(),
        ureq::Error::Status(429, _) | ureq::Error::Status(503, _) => {
            "坚果云请求过于频繁，请稍后再试".to_string()
        }
        ureq::Error::Status(code, _) => format!("服务器返回错误（{code}）"),
        ureq::Error::Transport(t) => format!("网络连接失败：{t}"),
    }
}

enum PutOutcome {
    Ok,
    Conflict,
}

struct Dav {
    agent: ureq::Agent,
    auth: String,
    base: String,
}

impl Dav {
    fn new(cfg: &WebDavConfig) -> Result<Self, String> {
        if cfg.username.trim().is_empty() || cfg.password.is_empty() {
            return Err("请先填写坚果云账号和应用密码".to_string());
        }
        let mut base = cfg.url.trim().to_string();
        if base.is_empty() {
            base = DEFAULT_DAV_URL.to_string();
        }
        if !base.starts_with("http://") && !base.starts_with("https://") {
            return Err("服务器地址需以 https:// 开头".to_string());
        }
        if !base.ends_with('/') {
            base.push('/');
        }
        let tls = native_tls::TlsConnector::new().map_err(|e| format!("初始化 TLS 失败：{e}"))?;
        let agent = ureq::AgentBuilder::new()
            .tls_connector(Arc::new(tls))
            .timeout_connect(Duration::from_secs(8))
            .timeout(Duration::from_secs(20))
            .user_agent("Dod/1.0")
            .build();
        let auth = format!(
            "Basic {}",
            base64_encode(format!("{}:{}", cfg.username.trim(), cfg.password).as_bytes())
        );
        Ok(Self { agent, auth, base })
    }

    fn dir_url(&self) -> String {
        if self.base.to_ascii_lowercase().ends_with("/dod/") {
            self.base.clone()
        } else {
            format!("{}{}", self.base, REMOTE_DIR)
        }
    }

    fn file_url(&self) -> String {
        format!("{}{}", self.dir_url(), REMOTE_FILE)
    }

    fn check_base(&self) -> Result<(), String> {
        match self
            .agent
            .request("PROPFIND", &self.base)
            .set("Authorization", &self.auth)
            .set("Depth", "0")
            .call()
        {
            Ok(_) => Ok(()),
            Err(e) => Err(map_http_err(e)),
        }
    }

    fn ensure_dir(&self) -> Result<(), String> {
        match self
            .agent
            .request("MKCOL", &self.dir_url())
            .set("Authorization", &self.auth)
            .call()
        {
            Ok(_) => Ok(()),
            // 405 = already exists
            Err(ureq::Error::Status(405, _)) => Ok(()),
            Err(e) => Err(format!("创建云端 Dod 文件夹失败：{}", map_http_err(e))),
        }
    }

    fn get(&self) -> Result<Option<(RemotePayload, Option<String>)>, String> {
        match self
            .agent
            .get(&self.file_url())
            .set("Authorization", &self.auth)
            .set("Cache-Control", "no-cache")
            .call()
        {
            Ok(resp) => {
                let etag = resp.header("ETag").map(|s| s.to_string());
                let body = resp
                    .into_string()
                    .map_err(|e| format!("读取云端数据失败：{e}"))?;
                if body.trim().is_empty() {
                    return Ok(None);
                }
                let payload: RemotePayload = serde_json::from_str(&body)
                    .map_err(|e| format!("云端 data.json 格式无效：{e}"))?;
                Ok(Some((payload, etag)))
            }
            Err(ureq::Error::Status(404, _)) => Ok(None),
            Err(e) => Err(map_http_err(e)),
        }
    }

    fn put(&self, payload: &RemotePayload, etag: Option<&str>) -> Result<PutOutcome, String> {
        let body = serde_json::to_string_pretty(payload).map_err(|e| format!("序列化失败：{e}"))?;
        let send = |with_etag: bool| {
            let mut req = self
                .agent
                .put(&self.file_url())
                .set("Authorization", &self.auth)
                .set("Content-Type", "application/json; charset=utf-8");
            if with_etag {
                if let Some(tag) = etag {
                    req = req.set("If-Match", tag);
                }
            }
            req.send_string(&body)
        };
        match send(true) {
            Ok(_) => Ok(PutOutcome::Ok),
            Err(ureq::Error::Status(412, _)) => Ok(PutOutcome::Conflict),
            Err(ureq::Error::Status(404, _)) | Err(ureq::Error::Status(409, _)) => {
                // Folder missing — create it and retry once.
                self.ensure_dir()?;
                send(false).map(|_| PutOutcome::Ok).map_err(map_http_err)
            }
            Err(e) => Err(format!("上传失败：{}", map_http_err(e))),
        }
    }
}

// ───────────────────────────── Sync engine ─────────────────────────────

fn set_status(app: &AppHandle, state: &str, message: &str, last_sync_at: Option<i64>) -> SyncStatus {
    let status = SyncStatus {
        state: state.to_string(),
        message: message.to_string(),
        last_sync_at,
    };
    if let Some(rt) = app.try_state::<SyncRuntime>() {
        if let Ok(mut s) = rt.status.lock() {
            *s = status.clone();
        }
    }
    let _ = app.emit("dod://sync-status", status.clone());
    status
}

fn write_backup(data: &AppData, first_sync: bool) {
    let path = storage::get_data_path();
    let Some(dir) = path.parent() else { return };
    if first_sync {
        let first = dir.join("data.before-first-sync.json");
        if !first.exists() {
            let _ = storage::save_data_atomic_to(&first, data);
        }
    }
    let _ = storage::save_data_atomic_to(&dir.join("data.before-sync.json"), data);
}

struct RunningGuard<'a>(&'a AtomicBool);
impl Drop for RunningGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// One full pull → merge → push cycle. Blocking (network); never call while holding the data lock.
pub fn perform_sync(app: &AppHandle) -> Result<SyncStatus, String> {
    let rt = app.state::<SyncRuntime>();
    if rt.running.swap(true, Ordering::SeqCst) {
        return Err("正在同步中，请稍候".to_string());
    }
    let _guard = RunningGuard(&rt.running);

    let shared = app.state::<SharedState>();
    let (cfg, prev_last_sync) = {
        let d = shared.data.lock().map_err(|e| e.to_string())?;
        (d.webdav.clone(), d.webdav.last_sync_at)
    };

    let dirty_before = rt.dirty_since.swap(0, Ordering::SeqCst);
    let result = (|| -> Result<(bool, usize), String> {
        let dav = Dav::new(&cfg)?;
        set_status(app, "syncing", "正在同步…", prev_last_sync);
        let first_sync = prev_last_sync.is_none();

        let mut pulled_changes = false;
        let mut attempt = 0;
        loop {
            attempt += 1;
            let remote = dav.get()?;

            // Merge into local state under the lock.
            let (groups, tasks) = {
                let mut d = shared.data.lock().map_err(|e| e.to_string())?;
                let mut working = d.clone();
                if first_sync && remote.is_some() {
                    neutralize_pristine_seed(&mut working);
                }
                let (g, t) = match &remote {
                    Some((rp, _)) => (
                        merge_vec(&working.groups, &rp.groups, false),
                        merge_vec(&working.tasks, &rp.tasks, false),
                    ),
                    None => (working.groups.clone(), working.tasks.clone()),
                };
                let (g, t) = normalize(g, t);
                if content_differs(&d.groups, &d.tasks, &g, &t) {
                    write_backup(&d, first_sync);
                    d.groups = g.clone();
                    d.tasks = t.clone();
                    let active_ok = d.active_group_id == "all"
                        || d
                            .groups
                            .iter()
                            .any(|x| x.id == d.active_group_id && x.deleted_at.is_none());
                    if !active_ok {
                        d.active_group_id = "all".to_string();
                    }
                    storage::save_data_atomic(&d)?;
                    pulled_changes = true;
                }
                (g, t)
            };

            let need_push = match &remote {
                Some((rp, _)) => content_differs(&rp.groups, &rp.tasks, &groups, &tasks),
                None => true,
            };
            if !need_push {
                break;
            }
            if remote.is_none() {
                dav.ensure_dir()?;
            }
            let payload = RemotePayload {
                app: "Dod".to_string(),
                version: 1,
                synced_at: now_ms(),
                groups,
                tasks,
            };
            let etag = if attempt < 3 {
                remote.as_ref().and_then(|(_, e)| e.as_deref())
            } else {
                None
            };
            match dav.put(&payload, etag)? {
                PutOutcome::Ok => break,
                PutOutcome::Conflict if attempt < 3 => continue,
                PutOutcome::Conflict => break,
            }
        }

        let live = {
            let d = shared.data.lock().map_err(|e| e.to_string())?;
            d.tasks.iter().filter(|t| t.deleted_at.is_none()).count()
        };
        Ok((pulled_changes, live))
    })();

    match result {
        Ok((pulled_changes, live)) => {
            let ts = now_ms();
            let snapshot = {
                let mut d = shared.data.lock().map_err(|e| e.to_string())?;
                d.webdav.last_sync_at = Some(ts);
                let _ = storage::save_data_atomic(&d);
                d.clone()
            };
            if pulled_changes {
                let _ = app.emit("dod://data-synced", snapshot);
            }
            Ok(set_status(app, "ok", &format!("同步完成 · 共 {live} 条待办"), Some(ts)))
        }
        Err(msg) => {
            if dirty_before > 0 {
                let _ = rt
                    .dirty_since
                    .compare_exchange(0, dirty_before, Ordering::SeqCst, Ordering::SeqCst);
            }
            set_status(app, "error", &msg, prev_last_sync);
            Err(msg)
        }
    }
}

/// Validate credentials & create the remote folder without touching any data.
pub fn test_connection(cfg: &WebDavConfig) -> Result<String, String> {
    let dav = Dav::new(cfg)?;
    dav.check_base()?;
    dav.ensure_dir()?;
    let exists = dav.get()?.is_some();
    Ok(if exists {
        "连接成功，云端已有 Dod 数据，同步时将自动合并".to_string()
    } else {
        "连接成功，首次同步会把本机数据上传到坚果云 /Dod/data.json".to_string()
    })
}

fn sync_enabled(app: &AppHandle) -> bool {
    app.try_state::<SharedState>()
        .and_then(|s| {
            s.data.lock().ok().map(|d| {
                d.webdav.enabled && !d.webdav.username.trim().is_empty() && !d.webdav.password.is_empty()
            })
        })
        .unwrap_or(false)
}

/// Background loop: sync shortly after start, a few seconds after local edits, and every 5 minutes.
pub fn start_background(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        let mut last_attempt: i64 = 0;
        let mut last_failed = false;
        let mut did_initial = false;
        loop {
            std::thread::sleep(Duration::from_millis(1000));
            let rt = app.state::<SyncRuntime>();
            let kick = rt.kick.swap(false, Ordering::SeqCst);
            if !sync_enabled(&app) {
                did_initial = false;
                continue;
            }
            let now = now_ms();
            let dirty = rt.dirty_since.load(Ordering::SeqCst);
            let backoff_ok = !last_failed || now - last_attempt >= ERROR_BACKOFF_MS;
            let due = kick
                || !did_initial
                || (dirty > 0 && now - dirty >= DIRTY_DEBOUNCE_MS && backoff_ok)
                || (now - last_attempt >= POLL_INTERVAL_MS && backoff_ok);
            if !due {
                continue;
            }
            did_initial = true;
            last_attempt = now;
            last_failed = perform_sync(&app).is_err();
        }
    });
}

/// Before quitting: push pending local edits so the other device sees them.
pub fn flush_before_exit(app: &AppHandle) {
    let Some(rt) = app.try_state::<SyncRuntime>() else { return };
    if rt.dirty_since.load(Ordering::SeqCst) > 0 && sync_enabled(app) {
        let _ = perform_sync(app);
    }
}

pub fn initial_status(cfg: &WebDavConfig) -> SyncStatus {
    SyncStatus {
        state: if cfg.enabled { "idle" } else { "disabled" }.to_string(),
        message: String::new(),
        last_sync_at: cfg.last_sync_at,
    }
}
