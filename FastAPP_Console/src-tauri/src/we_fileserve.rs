
// ------------------------------------------- 本地文件服务（场景 / 网页壁纸）
//
// WebWallGL 的渲染器（vendor/webwallgl/renderer.js）是纯静态页面：场景壁纸用
// fetch 从 mediaBase 读 project.json / scene.pkg（带 Range），网页壁纸用 <iframe>
// 打开 index.html、再相对加载同目录资源。Tauri 的 asset:// 协议不做 CORS 预检、
// 也不能自然处理相对路径，所以这里起一个只监听 127.0.0.1 的极简 HTTP 服务：
//
//   GET     /f/<percent-encoded 绝对路径>   只允许 Steam 库目录（*\\steamapps\\*）下的文件
//   OPTIONS /f/...                          CORS 预检（渲染器页面与 Tauri 页面不同源）
//
// 只读、不写、不列目录、不引新 crate（std::net 足够）。
//
// 安全加固（0.6.10）：
//   1. 以前 `Access-Control-Allow-Origin: *` 且不看 Host/Origin，任意网页只要知道
//      端口就能跨域读本机文件。现在：
//        - Host 必须是 127.0.0.1[:port] / localhost[:port]（挡 DNS rebinding）；
//        - 跨域请求的 Origin 必须是本应用自己的来源（Tauri 页面 / asset 协议 /
//          本机 dev server / 本机 127.0.0.1），ACAO 只回显这一个 origin，别的直接 403；
//        - 不带 Origin 的请求（<img>/<video> 导航、iframe 导航）照常放行。
//   2. 以前每个连接 `thread::spawn` 无上限，慢客户端可把线程/内存打满；现在最多
//      同时处理 MAX_CONCURRENT 个连接，多的在 accept 处排队。

use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, OnceLock};

use crate::we_scan::{libraries, steam_roots};

static FILE_SERVER_PORT: OnceLock<u16> = OnceLock::new();
static SERVE_ROOTS: OnceLock<Vec<PathBuf>> = OnceLock::new();

/// 同一时刻最多处理多少个文件请求；超出的连接在 accept 循环里等待。
const MAX_CONCURRENT: usize = 8;
static ACTIVE_CONNS: Mutex<usize> = Mutex::new(0);
static CONN_FREED: Condvar = Condvar::new();

/// 启动（或复用）本地壁纸文件服务，返回端口。前端调用一次即可。
pub fn file_server_port() -> u16 {
    *FILE_SERVER_PORT.get_or_init(|| {
        let listener = match TcpListener::bind("127.0.0.1:0") {
            Ok(l) => l,
            Err(e) => {
                eprintln!("[wallpaper] 本地文件服务绑定失败: {e}");
                return 0;
            }
        };
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                if let Ok(stream) = stream {
                    // 并发上限：拿不到槽位就在这里等，形成背压（不再无限 spawn）。
                    acquire_slot();
                    std::thread::spawn(move || {
                        let _ = serve_file_request(stream);
                        release_slot();
                    });
                }
            }
        });
        port
    })
}

fn acquire_slot() {
    let mut active = ACTIVE_CONNS.lock().unwrap_or_else(|e| e.into_inner());
    while *active >= MAX_CONCURRENT {
        active = CONN_FREED.wait(active).unwrap_or_else(|e| e.into_inner());
    }
    *active += 1;
}

fn release_slot() {
    if let Ok(mut active) = ACTIVE_CONNS.lock() {
        *active = active.saturating_sub(1);
    }
    CONN_FREED.notify_one();
}

/// 允许被本地服务读取的根：所有 Steam 库下的 steamapps 目录。
fn serve_roots() -> &'static Vec<PathBuf> {
    SERVE_ROOTS.get_or_init(|| {
        let roots = steam_roots();
        libraries(&roots)
            .into_iter()
            .map(|lib| lib.join("steamapps"))
            .filter(|p| p.is_dir())
            .collect()
    })
}

/// Host 头白名单：只接受 `127.0.0.1[:port]` / `localhost[:port]`。
/// 挡的是 DNS rebinding（攻击者域名解析到 127.0.0.1 后，浏览器发自家的 Host）。
fn host_allowed(host: &str) -> bool {
    let host = host.trim();
    if host.is_empty() || host.contains(['/', '?', '#', '@', '\\', '\t', '\n', '\r']) {
        return false;
    }
    let (name, port) = match host.rsplit_once(':') {
        Some((name, port)) => (name, Some(port)),
        None => (host, None),
    };
    if let Some(port) = port {
        if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
            return false;
        }
    }
    name.eq_ignore_ascii_case("127.0.0.1") || name.eq_ignore_ascii_case("localhost")
}

/// 允许跨域读取的 Origin 白名单。
///
/// 生产包里 Tauri 页面（以及它里面同源的 WebWallGL 渲染器 iframe）的 origin 是
/// `http://tauri.localhost`（WebView2 自定义协议）；图片/视频走 `asset:` 协议时是
/// `http://asset.localhost`；dev 下是 `http://localhost:5173`。此外只放行本机
/// 127.0.0.1 / localhost 的任意端口。任意公网网页的 origin 一律不在名单里。
fn origin_allowed(origin: &str) -> bool {
    let origin = origin.trim();
    if origin.eq_ignore_ascii_case("http://tauri.localhost")
        || origin.eq_ignore_ascii_case("https://tauri.localhost")
        || origin.eq_ignore_ascii_case("http://asset.localhost")
        || origin.eq_ignore_ascii_case("https://asset.localhost")
    {
        return true;
    }
    let Some(authority) = origin.strip_prefix("http://") else {
        return false;
    };
    if authority.is_empty() || authority.contains(['/', '?', '#', '@', '\\', '\t', '\n', '\r']) {
        return false;
    }
    let (name, port) = match authority.rsplit_once(':') {
        Some((name, port)) => (name, Some(port)),
        None => (authority, None),
    };
    if let Some(port) = port {
        if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
            return false;
        }
    }
    name.eq_ignore_ascii_case("127.0.0.1") || name.eq_ignore_ascii_case("localhost")
}

/// 只回显允许的 origin（不再用 `*`），并声明 Vary，避免缓存串源。
fn cors_headers(allowed_origin: Option<&str>) -> String {
    match allowed_origin {
        Some(origin) => format!(
            "Access-Control-Allow-Origin: {origin}\r\n\
             Access-Control-Allow-Headers: Range, Content-Type\r\n\
             Access-Control-Allow-Methods: GET, OPTIONS\r\n\
             Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\n\
             Vary: Origin\r\n"
        ),
        None => String::new(),
    }
}

fn pct_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            out.push((hi * 16 + lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}

fn short_response(stream: &mut TcpStream, status: &str, extra: &str, cors: &str) {
    let body = status.split(' ').nth(1).unwrap_or("");
    let resp = format!(
        "HTTP/1.1 {status}\r\n{cors}Content-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n{extra}\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes());
}

fn serve_file_request(mut stream: TcpStream) -> std::io::Result<()> {
    let mut buf = vec![0u8; 16384];
    let mut read = 0usize;
    loop {
        if read == buf.len() {
            break;
        }
        let n = stream.read(&mut buf[read..])?;
        if n == 0 {
            break;
        }
        read += n;
        if buf[..read].windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }
    let head = String::from_utf8_lossy(&buf[..read]).to_string();
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("");
    let target = raw_target.split('?').next().unwrap_or(raw_target);

    let mut host: Option<String> = None;
    let mut origin: Option<String> = None;
    let mut range_spec: Option<String> = None;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let name = name.trim();
        let value = value.trim();
        if name.eq_ignore_ascii_case("host") {
            host = Some(value.to_string());
        } else if name.eq_ignore_ascii_case("origin") {
            origin = Some(value.to_string());
        } else if name.eq_ignore_ascii_case("range") {
            range_spec = Some(value.to_string());
        }
    }

    // Host 必须是本机地址：挡 DNS rebinding / 反向代理把请求带进来。
    let Some(host) = host else {
        short_response(&mut stream, "403 Forbidden", "", "");
        return Ok(());
    };
    if !host_allowed(&host) {
        short_response(&mut stream, "403 Forbidden", "", "");
        return Ok(());
    }

    // 跨域只放行本应用自己的 origin；ACAO 只回显它。任意网页直接被 403。
    if let Some(origin) = origin.as_deref() {
        if !origin_allowed(origin) {
            short_response(&mut stream, "403 Forbidden", "", "");
            return Ok(());
        }
    }
    let cors = cors_headers(origin.as_deref());

    let mut range: Option<(u64, u64)> = None;
    if let Some(spec) = range_spec.as_deref() {
        if let Some(spec) = spec.strip_prefix("bytes=") {
            let mut sp = spec.splitn(2, '-');
            let a = sp.next().unwrap_or("").trim();
            let b = sp.next().unwrap_or("").trim();
            if !a.is_empty() {
                let start = a.parse::<u64>().unwrap_or(0);
                let end = if b.is_empty() {
                    u64::MAX
                } else {
                    b.parse::<u64>().unwrap_or(u64::MAX)
                };
                if end >= start {
                    range = Some((start, end));
                }
            }
        }
    }

    if method == "OPTIONS" {
        let resp = format!(
            "HTTP/1.1 204 No Content\r\n{cors}Access-Control-Max-Age: 86400\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes())?;
        return Ok(());
    }
    if method != "GET" || !(target.starts_with("/f/") || target.starts_with("/diag")) {
        short_response(&mut stream, "404 Not Found", "", &cors);
        return Ok(());
    }
    // WebWallGL 渲染器的诊断通道：它用 <img src=".../diag?msg=...&lvl=info"> 上报渲染状态，
    // 不处理就会在控制台刷一片 404（虽然功能不受影响）。这里直接 204 吐掉。
    if target.starts_with("/diag") {
        let resp = format!(
            "HTTP/1.1 204 No Content\r\n{cors}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes())?;
        return Ok(());
    }

    let decoded = match pct_decode(&target[3..]) {
        Some(d) => d,
        None => {
            short_response(&mut stream, "400 Bad Request", "", &cors);
            return Ok(());
        }
    };
    let requested = PathBuf::from(decoded.trim_start_matches('/'));
    let canon = match requested.canonicalize() {
        Ok(p) => p,
        Err(_) => {
            short_response(&mut stream, "404 Not Found", "", &cors);
            return Ok(());
        }
    };
    if !canon.is_file() {
        short_response(&mut stream, "404 Not Found", "", &cors);
        return Ok(());
    }
    // 白名单：canonicalize 之后必须落在某个 <Steam 库>\steamapps 之下
    let canon_lower = canon.to_string_lossy().to_ascii_lowercase();
    let allowed = serve_roots().iter().any(|root| {
        root.canonicalize()
            .map(|r| {
                let mut prefix = r.to_string_lossy().to_ascii_lowercase();
                if !prefix.ends_with('\\') {
                    prefix.push('\\');
                }
                canon_lower.starts_with(&prefix)
            })
            .unwrap_or(false)
    });
    if !allowed {
        short_response(&mut stream, "403 Forbidden", "", &cors);
        return Ok(());
    }

    let mut file = match fs::File::open(&canon) {
        Ok(f) => f,
        Err(_) => {
            short_response(&mut stream, "404 Not Found", "", &cors);
            return Ok(());
        }
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mime = mime_for(&canon);

    let (status, start, end, content_len, extra) = match range {
        Some((s, e)) if s < len => {
            let end = e.min(len.saturating_sub(1));
            (
                "206 Partial Content",
                s,
                end,
                end - s + 1,
                format!("Content-Range: bytes {s}-{end}/{len}\r\n"),
            )
        }
        Some(_) => {
            let resp = format!(
                "HTTP/1.1 416 Range Not Satisfiable\r\n{cors}Content-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            stream.write_all(resp.as_bytes())?;
            return Ok(());
        }
        None => ("200 OK", 0, len.saturating_sub(1), len, String::new()),
    };

    let header = format!(
        "HTTP/1.1 {status}\r\n{cors}Content-Type: {mime}\r\nContent-Length: {content_len}\r\nAccept-Ranges: bytes\r\n{extra}Connection: close\r\n\r\n"
    );
    stream.write_all(header.as_bytes())?;
    if content_len > 0 {
        file.seek(SeekFrom::Start(start))?;
        let mut remaining = content_len;
        let mut chunk = vec![0u8; 64 * 1024];
        while remaining > 0 {
            let want = remaining.min(chunk.len() as u64) as usize;
            let n = file.read(&mut chunk[..want])?;
            if n == 0 {
                break;
            }
            stream.write_all(&chunk[..n])?;
            remaining -= n as u64;
        }
    }
    Ok(())
}

#[cfg(test)]
mod serve_tests {
    use super::*;

    #[test]
    fn host_whitelist_blocks_dns_rebinding() {
        assert!(host_allowed("127.0.0.1:51234"));
        assert!(host_allowed("127.0.0.1"));
        assert!(host_allowed("localhost:8080"));
        assert!(host_allowed("LOCALHOST"));
        assert!(!host_allowed("evil.com"));
        assert!(!host_allowed("127.0.0.1.evil.com:51234"));
        assert!(!host_allowed("127.0.0.1:80/../x"));
        assert!(!host_allowed("user@127.0.0.1:51234"));
        assert!(!host_allowed(""));
        assert!(!host_allowed("127.0.0.1:http"));
    }

    #[test]
    fn cors_origin_whitelist_is_app_only() {
        assert!(origin_allowed("http://tauri.localhost"));
        assert!(origin_allowed("http://asset.localhost"));
        assert!(origin_allowed("http://localhost:5173"));
        assert!(origin_allowed("http://127.0.0.1:51234"));
        assert!(!origin_allowed("https://evil.com"));
        assert!(!origin_allowed("http://evil.com"));
        assert!(!origin_allowed("http://127.0.0.1.evil.com"));
        assert!(!origin_allowed("http://127.0.0.1@evil.com"));
        assert!(!origin_allowed("null"));
    }

    #[test]
    fn cors_headers_echo_only_allowed_origin() {
        assert_eq!(cors_headers(None), "");
        let h = cors_headers(Some("http://tauri.localhost"));
        assert!(h.contains("Access-Control-Allow-Origin: http://tauri.localhost"));
        assert!(!h.contains('*'));
        assert!(h.contains("Vary: Origin"));
    }
}
