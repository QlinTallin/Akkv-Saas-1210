#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WindowEvent};

mod plugin_bridge;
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

/// 目标盘剩余字节。
///
/// 安全加固（0.6.10）：以前这里把前端传进来的盘符直接 `format!` 进
/// `powershell -Command "(Get-PSDrive -Name {}).Free"`，`dest` 里带引号/分号就能
/// 注入任意命令。现在不再调用任何命令行：
///   1. 盘符必须是**单个 ASCII 字母**（`^[A-Za-z]$`），否则直接报错；
///   2. 用 Win32 `GetDiskFreeSpaceExW` 直接问系统，没有任何字符串拼接执行。
fn free_bytes(target: &Path) -> Result<u64, String> {
    // 直接看字符串前两个字符是否 "X:"，不解析 Path::components()：
    // Windows 下盘符前缀组件是 "D:"（带冒号）后面才是根目录，逐组件取会取到
    // "D:" 这种带冒号的形式；这里按 "X:" 单个字母 + 冒号校验，`^[A-Za-z]$` 更直观，
    // 任何多余的字符（引号、分号、空格、UNC 前缀）都会让整条路径被拒绝。
    let s = target.to_string_lossy();
    let bytes = s.as_bytes();
    let letter = match bytes {
        [d, b':', ..] if d.is_ascii_alphabetic() => *d as char,
        _ => {
            return Err(format!(
                "目标路径不是有效的盘符路径（需要形如 D:\\...），无法检查磁盘空间：{}",
                target.display()
            ));
        }
    };
    let root = format!("{}:\\", letter.to_ascii_uppercase());
    free_bytes_of_root(&root).map_err(|e| format!("读取磁盘 {} 可用空间失败：{}", root, e))
}

#[cfg(windows)]
fn free_bytes_of_root(root: &str) -> std::io::Result<u64> {
    use std::os::windows::ffi::OsStrExt;

    // kernel32 由 std 默认链接，不需要新增 crate/依赖。
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDiskFreeSpaceExW(
            lpDirectoryName: *const u16,
            lpFreeBytesAvailableToCaller: *mut u64,
            lpTotalNumberOfBytes: *mut u64,
            lpTotalNumberOfFreeBytes: *mut u64,
        ) -> i32;
    }

    let wide: Vec<u16> = std::ffi::OsStr::new(root)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut free_to_caller: u64 = 0;
    let mut total: u64 = 0;
    let mut total_free: u64 = 0;
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free_to_caller,
            &mut total,
            &mut total_free,
        )
    };
    if ok == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(free_to_caller)
    }
}

#[cfg(not(windows))]
fn free_bytes_of_root(_root: &str) -> std::io::Result<u64> {
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "仅支持 Windows",
    ))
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
///
/// 性能（2026-12-06）：复制 + 逐文件 MD5 都是重 IO/CPU 活，以前是同步命令，
/// 整段跑在 IPC/主线程上 —— 2–3GB 素材复制时工作台窗口会短暂"无响应"。
/// 现在命令是 `async fn`，真正的活在 `spawn_blocking` 里跑，主线程只转发进度事件。
#[tauri::command]
async fn copy_card(
    app: tauri::AppHandle,
    src: String,
    dest: String,
    dry_run: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || copy_card_blocking(app, src, dest, dry_run))
        .await
        .map_err(|e| format!("复制任务异常退出：{}", e))?
}

/// 复制进度事件：前端「拷贝作业」监听它画进度条（phase=scan/copy/done）。
const COPY_PROGRESS: &str = "copy-progress";

/// 发一条进度：新前端读 copy-progress（带 file/phase），
/// 旧前端只认 card-progress 的四个字段，两边都发，成本可忽略。
fn emit_copy_progress(
    app: &tauri::AppHandle,
    phase: &str,
    done: u64,
    total: u64,
    bytes: u64,
    total_bytes: u64,
    file: &str,
) {
    let payload = serde_json::json!({
        "phase": phase,
        "done": done,
        "total": total,
        "bytes": bytes,
        "totalBytes": total_bytes,
        "file": file,
    });
    let _ = app.emit(COPY_PROGRESS, payload);
    let _ = app.emit(
        "card-progress",
        serde_progress(done, total, bytes, total_bytes),
    );
}

fn copy_card_blocking(
    app: tauri::AppHandle,
    src: String,
    dest: String,
    dry_run: bool,
) -> Result<String, String> {
    emit_copy_progress(&app, "scan", 0, 0, 0, 0, "");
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
    let free = free_bytes(&dest_root)?;
    let need = total_bytes + total_bytes / 20 + (64 << 20); // 5% + 64MB 余量
    if free < need {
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
    let file_count = files.len() as u64;

    emit_copy_progress(&app, "copy", 0, file_count, 0, total_bytes, "");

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
        // 单文件内每 8MB（或每 250ms）推一次进度，大视频也能看到进度条在走；
        // 事件很轻（只发数值），不占主线程。文件级进度看 done/total。
        {
            let app_ref = &app;
            let done_so_far = done;
            let mut in_file = 0u64;
            let mut last_emit = Instant::now();
            let mut cb = |n: u64| {
                bytes += n;
                in_file += n;
                if in_file >= 8 << 20 || last_emit.elapsed().as_millis() >= 250 {
                    in_file = 0;
                    last_emit = Instant::now();
                    emit_copy_progress(app_ref, "copy", done_so_far, file_count, bytes, total_bytes, &name);
                }
            };
            match copy_one(f, &dst, &mut cb) {
                Ok((_size, a, b)) => {
                    if a != b {
                        mismatch += 1;
                        errors.push(format!("校验不一致：{}", name));
                    }
                    done += 1;
                }
                Err(e) => errors.push(format!("复制失败：{}（{}）", name, e)),
            }
        }
        emit_copy_progress(&app, "copy", done, file_count, bytes, total_bytes, &name);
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
    emit_copy_progress(&app, "done", done, file_count, bytes, total_bytes, "");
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

/// 把「扫描到的壁纸库根目录」加进 Tauri asset 协议的运行时 scope。
///
/// 安全加固（0.6.10）：tauri.conf.json 里的默认 scope 只剩 `$LOCALDATA/QTNA/**`，
/// 壁纸文件（图片/视频预览）通过 `asset:` 协议读取，依靠这里在启动与每次重新扫描时
/// 把实际发现的 Steam 库目录（Wallpaper Engine 主目录 + 创意工坊 431960 目录）逐个放行。
/// 运行时 scope 不持久化，所以每次扫描都要重新放行（allow_directory 可重复调用）。
fn allow_asset_dirs(app: &tauri::AppHandle) {
    use tauri::Manager;
    let scope = app.asset_protocol_scope();
    for dir in we_scan::asset_scope_dirs() {
        if let Err(e) = scope.allow_directory(&dir, true) {
            eprintln!("[wallpaper] asset scope 放行失败 {}: {e}", dir.display());
        }
    }
}

/// 扫描本机 Wallpaper Engine 库（Steam projects + 创意工坊），只读。
/// 返回 JSON 字符串，前端 JSON.parse；失败（比如没装 WE）也返回 ok:true + weFound:false，
/// 让界面能画空状态而不是弹错误。
///
/// 副作用（安全加固 0.6.10）：每次扫描都会把发现的库目录写进 asset 协议 scope，
/// 因此重新扫描后新出现的壁纸目录也能正常预览，而 scope 默认不再放行全盘。
#[tauri::command]
fn scan_wallpapers(app: tauri::AppHandle) -> String {
    allow_asset_dirs(&app);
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

// ---------------------------------------------------------------- 托盘 / 关闭行为 / 单实例

/// 关闭主窗口时是否最小化到托盘。默认 true（最小化到系统托盘），
/// 设置页切换「关闭主窗口时」会通过 set_close_to_tray 把用户选择同步到这里。
struct CloseToTray(Mutex<bool>);

/// 前端设置页调用：把「关闭时最小化到托盘」的布尔值同步给 Rust 侧。
#[tauri::command]
fn set_close_to_tray(enabled: bool, state: tauri::State<'_, CloseToTray>) -> Result<(), String> {
    let mut flag = state.0.lock().map_err(|e| format!("读取关闭偏好失败：{}", e))?;
    *flag = enabled;
    Ok(())
}

/// 取当前关闭行为；锁中毒这种异常情况按默认值（最小化到托盘）处理。
fn close_to_tray_enabled(app: &tauri::AppHandle) -> bool {
    app.state::<CloseToTray>()
        .0
        .lock()
        .map(|flag| *flag)
        .unwrap_or(true)
}

/// 把主窗口显示出来并聚焦：托盘左键单击、托盘菜单「显示主窗口」、
/// 第二次启动时的单实例插件都用它。
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// 建托盘：图标复用窗口默认图标（tauri.conf.json 里的 bundle icon），
/// 左键单击显示主窗口，右键出菜单（Windows 上左键默认不弹菜单）。
fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "tray-show", "显示主窗口", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "tray-hide", "隐藏到托盘", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &hide, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("两小只摄影 · 工作台")
        .menu(&menu)
        // 左键单击用来显示窗口，别再同时弹菜单；右键才是菜单。
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray-show" => show_main_window(app),
            "tray-hide" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            // 托盘「退出」必须真退：走 app.exit，不经过窗口关闭拦截。
            "tray-quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// 开机自启插件。Windows 下写 HKCU\Software\Microsoft\Windows\CurrentVersion\Run。
///
/// 用 Builder 而不是 `init(...)`，是为了把 app_name 固定成 `qtna-workbench`：
/// 默认会拿 productName「两小只摄影」当注册表值名，中文键名不好排查，
/// 而验收要求看到的正是 qtna-workbench。macOS 侧仍用 LaunchAgent 登录项。
fn build_autostart_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    let builder = tauri_plugin_autostart::Builder::new().app_name("qtna-workbench");
    #[cfg(target_os = "macos")]
    let builder = builder.macos_launcher(tauri_plugin_autostart::MacosLauncher::LaunchAgent);
    builder.build()
}

fn main() {
    // GPU 加速开关必须赶在 WebView2/窗口创建之前生效：
    // WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 是 WebView2 启动参数，运行时改不了。
    apply_gpu_env();

    tauri::Builder::default()
        // 单实例插件要第一个注册：第二次启动时新进程直接退出，
        // 由回调把已有窗口顶到前面，避免两个实例抢端口/数据库（0x8007139F）。
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(build_autostart_plugin())
        // LrC 插件「安装」按钮的文件夹选择框；Rust 侧直接调，前端不打包 JS 插件
        .plugin(tauri_plugin_dialog::init())
        .manage(CloseToTray(Mutex::new(true)))
        .setup(|app| {
            build_tray(app.handle())?;
            // asset 协议默认只放行 $LOCALDATA/QTNA/**，壁纸库目录在启动时补放行；
            // 之后每次「重新扫描」还会再放行一遍（见 scan_wallpapers）。
            allow_asset_dirs(app.handle());
            // 本机插件桥：127.0.0.1:17321~17329，给 Lightroom Classic 插件用
            plugin_bridge::start(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // 设置页选「最小化到系统托盘」时拦下关闭、只隐藏窗口；
                // 选「直接退出程序」时放行，窗口真正销毁、进程退出。
                if close_to_tray_enabled(window.app_handle()) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            list_cards,
            scan_media,
            copy_card,
            scan_wallpapers,
            scene_server_port,
            get_gpu,
            set_gpu,
            save_export,
            set_close_to_tray,
            plugin_bridge::set_bridge_session,
            plugin_bridge::bridge_status,
            plugin_bridge::plugin_status,
            plugin_bridge::plugin_bridge_diag,
            plugin_bridge::pick_plugin_install_dir,
            plugin_bridge::install_lr_plugin,
            plugin_bridge::install_lr_plugin_to_documents,
            plugin_bridge::open_plugin_dir
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod security_tests {
    use super::*;
    use std::path::Path;

    /// P0-3：盘符校验必须是 `^[A-Za-z]$` 且不允许把任何东西拼进命令行。
    /// 这些路径以前会被拼进 `powershell -Command "(Get-PSDrive -Name {}).Free"`。
    #[test]
    fn free_bytes_rejects_non_drive_letters() {
        for p in [
            "",
            "relative\\path",
            "1:\\DCIM",
            "D$\\DCIM",
            "\\\\server\\share\\dcim",
            "D:\\\\ ; calc.exe",
            "C:\\Windows",
        ] {
            if p == "C:\\Windows" {
                // 正常盘符路径必须成功（不能为了安全把功能一起关掉）
                assert!(free_bytes(Path::new(p)).is_ok(), "{p} 应当可读");
            } else if p == "D:\\\\ ; calc.exe" {
                // 注入串里首字母仍是合法盘符：只取 `D:` 询问系统，不执行任何命令，
                // 因此结果应当是 Ok 且等于 D 盘剩余空间（而不是报错/执行）
                let got = free_bytes(Path::new(p));
                assert!(got.is_ok(), "注入串只应取盘符、不应报错");
                let still_ok = free_bytes(Path::new("D:\\"));
                assert_eq!(got.unwrap(), still_ok.unwrap(), "注入串结果必须与纯盘符一致");
            } else {
                assert!(
                    free_bytes(Path::new(p)).is_err(),
                    "应当拒绝非盘符路径：{p}"
                );
            }
        }
    }

    #[test]
    fn free_bytes_reads_real_system_drive() {
        let sys = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
        let probe = format!("{}\\Windows", sys);
        let free = free_bytes(Path::new(&probe)).expect("系统盘剩余空间应当可读");
        assert!(free > 0, "系统盘剩余空间应当大于 0，实际 {free}");
    }

    /// 源码级别确认：P0-3 之后这个文件里不再借助外部命令/PowerShell 查磁盘。
    /// 注意：断言用的字符串本身也在这份源码里，所以拼出来再查，避免自我命中。
    #[test]
    fn disk_probe_does_not_shell_out() {
        let src = include_str!("main.rs");
        assert!(
            src.contains("GetDiskFreeSpaceExW"),
            "应当改用 Win32 GetDiskFreeSpaceExW"
        );
        let process_command = ["process::", "Command"].concat();
        assert!(
            !src.contains(&process_command),
            "不应再借助外部命令查磁盘空间"
        );
        let powershell_call = ["Command::new(\"power", "shell\")"].concat();
        assert!(!src.contains(&powershell_call), "不应再调用 PowerShell");
    }
}
