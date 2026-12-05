//! plugin_bridge.rs —— Lightroom Classic 插件的本机 HTTP 桥
//!
//! 架构（别改）：
//! - 插件是薄的，只会用 LrHttp 打 `127.0.0.1:17321~17329`，不直接连服务器、不存 token。
//! - 本桥跑在桌面端（Tauri）进程里，代理后端的 `/api/admin/orders*`：
//!   token 由前端启动/登录后通过 `set_bridge_session` 写进内存全局，绝不落盘。
//! - 安全：只 bind 127.0.0.1；只允许 GET；Origin 必须为空或 `http://127.0.0.1:*`；
//!   Host 必须是 127.0.0.1/localhost（防 DNS rebinding）；不设 CORS 通配。
//! - 端口固定从 17321 起，被占就顺延到 17329；实际端口写 `app_data_dir/.qtna-bridge-port`。
//! - 插件响应额外支持 `?format=lines`（key\tvalue 纯文本行），Lua 端只做 gmatch 解析。
//!
//! 注意：这里不引入 serde_json。状态类命令返回手工拼的极简 JSON 字符串，前端自己 parse；
//! 代理请求的响应体原样透传（后端已经决定是 JSON 还是 text/plain）。

use std::collections::VecDeque;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

/// 插件固定探测的端口区间（Bridge.lua 里同一份常量）
const PORT_FIRST: u16 = 17321;
const PORT_LAST: u16 = 17329;

/// 生产包的后端地址（与 .env.production 的 VITE_API_BASE 一致）。
/// 前端登录后会通过 set_bridge_session 覆盖成它实际用的地址。
const DEFAULT_API_BASE: &str = "http://192.168.100.249:3000";

/// 后端读写请求超时；插件侧的 LrHttp 等待 10~15 秒，这里必须更短，好让插件拿到明确错误。
const BACKEND_TIMEOUT: Duration = Duration::from_secs(15);

static ACTUAL_PORT: OnceLock<u16> = OnceLock::new();
static ADMIN_TOKEN: Mutex<Option<String>> = Mutex::new(None);
static API_BASE: Mutex<Option<String>> = Mutex::new(None);

/// 最近一次"插件来敲门"的时间 + 自报客户端（`X-Qtna-Client: lr|ps`）。
/// 工作台右上角的连接徽标靠它判断"桌面端跟插件对过话没有"；
/// 只放内存：进程重启就清零，这正是想要的语义（重启后插件得重新连）。
static LAST_SEEN: Mutex<Option<(Instant, Option<String>)>> = Mutex::new(None);

/// 超过这么久没被插件调用，徽标就变灰（与前端徽标同一口径：5 分钟）。
const PLUGIN_STALE_SECS: u64 = 300;

/// 桌面端「插件连接」面板：最近若干次插件的真实 HTTP 调用（含 transport 来源头、状态、耗时）。
/// 只放内存，进程重启清零；与面板「诊」输出口径对齐，方便两边对照。
#[derive(Clone)]
struct CallRecord {
    at_ms: u64,
    method: String,
    path: String,
    status: u16,
    ms: u64,
    channel: String,
    client: Option<String>,
    ua: Option<String>,
    origin: Option<String>,
}

const CALL_LOG_CAP: usize = 20;
static CALL_LOG: OnceLock<Mutex<VecDeque<CallRecord>>> = OnceLock::new();

fn call_log() -> &'static Mutex<VecDeque<CallRecord>> {
    CALL_LOG.get_or_init(|| Mutex::new(VecDeque::new()))
}

fn header_value(headers: &[(String, String)], name: &str) -> Option<String> {
    headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn client_header(headers: &[(String, String)]) -> Option<String> {
    header_value(headers, "x-qtna-client").and_then(|v| {
        let lower = v.to_ascii_lowercase();
        let base = lower.strip_suffix("-file").unwrap_or(&lower);
        match base {
            "lr" => Some("lr".to_string()),
            "ps" => Some("ps".to_string()),
            _ => None,
        }
    })
}

/// 通道判定：文件桥请求会带 `X-Qtna-Client: ps-file|lr-file`（面板「通道 B」），
/// 其余走本地 HTTP（通道 A）。设置页据此显示当前通道。
fn channel_of(headers: &[(String, String)]) -> String {
    match header_value(headers, "x-qtna-client") {
        Some(v) if v.to_ascii_lowercase().ends_with("-file") => "file".to_string(),
        _ => "http".to_string(),
    }
}

fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn note_call(
    method: &str,
    url: &str,
    status: u16,
    elapsed: Duration,
    headers: &[(String, String)],
) {
    let path = url.split('?').next().unwrap_or(url).to_string();
    let rec = CallRecord {
        at_ms: epoch_ms(),
        method: method.to_string(),
        path,
        status,
        ms: elapsed.as_millis().min(60_000) as u64,
        channel: channel_of(headers),
        client: client_header(headers),
        ua: header_value(headers, "user-agent").map(|v| v.chars().take(120).collect()),
        origin: header_value(headers, "origin"),
    };
    if let Ok(mut log) = call_log().lock() {
        if log.len() >= CALL_LOG_CAP {
            log.pop_back();
        }
        log.push_front(rec);
    }
}

/// 设置页「插件连接」用：端口区间 / 当前端口 / 最近一次 lr|ps 调用 / 最近 10 条请求。
/// 手工拼 JSON（与本文件其它状态命令一致，前端 JSON.parse）。
pub fn diag_snapshot_json() -> String {
    let port = ACTUAL_PORT.get().copied();
    let last_seen = LAST_SEEN.lock().ok().and_then(|slot| {
        slot.as_ref().map(|(at, client)| {
            format!(
                "{{\"client\":{},\"agoSecs\":{}}}",
                client
                    .as_ref()
                    .map(|c| format!("\"{}\"", json_escape(c)))
                    .unwrap_or_else(|| "null".to_string()),
                at.elapsed().as_secs()
            )
        })
    });
    let channel = call_log()
        .lock()
        .ok()
        .and_then(|log| log.front().map(|c| c.channel.clone()))
        .unwrap_or_else(|| "http".to_string());
    let file_bridge_dir = FILE_BRIDGE_DIR
        .get_or_init(|| Mutex::new(None))
        .lock()
        .ok()
        .and_then(|slot| slot.clone());
    let file_bridge_dir_json = file_bridge_dir
        .as_ref()
        .map(|d| format!("\"{}\"", json_escape(d)))
        .unwrap_or_else(|| "null".to_string());
    let file_rt = LAST_FILE_ROUNDTRIP_MS.load(Ordering::Relaxed);
    let file_rt_json = if file_rt == 0 {
        "null".to_string()
    } else {
        file_rt.to_string()
    };
    let calls: Vec<String> = call_log()
        .lock()
        .map(|log| {
            log.iter()
                .take(10)
                .map(|c| {
                    format!(
                        "{{\"atMs\":{},\"method\":\"{}\",\"path\":\"{}\",\"status\":{},\"ms\":{},\"client\":{},\"ua\":{},\"origin\":{}}}",
                        c.at_ms,
                        json_escape(&c.method),
                        json_escape(&c.path),
                        c.status,
                        c.ms,
                        c.client
                            .as_ref()
                            .map(|v| format!("\"{}\"", json_escape(v)))
                            .unwrap_or_else(|| "null".to_string()),
                        c.ua
                            .as_ref()
                            .map(|v| format!("\"{}\"", json_escape(v)))
                            .unwrap_or_else(|| "null".to_string()),
                        c.origin
                            .as_ref()
                            .map(|v| format!("\"{}\"", json_escape(v)))
                            .unwrap_or_else(|| "null".to_string()),
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    format!(
        "{{\"running\":{},\"portRange\":{{\"first\":{},\"last\":{}}},\"port\":{},\"desktopVersion\":\"{}\",\"channel\":\"{}\",\"fileBridgeDir\":{},\"lastFileRoundtripMs\":{},\"lastSeen\":{},\"calls\":[{}]}}",
        port.is_some(),
        PORT_FIRST,
        PORT_LAST,
        port.map(|p| p.to_string()).unwrap_or_else(|| "null".to_string()),
        env!("CARGO_PKG_VERSION"),
        channel,
        file_bridge_dir_json,
        file_rt_json,
        last_seen.unwrap_or_else(|| "null".to_string()),
        calls.join(",")
    )
}

/// 记录插件调用。`X-Qtna-Client` 缺省时 plugin 为 None（旧版插件没这个头）。
fn note_plugin_call(headers: &[(String, String)]) {
    let client = headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("x-qtna-client"))
        .map(|(_, v)| v.trim().to_ascii_lowercase())
        .and_then(|v| match v.as_str() {
            "lr" => Some("lr".to_string()),
            "ps" => Some("ps".to_string()),
            _ => None,
        });
    if let Ok(mut slot) = LAST_SEEN.lock() {
        *slot = Some((Instant::now(), client));
    }
}

/// 状态 JSON（HTTP 路由和 Tauri 命令共用一份，避免两边口径漂移）。
fn plugin_status_json() -> String {
    let port = ACTUAL_PORT.get().copied();
    let (ago, plugin) = LAST_SEEN
        .lock()
        .ok()
        .and_then(|s| s.as_ref().map(|(t, p)| (t.elapsed().as_secs(), p.clone())))
        .unwrap_or((u64::MAX, None));
    let ago_json = if ago == u64::MAX {
        "null".to_string()
    } else {
        ago.to_string()
    };
    let plugin_json = match plugin.as_deref() {
        Some(p) => format!("\"{p}\""),
        None => "null".to_string(),
    };
    let fresh = ago != u64::MAX && ago <= PLUGIN_STALE_SECS;
    format!(
        "{{\"ok\":true,\"port\":{},\"lastSeenAgoSec\":{},\"plugin\":{},\"staleSec\":{},\"fresh\":{}}}",
        port.map(|p| p.to_string()).unwrap_or_else(|| "null".to_string()),
        ago_json,
        plugin_json,
        PLUGIN_STALE_SECS,
        fresh
    )
}

/// 随包内嵌的 LrC 插件源文件：编译进 exe，安装时整体写出去。
/// 不依赖 tauri resources 路径，开发/生产行为一致。
const PLUGIN_FILES: &[(&str, &str)] = &[
    ("Info.lua", include_str!("../../plugin/lr/Info.lua")),
    (
        "PluginInfoProvider.lua",
        include_str!("../../plugin/lr/PluginInfoProvider.lua"),
    ),
    ("Bridge.lua", include_str!("../../plugin/lr/Bridge.lua")),
    ("Menu.lua", include_str!("../../plugin/lr/Menu.lua")),
    (
        "OrdersDialog.lua",
        include_str!("../../plugin/lr/OrdersDialog.lua"),
    ),
    (
        "OrdersPanel.lua",
        include_str!("../../plugin/lr/OrdersPanel.lua"),
    ),
    (
        "EntryTodayOrders.lua",
        include_str!("../../plugin/lr/EntryTodayOrders.lua"),
    ),
    (
        "EntryCreateCollection.lua",
        include_str!("../../plugin/lr/EntryCreateCollection.lua"),
    ),
    (
        "EntryViewMessages.lua",
        include_str!("../../plugin/lr/EntryViewMessages.lua"),
    ),
];

/// 插件包目录名（LrC 认 .lrplugin 后缀的文件夹）
const PLUGIN_PACKAGE_NAME: &str = "qtna-bridge.lrplugin";

// ---------------------------------------------------------------------------
// 启动 / 端口
// ---------------------------------------------------------------------------

/// 在 setup 里调用：挑端口 → 起线程 → 写端口文件。失败只打日志，不影响桌面端启动。
pub fn start(app: AppHandle) {
    if ACTUAL_PORT.get().is_some() {
        return;
    }
    let mut bound = None;
    for port in PORT_FIRST..=PORT_LAST {
        match tiny_http::Server::http(("127.0.0.1", port)) {
            Ok(server) => {
                bound = Some((port, server));
                break;
            }
            Err(_) => continue,
        }
    }
    let Some((port, server)) = bound else {
        eprintln!("[bridge] 17321-17329 全部被占用，插件桥没起来（LrC 插件会提示端口不通）");
        return;
    };

    let _ = ACTUAL_PORT.set(port);
    write_port_file(&app, port);
    println!("[bridge] 插件桥在跑：http://127.0.0.1:{port}");

    // 通道 B：文件桥（面板连不上本地 http 时的兜底，见 file_bridge_loop）
    std::thread::Builder::new()
        .name("qtna-file-bridge".to_string())
        .spawn(file_bridge_loop)
        .ok();

    std::thread::Builder::new()
        .name("qtna-plugin-bridge".to_string())
        .spawn(move || serve(server))
        .ok();
}

fn write_port_file(app: &AppHandle, port: u16) {
    let dir = app.path().app_data_dir().ok();
    if let Some(dir) = dir {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join(".qtna-bridge-port"), format!("{port}"));
    }
}

// ---------------------------------------------------------------------------
// 通道 B：文件桥（%LOCALAPPDATA%\\QTNA\\bridge）
//
// 真机证据：UXP 8.1.1 把本地 http 的 fetch/xhr 全拦了（"Manifest entry not found"），
// require("uxp").network.fetch 也不存在。localFileSystem 是 manifest 已声明的
// fullAccess，稳定可用，所以面板把请求写成 req-<id>.json，这里 200ms 轮询执行，
// 再写 res-<id>.json；面板读回并删除。这条通道不依赖任何网络权限。
// ---------------------------------------------------------------------------

static LAST_FILE_ROUNDTRIP_MS: AtomicU64 = AtomicU64::new(0);
static FILE_BRIDGE_DIR: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn file_bridge_dir() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)?;
    Some(local.join("QTNA").join("bridge"))
}

fn file_bridge_loop() {
    let Some(dir) = file_bridge_dir() else {
        eprintln!("[bridge] 没有 LOCALAPPDATA，文件桥不启动（仅 http 通道可用）");
        return;
    };
    if let Err(err) = std::fs::create_dir_all(&dir) {
        eprintln!("[bridge] 文件桥目录创建失败：{} → {err}", dir.display());
        return;
    }
    if let Ok(mut slot) = FILE_BRIDGE_DIR.get_or_init(|| Mutex::new(None)).lock() {
        *slot = Some(dir.display().to_string());
    }
    println!("[bridge] 文件桥在监听：{}", dir.display());
    let mut last_cleanup = Instant::now();
    loop {
        let mut reqs: Vec<PathBuf> = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with("req-") && name.ends_with(".json") {
                    reqs.push(entry.path());
                }
            }
        }
        reqs.sort();
        for req in &reqs {
            handle_file_bridge_req(&dir, req);
        }
        if last_cleanup.elapsed() > Duration::from_secs(30) {
            cleanup_stale_bridge_files(&dir);
            last_cleanup = Instant::now();
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

fn handle_file_bridge_req(dir: &Path, req_path: &Path) {
    let started = Instant::now();
    let text = std::fs::read_to_string(req_path).unwrap_or_default();
    let _ = std::fs::remove_file(req_path);
    let value: serde_json::Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(_) => return,
    };
    let id = value
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if id.is_empty() || id.contains('/') || id.contains('\\') {
        return;
    }
    let url = value
        .get("url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let client = value
        .get("client")
        .and_then(|v| v.as_str())
        .unwrap_or("ps")
        .to_string();
    let client = if client == "lr" { "lr" } else { "ps" };
    let headers = vec![
        ("host".to_string(), "127.0.0.1".to_string()),
        ("x-qtna-client".to_string(), format!("{client}-file")),
    ];
    let reply = if url.starts_with("/plugin/") {
        route("GET", &url, &headers)
    } else {
        text_response(400, "文件桥只接受 /plugin/ 路径", "text/plain; charset=utf-8")
    };
    let ms = started.elapsed().as_millis().min(60_000) as u64;
    LAST_FILE_ROUNDTRIP_MS.store(ms, Ordering::Relaxed);
    note_call("GET-FILE", &url, reply.status, started.elapsed(), &headers);
    let res = format!(
        "{{\"id\":\"{}\",\"ok\":{},\"status\":{},\"ms\":{},\"body\":\"{}\"}}",
        json_escape(&id),
        reply.status == 200,
        reply.status,
        ms,
        json_escape(&reply.body)
    );
    let res_path = dir.join(format!("res-{id}.json"));
    let _ = std::fs::write(res_path, res);
}

fn cleanup_stale_bridge_files(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !(name.starts_with("req-") || name.starts_with("res-")) {
            continue;
        }
        if let Ok(modified) = entry.metadata().and_then(|m| m.modified()) {
            if now
                .duration_since(modified)
                .map(|d| d.as_secs() > 60)
                .unwrap_or(false)
            {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

fn serve(server: tiny_http::Server) {
    for request in server.incoming_requests() {
        let started = Instant::now();
        let method = request.method().as_str().to_string();
        let url = request.url().to_string();
        let headers: Vec<(String, String)> = request
            .headers()
            .iter()
            .map(|h| {
                (
                    h.field.as_str().as_str().to_string(),
                    h.value.as_str().to_string(),
                )
            })
            .collect();
        let reply = route(&method, &url, &headers);
        note_call(&method, &url, reply.status, started.elapsed(), &headers);
        let _ = request.respond(reply.into_http());
    }
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

fn route(
    method: &str,
    url: &str,
    headers: &[(String, String)],
) -> BridgeReply {
    if method != "GET" {
        return text_response(405, "只支持 GET（插件侧全部用 GET，便于 LrHttp 调用）", "text/plain; charset=utf-8");
    }
    if !host_ok(headers) {
        return text_response(400, "bad host", "text/plain; charset=utf-8");
    }
    if !origin_ok(headers) {
        return text_response(403, "forbidden origin", "text/plain; charset=utf-8");
    }

    let (path, query) = match url.split_once('?') {
        Some((p, q)) => (p, q),
        None => (url, ""),
    };

    // 任何 /plugin/orders* 调用都算"插件还活着"（放在鉴权/转发之前：
    // 就算桌面端没登录、插件拿到 401，也说明插件在跑，徽标该亮）。
    if path == "/plugin/orders" || path.starts_with("/plugin/orders/") {
        note_plugin_call(headers);
    }

    match path {
        "/plugin/status" => json_response(200, plugin_status_json()),
        "/plugin/ping" => json_response(
            200,
            format!(
                "{{\"ok\":true,\"version\":\"{}\",\"port\":{}}}",
                env!("CARGO_PKG_VERSION"),
                ACTUAL_PORT.get().copied().unwrap_or(0)
            ),
        ),
        "/plugin/orders" => orders_route(query),
        "/plugin/open" => open_from_query(query),
        _ => {
            if let Some(rest) = path.strip_prefix("/plugin/orders/") {
                // /plugin/orders/<id> 以及可选的 /plugin/orders/<id>/plan 之类不转发
                if rest.is_empty() || rest.contains('/') {
                    return not_found();
                }
                let mut target = format!("/api/admin/orders/{rest}/plugin");
                if !query.is_empty() {
                    target.push('?');
                    target.push_str(query);
                }
                proxy(&target)
            } else {
                not_found()
            }
        }
    }
}

// ---------------------------------------------------------------------------
// /plugin/orders：白名单重建 query + 固定补 format=lines
// ---------------------------------------------------------------------------
//
// 插件（LrHttp.get）只会传这几种组合：
//   ?filter=today           今天（默认）
//   ?filter=all&limit=40    全部订单（后端按拍摄日期倒序）
//   ?filter=recent7         近 7 天（含今天）
//   ?date=YYYY-MM-DD        指定某天
// 桥不把插件传进来的 query 原样透给后端，只按白名单重建，避免放大攻击面。
fn orders_route(query: &str) -> BridgeReply {
    match build_orders_target(query) {
        Ok(target) => proxy_orders(&target),
        Err(msg) => text_response(400, msg, "text/plain; charset=utf-8"),
    }
}

// ---------------------------------------------------------------------------
// /plugin/orders 的兜底：后端如果还没部署支持 filter / format=lines 的新版，
// 会把整份订单 JSON 原样返回（旧版就是 `{data:[...]}`）。这里就地转成行协议，
// 保证插件的订单面板在"后端还没更新"时也能用；后端更新后这段自动走不到。
// ---------------------------------------------------------------------------
fn proxy_orders(target: &str) -> BridgeReply {
    let Some(token) = ADMIN_TOKEN.lock().ok().and_then(|t| t.clone()) else {
        return json_response(
            401,
            "{\"ok\":false,\"error\":\"not_logged_in\",\"message\":\"桌面端还没登录，插件拿不到身份\"}"
                .to_string(),
        );
    };
    let base = api_base();
    let url = format!("{}{}", base.trim_end_matches('/'), target);

    let resp = match ureq::get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Accept", "application/json, text/plain")
        .timeout(BACKEND_TIMEOUT)
        .call()
    {
        Ok(resp) => resp,
        // 4xx/5xx 也照样读取响应体：状态码在 resp.status() 里
        Err(ureq::Error::Status(_, resp)) => resp,
        Err(err) => {
            eprintln!("[bridge] 后端不可达：{url} → {err}");
            return json_response(
                502,
                "{\"ok\":false,\"error\":\"backend_unreachable\",\"message\":\"桌面端连不上服务器，检查网络或后端是否在跑\"}"
                    .to_string(),
            );
        }
    };

    let status = resp.status();
    let content_type = resp
        .header("content-type")
        .unwrap_or("application/json; charset=utf-8")
        .to_string();
    let body = resp.into_string().unwrap_or_default();

    if status == 200 {
        if let Some(lines) = json_orders_to_lines(&body) {
            return text_response(200, lines, "text/plain; charset=utf-8");
        }
    }
    text_response(status, body, &content_type)
}

/// 旧后端返回的订单 JSON → 行协议（字段顺序与 src/lib/plugin.ts 的 order 记录一致：
/// id, orderNo, contactName, statusLabel, packageName, scheduledDate, time, photographer）。
fn json_orders_to_lines(body: &str) -> Option<String> {
    if !body.trim_start().starts_with('{') {
        return None;
    }
    let root: serde_json::Value = serde_json::from_str(body).ok()?;
    let array = match root.get("data").and_then(|d| d.as_array()) {
        Some(array) => array,
        None => root.as_array()?,
    };

    let mut out = String::from("qtna-lines\t1\n");
    let mut count = 0usize;
    for order in array {
        let id = json_field(order, "id");
        if id.is_empty() {
            continue;
        }
        let status = json_field(order, "status");
        let mut time = String::new();
        let slot_start = json_field(order, "slotStart");
        let slot_end = json_field(order, "slotEnd");
        if !slot_start.is_empty() || !slot_end.is_empty() {
            time = format!("{slot_start}-{slot_end}");
        }
        let mut customer = json_field(order, "contactName");
        if customer.is_empty() {
            customer = json_field(order, "customerName");
        }
        let fields = [
            id,
            json_field(order, "orderNo"),
            customer,
            status_label_for_legacy(&status),
            json_field(order, "packageName"),
            json_field(order, "scheduledDate"),
            time,
            json_field(order, "photographer"),
        ];
        out.push_str("order");
        for field in fields {
            out.push('\t');
            out.push_str(if field.is_empty() { "-" } else { &field });
        }
        out.push('\n');
        count += 1;
    }
    out.push_str(&format!("count\torder\t{count}\n"));
    out.push_str("end\n");
    Some(out)
}

fn json_field(value: &serde_json::Value, key: &str) -> String {
    let raw = match value.get(key) {
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(serde_json::Value::Number(n)) => n.to_string(),
        Some(serde_json::Value::Bool(b)) => b.to_string(),
        _ => return String::new(),
    };
    raw.chars()
        .map(|c| if c == '\t' || c == '\r' || c == '\n' { ' ' } else { c })
        .collect::<String>()
        .trim()
        .to_string()
}

/// 旧后端的 status 是英文枚举；插件面板显示中文。未知状态返回空（行协议里写 '-'）。
fn status_label_for_legacy(status: &str) -> String {
    let label = match status {
        "pending_deposit" => "待付定金",
        "waiting_shoot" => "待拍摄",
        "copying" => "拷贝中",
        "copied" => "已拷贝",
        "selecting" => "选片中",
        "retouch_review" => "修图确认",
        "pending_balance" => "待付尾款",
        "delivered" => "已交付",
        "cancelled" => "已取消",
        _ => "",
    };
    label.to_string()
}

/// 插件 query → 后端 query（永远带 format=lines，返回给 Lua 的是行协议）。
fn build_orders_target(query: &str) -> Result<String, String> {
    let mut date: Option<String> = None;
    let mut filter: Option<String> = None;
    let mut limit: u32 = 40;

    for pair in query.split('&').filter(|s| !s.is_empty()) {
        let (raw_key, raw_value) = match pair.split_once('=') {
            Some((k, v)) => (k, v),
            None => (pair, ""),
        };
        let key = percent_decode(raw_key);
        let value = percent_decode(raw_value);
        match key.as_str() {
            "date" => {
                let value = value.trim().to_string();
                if !is_yy_mm_dd(&value) {
                    return Err(format!("date 参数应为 YYYY-MM-DD，收到「{value}」"));
                }
                date = Some(value);
            }
            "filter" => {
                let value = value.trim().to_string();
                if value != "today" && value != "all" && value != "recent7" {
                    return Err(format!("filter 只支持 today / all / recent7，收到「{value}」"));
                }
                filter = Some(value);
            }
            "limit" => {
                // <=0 / 非数字一律忽略，保持默认 40；>100 收到 100
                if let Ok(n) = value.trim().parse::<u32>() {
                    if n >= 1 {
                        limit = n.min(100);
                    }
                }
            }
            // format 及其他参数一律忽略：桥固定返回行协议
            _ => {}
        }
    }

    let mut target = String::from("/api/admin/orders?");
    match date {
        Some(date) => {
            target.push_str("date=");
            target.push_str(&date);
        }
        None => {
            let filter = filter.unwrap_or_else(|| "today".to_string());
            target.push_str("filter=");
            target.push_str(&filter);
        }
    }
    target.push_str("&limit=");
    target.push_str(&limit.to_string());
    target.push_str("&format=lines");
    Ok(target)
}

fn is_yy_mm_dd(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() != 10 {
        return false;
    }
    for (i, b) in bytes.iter().enumerate() {
        let ok = match i {
            4 | 7 => *b == b'-',
            _ => b.is_ascii_digit(),
        };
        if !ok {
            return false;
        }
    }
    let month: u32 = s[5..7].parse().unwrap_or(0);
    let day: u32 = s[8..10].parse().unwrap_or(0);
    (1..=12).contains(&month) && (1..=31).contains(&day)
}

/// 安全加固（0.6.10）：校验 `Origin` 头。
///
/// 旧实现只做 `starts_with("http://127.0.0.1")`，`http://127.0.0.1.attacker.com`
/// 这类域名（以及 `http://127.0.0.1@evil.com`）都能绕过。现在解析出 authority，
/// 要求：scheme 必须是 http、host 精确等于 `127.0.0.1` / `localhost`（大小写不敏感）、
/// 端口必须是本桥自己的 17321~17329。没有 Origin（LrC 的 LrHttp）仍然放行。
fn origin_ok(headers: &[(String, String)]) -> bool {
    let origin = headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("origin"))
        .map(|(_, v)| v.trim());
    let Some(origin) = origin else {
        // LrC 的 LrHttp 不带 Origin
        return true;
    };
    let Some(authority) = origin.strip_prefix("http://") else {
        return false;
    };
    // authority 里不允许出现路径 / 账号 / 查询 / 片段 / 反斜杠，避免借解析差异绕过。
    if authority.is_empty()
        || authority
            .contains(['/', '?', '#', '@', '\\', '\t', '\n', '\r'])
    {
        return false;
    }
    let Some((host, port)) = authority.rsplit_once(':') else {
        return false;
    };
    let host_ok = host.eq_ignore_ascii_case("127.0.0.1") || host.eq_ignore_ascii_case("localhost");
    if !host_ok {
        return false;
    }
    match port.parse::<u16>() {
        Ok(p) => (PORT_FIRST..=PORT_LAST).contains(&p),
        Err(_) => false,
    }
}

fn host_ok(headers: &[(String, String)]) -> bool {
    let host = headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("host"))
        .map(|(_, v)| v.as_str());
    let Some(host) = host else {
        return false;
    };
    let host = host.trim();
    host.starts_with("127.0.0.1:")
        || host == "127.0.0.1"
        || host.starts_with("localhost:")
        || host == "localhost"
}

fn not_found() -> BridgeReply {
    text_response(404, "unknown plugin route", "text/plain; charset=utf-8")
}

// ---------------------------------------------------------------------------
// 代理后端（带 admin token）
// ---------------------------------------------------------------------------

fn proxy(target: &str) -> BridgeReply {
    let Some(token) = ADMIN_TOKEN.lock().ok().and_then(|t| t.clone()) else {
        return json_response(
            401,
            "{\"ok\":false,\"error\":\"not_logged_in\",\"message\":\"桌面端还没登录，插件拿不到身份\"}".to_string(),
        );
    };
    let base = api_base();
    let url = format!("{}{}", base.trim_end_matches('/'), target);

    match ureq::get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .set("Accept", "application/json, text/plain")
        .timeout(BACKEND_TIMEOUT)
        .call()
    {
        Ok(resp) => {
            let status = resp.status();
            let content_type = resp
                .header("content-type")
                .unwrap_or("application/json; charset=utf-8")
                .to_string();
            let body = resp.into_string().unwrap_or_default();
            text_response(status, body, &content_type)
        }
        Err(ureq::Error::Status(status, resp)) => {
            let content_type = resp
                .header("content-type")
                .unwrap_or("application/json; charset=utf-8")
                .to_string();
            let body = resp.into_string().unwrap_or_default();
            text_response(status, body, &content_type)
        }
        Err(err) => {
            eprintln!("[bridge] 后端不可达：{url} → {err}");
            json_response(
                502,
                "{\"ok\":false,\"error\":\"backend_unreachable\",\"message\":\"桌面端连不上服务器，检查网络或后端是否在跑\"}".to_string(),
            )
        }
    }
}

fn api_base() -> String {
    if let Ok(base) = API_BASE.lock() {
        if let Some(base) = base.clone() {
            if !base.trim().is_empty() {
                return base;
            }
        }
    }
    std::env::var("QTNA_API_BASE").unwrap_or_else(|_| DEFAULT_API_BASE.to_string())
}

// ---------------------------------------------------------------------------
// /plugin/open?path=... 用系统默认程序打开本地路径
// ---------------------------------------------------------------------------

fn open_from_query(query: &str) -> BridgeReply {
    let raw = match query_param(query, "path") {
        Some(p) => p,
        None => return text_response(400, "missing path", "text/plain; charset=utf-8"),
    };
    let path = PathBuf::from(&raw);
    if !path.is_absolute() && !path.exists() {
        return text_response(400, "path must be absolute", "text/plain; charset=utf-8");
    }
    if !path.exists() {
        return text_response(404, "path not found", "text/plain; charset=utf-8");
    }
    match open_local(&path) {
        Ok(()) => json_response(200, "{\"ok\":true}".to_string()),
        Err(err) => text_response(500, err, "text/plain; charset=utf-8"),
    }
}

fn open_local(path: &Path) -> Result<(), String> {
    let shown = path.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        return spawn_open("cmd", &["/C", "start", "", shown.as_str()]);
    }
    #[cfg(target_os = "macos")]
    {
        return spawn_open("open", &[shown.as_str()]);
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        return spawn_open("xdg-open", &[shown.as_str()]);
    }
    #[allow(unreachable_code)]
    Err("当前系统不支持打开文件".to_string())
}

fn spawn_open(program: &str, args: &[&str]) -> Result<(), String> {
    std::process::Command::new(program)
        .args(args)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打不开文件：{e}"))
}

fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == key {
            return Some(percent_decode(v));
        }
    }
    None
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hi = (bytes[i + 1] as char).to_digit(16);
                let lo = (bytes[i + 2] as char).to_digit(16);
                if let (Some(hi), Some(lo)) = (hi, lo) {
                    out.push((hi * 16 + lo) as u8);
                    i += 3;
                } else {
                    out.push(b'%');
                    i += 1;
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

// ---------------------------------------------------------------------------
// 响应工具
// ---------------------------------------------------------------------------

/// 桥内部先算「状态 + 响应体」，再由调用方决定包装成 HTTP 响应（通道 A）
/// 还是写进文件桥的 res-<id>.json（通道 B），两条通道共用同一份路由逻辑。
struct BridgeReply {
    status: u16,
    body: String,
    ctype: String,
}

impl BridgeReply {
    fn into_http(self) -> tiny_http::Response<Cursor<Vec<u8>>> {
        let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], self.ctype.as_bytes())
            .expect("Content-Type 一定合法");
        tiny_http::Response::from_string(self.body)
            .with_status_code(self.status)
            .with_header(header)
            .with_header(
                tiny_http::Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]).unwrap(),
            )
    }
}

fn text_response(status: u16, body: impl Into<String>, content_type: &str) -> BridgeReply {
    BridgeReply {
        status,
        body: body.into(),
        ctype: content_type.to_string(),
    }
}

fn json_response(status: u16, body: impl Into<String>) -> BridgeReply {
    text_response(status, body, "application/json; charset=utf-8")
}

// ---------------------------------------------------------------------------
// Tauri commands（前端 / 设置页调用）
// ---------------------------------------------------------------------------

/// 前端启动/登录后调用：把 admin token 和实际后端地址写进内存全局。
/// 退出登录时传空 token 即可让插件立刻变成 401。
#[tauri::command]
pub fn set_bridge_session(token: String, api_base: Option<String>) -> Result<(), String> {
    if let Ok(mut slot) = ADMIN_TOKEN.lock() {
        *slot = if token.trim().is_empty() {
            None
        } else {
            Some(token.trim().to_string())
        };
    }
    if let Ok(mut slot) = API_BASE.lock() {
        *slot = api_base.filter(|b| !b.trim().is_empty());
    }
    println!("[bridge] 会话已更新（token {}）", if ADMIN_TOKEN.lock().map(|t| t.is_some()).unwrap_or(false) { "已设置" } else { "为空" });
    Ok(())
}

/// 工作台徽标 / 设置页轮询：插件最近一次调用的时间（手工拼 JSON，前端 parse）。
#[tauri::command]
pub fn plugin_status() -> String {
    plugin_status_json()
}

/// 设置页「插件连接」：端口区间 / 当前端口 / 最近 lr|ps 调用 / 最近 10 条请求记录。
#[tauri::command]
pub fn plugin_bridge_diag() -> String {
    diag_snapshot_json()
}

/// 设置页「PS / LR 插件」显示桥状态。返回手工拼的 JSON 字符串，前端 JSON.parse。
#[tauri::command]
pub fn bridge_status() -> String {
    let port = ACTUAL_PORT.get().copied();
    let has_token = ADMIN_TOKEN.lock().map(|t| t.is_some()).unwrap_or(false);
    let base = api_base();
    let plugin_dir = default_plugin_dir_display();
    format!(
        "{{\"running\":{},\"port\":{},\"hasToken\":{},\"apiBase\":\"{}\",\"pluginDir\":\"{}\",\"version\":\"{}\"}}",
        port.is_some(),
        port.map(|p| p.to_string()).unwrap_or_else(|| "null".to_string()),
        has_token,
        json_escape(&base),
        json_escape(&plugin_dir),
        env!("CARGO_PKG_VERSION")
    )
}

/// 插件包默认安装位置：`文档/qtna-bridge.lrplugin`（用户取消/对话框不可用时写这里）
fn default_plugin_dir() -> PathBuf {
    let docs = dirs_documents_dir();
    docs.join(PLUGIN_PACKAGE_NAME)
}

fn default_plugin_dir_display() -> String {
    default_plugin_dir().to_string_lossy().to_string()
}

fn dirs_documents_dir() -> PathBuf {
    // 不引 dirs crate：Windows 走 USERPROFILE\Documents，其他平台走 HOME/Documents
    if let Ok(home) = std::env::var("USERPROFILE") {
        return PathBuf::from(home).join("Documents");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join("Documents");
    }
    std::env::temp_dir()
}

/// 把内嵌的 Lua 文件整体写到 `<dir>/qtna-bridge.lrplugin/`，返回包路径。
fn write_plugin_package(dir: &Path) -> Result<PathBuf, String> {
    let pkg = dir.join(PLUGIN_PACKAGE_NAME);
    std::fs::create_dir_all(&pkg).map_err(|e| format!("创建目录失败：{e}"))?;
    for (name, content) in PLUGIN_FILES {
        std::fs::write(pkg.join(name), content)
            .map_err(|e| format!("写 {name} 失败：{e}"))?;
    }
    Ok(pkg)
}

/// 「安装 LrC 插件」第一步：弹系统文件夹选择框。取消返回 None。
#[tauri::command]
pub async fn pick_plugin_install_dir(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        // 阻塞式对话框不能跑在主线程上，否则 Windows 上会卡死
        let picked = app.dialog().file().blocking_pick_folder();
        let path = picked.and_then(|f| f.into_path().ok());
        let _ = tx.send(path);
    });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

/// 「安装 LrC 插件」第二步：把随包插件写到用户选的目录（其下建 qtna-bridge.lrplugin）。
/// 返回最终的 .lrplugin 文件夹绝对路径。
#[tauri::command]
pub fn install_lr_plugin(target_dir: String) -> Result<String, String> {
    let dir = PathBuf::from(target_dir.trim());
    if !dir.is_dir() {
        return Err("选的不是文件夹".to_string());
    }
    let pkg = write_plugin_package(&dir)?;
    println!("[bridge] LrC 插件已安装到 {}", pkg.display());
    Ok(pkg.to_string_lossy().to_string())
}

/// 没有系统对话框可用时的兜底：直接写到「文档」并返回路径。
#[tauri::command]
pub fn install_lr_plugin_to_documents() -> Result<String, String> {
    let pkg = write_plugin_package(&dirs_documents_dir())?;
    Ok(pkg.to_string_lossy().to_string())
}

/// 「打开插件目录」：确保默认位置有插件包（没有就写一份），再用资源管理器打开它。
#[tauri::command]
pub fn open_plugin_dir() -> Result<String, String> {
    let docs = dirs_documents_dir();
    let pkg = docs.join(PLUGIN_PACKAGE_NAME);
    if !pkg.join("Info.lua").is_file() {
        write_plugin_package(&docs)?;
    }
    open_local(&pkg)?;
    Ok(pkg.to_string_lossy().to_string())
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod bridge_tests {
    use super::*;

    #[test]
    fn orders_default_to_today_with_lines() {
        assert_eq!(
            build_orders_target("").unwrap(),
            "/api/admin/orders?filter=today&limit=40&format=lines"
        );
        // 插件可能传 format=lines，桥忽略之（本来就固定 lines）
        assert_eq!(
            build_orders_target("filter=today&format=lines").unwrap(),
            "/api/admin/orders?filter=today&limit=40&format=lines"
        );
    }

    #[test]
    fn orders_all_and_recent7_and_date() {
        assert_eq!(
            build_orders_target("filter=all&limit=40").unwrap(),
            "/api/admin/orders?filter=all&limit=40&format=lines"
        );
        assert_eq!(
            build_orders_target("filter=recent7").unwrap(),
            "/api/admin/orders?filter=recent7&limit=40&format=lines"
        );
        assert_eq!(
            build_orders_target("date=2026-12-05&limit=20").unwrap(),
            "/api/admin/orders?date=2026-12-05&limit=20&format=lines"
        );
        // date 优先于 filter
        assert_eq!(
            build_orders_target("filter=all&date=2026-12-05").unwrap(),
            "/api/admin/orders?date=2026-12-05&limit=40&format=lines"
        );
    }

    #[test]
    fn orders_limit_is_clamped_and_garbage_ignored() {
        assert_eq!(
            build_orders_target("filter=all&limit=999").unwrap(),
            "/api/admin/orders?filter=all&limit=100&format=lines"
        );
        assert_eq!(
            build_orders_target("filter=all&limit=0").unwrap(),
            "/api/admin/orders?filter=all&limit=40&format=lines"
        );
        assert_eq!(
            build_orders_target("filter=all&limit=abc&weird=1").unwrap(),
            "/api/admin/orders?filter=all&limit=40&format=lines"
        );
    }

    #[test]
    fn orders_reject_bad_date_and_filter() {
        assert!(build_orders_target("date=2026-13-01").is_err());
        assert!(build_orders_target("date=20261205").is_err());
        assert!(build_orders_target("filter=yesterday").is_err());
    }

    #[test]
    fn legacy_json_orders_become_lines() {
        let json = r#"{"data":[
            {"id":"m1","orderNo":"ORD1","contactName":"周亦然","status":"copying",
             "packageName":"单人正片","scheduledDate":"2026-12-05","slotStart":"14:00","slotEnd":"15:30","photographer":"qinglin"},
            {"id":"m2","orderNo":"ORD2","contactName":"a\tb","status":"unknown_x",
             "packageName":"","scheduledDate":"2026-12-06","slotStart":"","slotEnd":"","photographer":""}
        ]}"#;
        let lines = json_orders_to_lines(json).expect("should convert");
        let mut it = lines.lines();
        assert_eq!(it.next(), Some("qtna-lines\t1"));
        assert_eq!(
            it.next(),
            Some("order\tm1\tORD1\t周亦然\t拷贝中\t单人正片\t2026-12-05\t14:00-15:30\tqinglin")
        );
        // 制表符折成空格；未知状态、空字段写 '-'
        assert_eq!(it.next(), Some("order\tm2\tORD2\ta b\t-\t-\t2026-12-06\t-\t-"));
        assert_eq!(it.next(), Some("count\torder\t2"));
        assert_eq!(it.next(), Some("end"));
        assert_eq!(it.next(), None);
        // 真实行协议（后端已升级）不会被二次转换
        assert!(json_orders_to_lines("qtna-lines\t1\norder\tm1\nend\n").is_none());
        // 坏 JSON 不 panic，直接放弃转换
        assert!(json_orders_to_lines("{not json").is_none());
    }

    #[test]
    fn yy_mm_dd_validation() {
        assert!(is_yy_mm_dd("2026-12-05"));
        assert!(is_yy_mm_dd("2026-01-31"));
        assert!(!is_yy_mm_dd("2026-00-10"));
        assert!(!is_yy_mm_dd("2026-12-32"));
        assert!(!is_yy_mm_dd("26-12-05"));
        assert!(!is_yy_mm_dd("2026/12/05"));
        assert!(!is_yy_mm_dd("2026-12-05T00:00"));
    }

    fn origin(s: &str) -> Vec<(String, String)> {
        vec![("Origin".to_string(), s.to_string())]
    }

    #[test]
    fn origin_accepts_only_exact_local_bridge_origin() {
        // 没有 Origin：LrC 的 LrHttp
        assert!(origin_ok(&[]));
        // 本桥自己的端口区间，两种本地写法
        assert!(origin_ok(&origin("http://127.0.0.1:17321")));
        assert!(origin_ok(&origin("http://127.0.0.1:17329")));
        assert!(origin_ok(&origin("http://localhost:17325")));
        assert!(origin_ok(&origin("http://LOCALHOST:17321")));
    }

    #[test]
    fn origin_rejects_lookalikes_and_out_of_range_ports() {
        // 0.6.9 之前 starts_with 能放过的两种绕过
        assert!(!origin_ok(&origin("http://127.0.0.1.attacker.com")));
        assert!(!origin_ok(&origin("http://127.0.0.1@evil.com:17321")));
        assert!(!origin_ok(&origin("http://127.0.0.1:17321.evil.com")));
        // 端口必须在 17321~17329
        assert!(!origin_ok(&origin("http://127.0.0.1:17320")));
        assert!(!origin_ok(&origin("http://127.0.0.1:17330")));
        assert!(!origin_ok(&origin("http://127.0.0.1")));
        assert!(!origin_ok(&origin("http://127.0.0.1:17321/path")));
        // 非 http / 任意网页
        assert!(!origin_ok(&origin("https://127.0.0.1:17321")));
        assert!(!origin_ok(&origin("https://evil.com")));
        assert!(!origin_ok(&origin("null")));
        assert!(!origin_ok(&origin("http://10.0.0.2:17321")));
    }
}
