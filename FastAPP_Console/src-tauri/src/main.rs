#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;
use tauri::Emitter;

mod we_fileserve;
mod we_scan;

// ---------------------------------------------------------------- MD5

/// 最小 MD5 实现（不引第三方 crate，避免离线加依赖失败）。
pub struct Md5 {
    state: [u32; 4],
    len: u64,
    buf: [u8; 64],
    buf_len: usize,
}

const S: [u32; 64] = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9,
    14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15,
    21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

fn k_table() -> [u32; 64] {
    let mut k = [0u32; 64];
    for (i, item) in k.iter_mut().enumerate() {
        *item = ((i as f64 + 1.0).sin().abs() * 4294967296.0) as u32;
    }
    k
}

impl Md5 {
    pub fn new() -> Self {
        Md5 {
            state: [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476],
            len: 0,
            buf: [0u8; 64],
            buf_len: 0,
        }
    }

    fn block(&mut self, chunk: &[u8]) {
        let k = k_table();
        let mut m = [0u32; 16];
        for i in 0..16 {
            m[i] = u32::from_le_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        let (mut a, mut b, mut c, mut d) =
            (self.state[0], self.state[1], self.state[2], self.state[3]);
        for i in 0..64 {
            let (f, g) = match i / 16 {
                0 => ((b & c) | (!b & d), i),
                1 => ((d & b) | (!d & c), (5 * i + 1) % 16),
                2 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | !d), (7 * i) % 16),
            };
            let tmp = d;
            d = c;
            c = b;
            let sum = a
                .wrapping_add(f)
                .wrapping_add(k[i])
                .wrapping_add(m[g]);
            b = b.wrapping_add(sum.rotate_left(S[i]));
            a = tmp;
        }
        self.state[0] = self.state[0].wrapping_add(a);
        self.state[1] = self.state[1].wrapping_add(b);
        self.state[2] = self.state[2].wrapping_add(c);
        self.state[3] = self.state[3].wrapping_add(d);
    }

    pub fn update(&mut self, mut data: &[u8]) {
        self.len += data.len() as u64;
        if self.buf_len > 0 {
            let need = 64 - self.buf_len;
            let take = need.min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                self.block(&block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            self.block(&data[..64]);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    pub fn hex(mut self) -> String {
        let bits = self.len * 8;
        let mut tail = Vec::new();
        tail.push(0x80u8);
        while (self.buf_len + tail.len()) % 64 != 56 {
            tail.push(0);
        }
        tail.extend_from_slice(&bits.to_le_bytes());
        let trimmed_len = self.len;
        self.update(&tail);
        self.len = trimmed_len;
        let mut out = String::with_capacity(32);
        for v in self.state {
            for b in v.to_le_bytes() {
                out.push_str(&format!("{:02x}", b));
            }
        }
        out
    }
}

// ---------------------------------------------------------------- 扫描

/// 只认照片与视频。相机/手机导出的常见后缀，够用且不会把 .DS_Store 之类拷进去。
const MEDIA_EXT: &[&str] = &[
    "jpg", "jpeg", "png", "heic", "heif", "webp", "tif", "tiff", "bmp", "gif", "dng", "cr2", "cr3",
    "nef", "arw", "raf", "orf", "rw2", "srw", "mp4", "mov", "m4v", "avi", "mkv", "insv", "lrv",
];

fn is_media(p: &Path) -> bool {
    match p.extension().and_then(|e| e.to_str()) {
        Some(ext) => MEDIA_EXT.contains(&ext.to_ascii_lowercase().as_str()),
        None => false,
    }
}

fn walk_media(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    if depth > 6 {
        return;
    }
    let rd = match fs::read_dir(dir) {
        Ok(v) => v,
        Err(_) => return,
    };
    for e in rd.flatten() {
        let p = e.path();
        match e.metadata() {
            Ok(md) if md.is_dir() => walk_media(&p, depth + 1, out),
            Ok(md) if md.is_file() && is_media(&p) => {
                let _ = md;
                out.push(p);
            }
            _ => {}
        }
    }
}

/// 扫 D: ~ Z: 里带 DCIM 的卷，返回 (盘符, DCIM 路径, 文件数, 字节数)
#[tauri::command]
fn list_cards() -> Vec<(String, String, u64, u64)> {
    let mut out = Vec::new();
    for c in b'D'..=b'Z' {
        let letter = (c as char).to_string();
        let dcim = format!("{}:\\DCIM", letter);
        let p = Path::new(&dcim);
        if p.is_dir() {
            let mut files = Vec::new();
            walk_media(p, 0, &mut files);
            let bytes = files
                .iter()
                .map(|f| fs::metadata(f).map(|m| m.len()).unwrap_or(0))
                .sum();
            out.push((letter, dcim, files.len() as u64, bytes));
        }
    }
    out
}

/// 列出某个目录下会被拷贝的文件（复制前的清单与预检）
#[tauri::command]
fn scan_media(root: String) -> Vec<(String, u64)> {
    let dir = Path::new(&root);
    let mut files = Vec::new();
    walk_media(dir, 0, &mut files);
    files
        .iter()
        .map(|f| {
            (
                f.to_string_lossy().to_string(),
                fs::metadata(f).map(|m| m.len()).unwrap_or(0),
            )
        })
        .collect()
}

/// 目标盘剩余字节（用 PowerShell 读，免得为了一个数字引 winapi）
fn free_bytes(target: &Path) -> u64 {
    let drive = target
        .components()
        .next()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .unwrap_or_default();
    let letter = drive.trim_end_matches(['\\', '/']).to_string();
    if letter.is_empty() {
        return 0;
    }
    let script = format!("(Get-PSDrive -Name {}).Free", letter);
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .output();
    match out {
        Ok(o) => String::from_utf8_lossy(&o.stdout)
            .trim()
            .parse::<u64>()
            .unwrap_or(0),
        Err(_) => 0,
    }
}

/// 复制一个文件并校验 MD5：返回 (字节数, 源 md5, 目标 md5)
fn copy_one(src: &Path, dst: &Path, on_bytes: &mut dyn FnMut(u64)) -> std::io::Result<(u64, String, String)> {
    let mut f = File::open(src)?;
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut w = BufWriter::with_capacity(8 << 20, File::create(dst)?);
    let mut hasher = Md5::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut total = 0u64;
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        w.write_all(&buf[..n])?;
        total += n as u64;
        on_bytes(n as u64);
    }
    w.flush()?;
    drop(w);
    let src_md5 = hasher.hex();

    let mut r = File::open(dst)?;
    let mut h2 = Md5::new();
    loop {
        let n = r.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h2.update(&buf[..n]);
    }
    Ok((total, src_md5, h2.hex()))
}

/// 把卡上的照片/视频复制到目标目录，逐个校验 MD5。
/// 返回 (已拷文件数, 已拷字节, md5 不一致数, 秒, 人类可读结论)
#[tauri::command]
fn copy_card(
    app: tauri::AppHandle,
    src: String,
    dest: String,
    dry_run: bool,
) -> Result<String, String> {
    let src_root = PathBuf::from(&src);
    if !src_root.is_dir() {
        return Err(format!("源目录不存在：{}", src));
    }
    let mut files = Vec::new();
    walk_media(&src_root, 0, &mut files);
    if files.is_empty() {
        return Err("这个目录里没有找到照片或视频".into());
    }

    let mut total_bytes = 0u64;
    for f in &files {
        total_bytes += fs::metadata(f).map(|m| m.len()).unwrap_or(0);
    }

    let dest_root = PathBuf::from(&dest);
    let free = free_bytes(&dest_root);
    let need = total_bytes + total_bytes / 20 + (64 << 20); // 5% + 64MB 余量
    if free > 0 && free < need {
        let lack = (need - free) as f64 / 1073741824.0;
        return Err(format!(
            "空间不够：还差 {:.1} GB（需要 {:.1} GB，可用 {:.1} GB）",
            lack,
            need as f64 / 1073741824.0,
            free as f64 / 1073741824.0
        ));
    }

    if dry_run {
        return Ok(format!(
            "预检通过：{} 个文件 / {:.2} GB，目标盘可用 {:.1} GB",
            files.len(),
            total_bytes as f64 / 1073741824.0,
            free as f64 / 1073741824.0
        ));
    }

    let start = Instant::now();
    let (mut done, mut bytes, mut mismatch, mut errors) = (0u64, 0u64, 0u64, Vec::new());

    for f in &files {
        let name = f
            .strip_prefix(&src_root)
            .unwrap_or(f)
            .to_string_lossy()
            .to_string();
        let dst = dest_root.join(&name);
        if dst.exists() {
            errors.push(format!("已存在，没覆盖：{}", name));
            continue;
        }
        let mut cb = |n: u64| {
            bytes += n;
        };
        match copy_one(f, &dst, &mut cb) {
            Ok((size, a, b)) => {
                if a != b {
                    mismatch += 1;
                    errors.push(format!("校验不一致：{}", name));
                }
                done += 1;
                let _ = size;
            }
            Err(e) => errors.push(format!("复制失败：{}（{}）", name, e)),
        }
        let _ = app.emit(
            "card-progress",
            serde_progress(done, files.len() as u64, bytes, total_bytes),
        );
    }

    let secs = start.elapsed().as_secs();
    let mut msg = format!(
        "完成：{} 个文件 / {:.2} GB，用时 {} 秒",
        done,
        bytes as f64 / 1073741824.0,
        secs
    );
    if mismatch > 0 {
        msg.push_str(&format!("；{} 个文件校验不一致", mismatch));
    }
    if !errors.is_empty() {
        msg.push_str(&format!("；{} 个文件跳过/失败", errors.len()));
        for e in errors.iter().take(5) {
            msg.push_str(&format!("\n· {}", e));
        }
    }
    Ok(msg)
}

/// 进度用一个字符串化的小结构，前端按 JSON 解析；不引 serde 依赖。
fn serde_progress(done: u64, total: u64, bytes: u64, total_bytes: u64) -> String {
    format!(
        r#"{{"done":{},"total":{},"bytes":{},"totalBytes":{}}}"#,
        done, total, bytes, total_bytes
    )
}

/// 本地壁纸文件服务的端口（只监听 127.0.0.1）：场景/网页壁纸的渲染器从这里读
/// project.json / scene.pkg / index.html 等资源，避免 asset 协议的 CORS 与相对路径问题。
#[tauri::command]
fn scene_server_port() -> u16 {
    we_fileserve::file_server_port()
}

/// 扫描本机 Wallpaper Engine 库（Steam projects + 创意工坊），只读。
/// 返回 JSON 字符串，前端 JSON.parse；失败（比如没装 WE）也返回 ok:true + weFound:false，
/// 让界面能画空状态而不是弹错误。
#[tauri::command]
fn scan_wallpapers() -> String {
    we_scan::scan()
}

// ---------------------------------------------------------------- GPU 加速开关
//
// 渲染进程的 GPU 加速无法在运行时切换：必须在 WebView2 创建之前通过
// WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--disable-gpu 决定，所以这里把偏好写进
// app_config_dir()/gpu.json，下次启动时由 main() 读出来再决定环境变量。

/// 设置文件路径不依赖 AppHandle（main() 里还没有 app 实例），
/// 规则与 tauri 的 app_config_dir 一致：%APPDATA%/<bundle identifier>/gpu.json。
fn gpu_pref_path() -> Option<PathBuf> {
    let base = std::env::var_os("APPDATA")
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME"))
        .or_else(|| std::env::var_os("HOME"))?;
    Some(
        PathBuf::from(base)
            .join("studio.qtna.workbench")
            .join("gpu.json"),
    )
}

/// 读 GPU 偏好；文件不存在/内容异常时默认开启（和 0.3.0 的行为一致）。
fn read_gpu_pref() -> Option<bool> {
    let path = gpu_pref_path()?;
    let text = fs::read_to_string(path).ok()?;
    let compact: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    if compact.contains("\"enable\":true") {
        Some(true)
    } else if compact.contains("\"enable\":false") {
        Some(false)
    } else {
        None
    }
}

/// 建窗口之前调用：关掉 GPU 时给 WebView2 加 --disable-gpu。
/// 如果环境里已经有参数（例如调试用的 remote-debugging-port），追加而不是覆盖。
fn apply_gpu_env() {
    if read_gpu_pref().unwrap_or(true) {
        return;
    }
    let prev = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
    let merged = if prev.trim().is_empty() {
        "--disable-gpu".to_string()
    } else if prev.contains("--disable-gpu") {
        prev
    } else {
        format!("{} --disable-gpu", prev.trim())
    };
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged);
}

/// 前端读当前 GPU 偏好（null/缺省按开启处理）。
#[tauri::command]
fn get_gpu() -> bool {
    read_gpu_pref().unwrap_or(true)
}

/// 写入 GPU 偏好；下次启动生效（本进程的 WebView2 已经起来了，改不了）。
#[tauri::command]
fn set_gpu(enable: bool, app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法定位配置目录：{}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建配置目录：{}", e))?;
    let path = dir.join("gpu.json");
    fs::write(&path, format!("{{\"enable\":{}}}\n", enable))
        .map_err(|e| format!("写入 gpu.json 失败：{}", e))?;
    Ok(())
}

/// 导出交付包：WebView2 里 `a[download]` 不会真的落盘（点了等于没反应），
/// 所以由 Rust 把字节直接写进系统「下载」目录，并把真实路径回显给用户。
#[tauri::command]
fn save_export(name: String, bytes: Vec<u8>, app: tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let safe_name: String = name
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let safe_name = if safe_name.trim().is_empty() { "交付包.zip".to_string() } else { safe_name };
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| format!("无法定位下载目录：{}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建下载目录：{}", e))?;
    let mut path = dir.join(&safe_name);
    if path.exists() {
        let stem = safe_name.trim_end_matches(".zip").to_string();
        for i in 2..1000 {
            let candidate = dir.join(format!("{stem} ({i}).zip"));
            if !candidate.exists() {
                path = candidate;
                break;
            }
        }
    }
    fs::write(&path, bytes).map_err(|e| format!("写入失败：{}", e))?;
    Ok(path.to_string_lossy().to_string())
}

fn main() {
    // GPU 加速开关必须赶在 WebView2/窗口创建之前生效：
    // WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 是 WebView2 启动参数，运行时改不了。
    apply_gpu_env();

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_cards,
            scan_media,
            copy_card,
            scan_wallpapers,
            scene_server_port,
            get_gpu,
            set_gpu,
            save_export
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
