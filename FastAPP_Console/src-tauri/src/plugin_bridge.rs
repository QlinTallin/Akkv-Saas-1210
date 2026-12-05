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

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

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
    println!("[bridge] LrC 插件桥在跑：http://127.0.0.1:{port}");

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

fn serve(server: tiny_http::Server) {
    for mut request in server.incoming_requests() {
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
        let response = route(&method, &url, &headers);
        let _ = request.respond(response);
    }
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

fn route(
    method: &str,
    url: &str,
    headers: &[(String, String)],
) -> tiny_http::Response<Cursor<Vec<u8>>> {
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

    match path {
        "/plugin/ping" => json_response(
            200,
            format!(
                "{{\"ok\":true,\"version\":\"{}\",\"port\":{}}}",
                env!("CARGO_PKG_VERSION"),
                ACTUAL_PORT.get().copied().unwrap_or(0)
            ),
        ),
        "/plugin/orders" => proxy(&format!("/api/admin/orders?{query}")),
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

fn origin_ok(headers: &[(String, String)]) -> bool {
    let origin = headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("origin"))
        .map(|(_, v)| v.as_str());
    match origin {
        // LrC 的 LrHttp 不带 Origin
        None => true,
        Some(o) => o.starts_with("http://127.0.0.1"),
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

fn not_found() -> tiny_http::Response<Cursor<Vec<u8>>> {
    text_response(404, "unknown plugin route", "text/plain; charset=utf-8")
}

// ---------------------------------------------------------------------------
// 代理后端（带 admin token）
// ---------------------------------------------------------------------------

fn proxy(target: &str) -> tiny_http::Response<Cursor<Vec<u8>>> {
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

fn open_from_query(query: &str) -> tiny_http::Response<Cursor<Vec<u8>>> {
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

fn text_response(
    status: u16,
    body: impl Into<String>,
    content_type: &str,
) -> tiny_http::Response<Cursor<Vec<u8>>> {
    let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], content_type.as_bytes())
        .expect("静态 Content-Type 一定合法");
    tiny_http::Response::from_string(body.into())
        .with_status_code(status)
        .with_header(header)
        .with_header(tiny_http::Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]).unwrap())
}

fn json_response(status: u16, body: impl Into<String>) -> tiny_http::Response<Cursor<Vec<u8>>> {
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
