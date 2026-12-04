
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

use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use crate::we_scan::{libraries, steam_roots};

static FILE_SERVER_PORT: OnceLock<u16> = OnceLock::new();
static SERVE_ROOTS: OnceLock<Vec<PathBuf>> = OnceLock::new();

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
                    std::thread::spawn(move || {
                        let _ = serve_file_request(stream);
                    });
                }
            }
        });
        port
    })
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

const CORS: &str = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Range, Content-Type\r\nAccess-Control-Allow-Methods: GET, OPTIONS\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\n";

fn short_response(stream: &mut TcpStream, status: &str, extra: &str) {
    let body = status.split(' ').nth(1).unwrap_or("");
    let resp = format!(
        "HTTP/1.1 {status}\r\n{CORS}Content-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n{extra}\r\n{body}",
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

    let mut range: Option<(u64, u64)> = None;
    for line in lines {
        if let Some(pos) = line.to_ascii_lowercase().find("range:") {
            let v = line[pos + 6..].trim();
            if let Some(spec) = v.strip_prefix("bytes=") {
                let mut sp = spec.splitn(2, '-');
                let a = sp.next().unwrap_or("").trim();
                let b = sp.next().unwrap_or("").trim();
                if (!a.is_empty() || !b.is_empty()) && !a.is_empty() {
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
    }

    if method == "OPTIONS" {
        let resp = format!(
            "HTTP/1.1 204 No Content\r\n{CORS}Access-Control-Max-Age: 86400\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(resp.as_bytes())?;
        return Ok(());
    }
    if method != "GET" || !(target.starts_with("/f/") || target.starts_with("/diag")) {
        short_response(&mut stream, "404 Not Found", "");
        return Ok(());
    }
    // WebWallGL 渲染器的诊断通道：它用 <img src=".../diag?msg=...&lvl=info"> 上报渲染状态，
    // 不处理就会在控制台刷一片 404（虽然功能不受影响）。这里直接 204 吐掉。
    if target.starts_with("/diag") {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        stream.write_all(resp.as_bytes())?;
        return Ok(());
    }

    let decoded = match pct_decode(&target[3..]) {
        Some(d) => d,
        None => {
            short_response(&mut stream, "400 Bad Request", "");
            return Ok(());
        }
    };
    let requested = PathBuf::from(decoded.trim_start_matches('/'));
    let canon = match requested.canonicalize() {
        Ok(p) => p,
        Err(_) => {
            short_response(&mut stream, "404 Not Found", "");
            return Ok(());
        }
    };
    if !canon.is_file() {
        short_response(&mut stream, "404 Not Found", "");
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
        short_response(&mut stream, "403 Forbidden", "");
        return Ok(());
    }

    let mut file = match fs::File::open(&canon) {
        Ok(f) => f,
        Err(_) => {
            short_response(&mut stream, "404 Not Found", "");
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
                "HTTP/1.1 416 Range Not Satisfiable\r\n{CORS}Content-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            stream.write_all(resp.as_bytes())?;
            return Ok(());
        }
        None => ("200 OK", 0, len.saturating_sub(1), len, String::new()),
    };

    let header = format!(
        "HTTP/1.1 {status}\r\n{CORS}Content-Type: {mime}\r\nContent-Length: {content_len}\r\nAccept-Ranges: bytes\r\n{extra}Connection: close\r\n\r\n"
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
