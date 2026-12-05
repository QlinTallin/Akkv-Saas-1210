//! Wallpaper Engine 本机库扫描（只读）。
//!
//! 只做三件事：
//!   1. 找 Steam 安装位置（注册表 / 常见路径）；
//!   2. 解析 libraryfolders.vdf 拿到所有 Steam 库；
//!   3. 在每库的 `steamapps/common/wallpaper_engine/projects/**` 与创意工坊
//!      `steamapps/workshop/content/431960/**` 里读 `project.json`。
//!
//! 不下载、不写入、不启动 WE。输出手写 JSON（与项目其余命令保持一致，不引 serde）。
//! 所有非本库的路径（file/preview 指到目录外）都会被丢弃，避免前端去读任意文件。

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

// ---------------------------------------------------------------- 极简 JSON

/// 只为了读 project.json 和写结果用的极简 JSON 值。
pub enum J {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<J>),
    Obj(Vec<(String, J)>),
}

impl J {
    fn get(&self, key: &str) -> Option<&J> {
        match self {
            J::Obj(kv) => kv.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    fn str_of(&self) -> Option<&str> {
        match self {
            J::Str(s) => Some(s.as_str()),
            _ => None,
        }
    }
    fn num_of(&self) -> Option<f64> {
        match self {
            J::Num(n) => Some(*n),
            J::Str(s) => s.trim().parse::<f64>().ok(),
            _ => None,
        }
    }
}

struct P<'a> {
    c: &'a [char],
    i: usize,
}

impl<'a> P<'a> {
    fn ws(&mut self) {
        while self.i < self.c.len() && self.c[self.i].is_whitespace() {
            self.i += 1;
        }
    }
    fn eat(&mut self, ch: char) -> bool {
        if self.i < self.c.len() && self.c[self.i] == ch {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn value(&mut self) -> Option<J> {
        self.ws();
        if self.i >= self.c.len() {
            return None;
        }
        match self.c[self.i] {
            '{' => {
                self.i += 1;
                let mut kv = Vec::new();
                loop {
                    self.ws();
                    if self.eat('}') {
                        break;
                    }
                    let k = self.string()?;
                    self.ws();
                    if !self.eat(':') {
                        return None;
                    }
                    let v = self.value()?;
                    kv.push((k, v));
                    self.ws();
                    let _ = self.eat(',');
                }
                Some(J::Obj(kv))
            }
            '[' => {
                self.i += 1;
                let mut arr = Vec::new();
                loop {
                    self.ws();
                    if self.eat(']') {
                        break;
                    }
                    arr.push(self.value()?);
                    self.ws();
                    let _ = self.eat(',');
                }
                Some(J::Arr(arr))
            }
            '"' => self.string().map(J::Str),
            't' => {
                for ch in "true".chars() {
                    if !self.eat(ch) {
                        return None;
                    }
                }
                Some(J::Bool(true))
            }
            'f' => {
                for ch in "false".chars() {
                    if !self.eat(ch) {
                        return None;
                    }
                }
                Some(J::Bool(false))
            }
            'n' => {
                for ch in "null".chars() {
                    if !self.eat(ch) {
                        return None;
                    }
                }
                Some(J::Null)
            }
            _ => {
                let start = self.i;
                while self.i < self.c.len()
                    && (self.c[self.i].is_ascii_digit()
                        || matches!(self.c[self.i], '-' | '+' | '.' | 'e' | 'E'))
                {
                    self.i += 1;
                }
                let s: String = self.c[start..self.i].iter().collect();
                s.parse::<f64>().ok().map(J::Num)
            }
        }
    }
    fn string(&mut self) -> Option<String> {
        if !self.eat('"') {
            return None;
        }
        let mut out = String::new();
        while self.i < self.c.len() {
            let ch = self.c[self.i];
            self.i += 1;
            match ch {
                '"' => return Some(out),
                '\\' => {
                    let e = *self.c.get(self.i)?;
                    self.i += 1;
                    match e {
                        'n' => out.push('\n'),
                        't' => out.push('\t'),
                        'r' => out.push('\r'),
                        'b' => out.push('\u{8}'),
                        'f' => out.push('\u{c}'),
                        'u' => {
                            let hex: String = self.c[self.i..(self.i + 4).min(self.c.len())].iter().collect();
                            self.i = (self.i + 4).min(self.c.len());
                            if let Ok(mut cp) = u32::from_str_radix(&hex, 16) {
                                // 代理对
                                if (0xD800..=0xDBFF).contains(&cp)
                                    && self.c.get(self.i) == Some(&'\\')
                                    && self.c.get(self.i + 1) == Some(&'u')
                                {
                                    let hex2: String =
                                        self.c[(self.i + 2)..(self.i + 6).min(self.c.len())].iter().collect();
                                    if let Ok(lo) = u32::from_str_radix(&hex2, 16) {
                                        self.i = (self.i + 6).min(self.c.len());
                                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                                    }
                                }
                                out.push(char::from_u32(cp).unwrap_or('\u{FFFD}'));
                            }
                        }
                        other => out.push(other),
                    }
                }
                _ => out.push(ch),
            }
        }
        None
    }
}

fn parse_json(text: &str) -> Option<J> {
    let chars: Vec<char> = text.chars().collect();
    let mut p = P { c: &chars, i: 0 };
    p.value()
}

fn jesc(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for ch in s.chars() {
        match ch {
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

// ---------------------------------------------------------------- Steam 定位

/// 注册表里读 SteamPath；`reg query` 失败就当没装。
fn steam_from_registry() -> Option<PathBuf> {
    for key in [
        r"HKCU\Software\Valve\Steam",
        r"HKLM\Software\WOW6432Node\Valve\Steam",
        r"HKLM\Software\Valve\Steam",
    ] {
        let out = Command::new("reg").args(["query", key, "/v", "SteamPath"]).output();
        if let Ok(o) = out {
            let text = String::from_utf8_lossy(&o.stdout);
            for line in text.lines() {
                if let Some(pos) = line.find("REG_SZ") {
                    let p = line[pos + 6..].trim();
                    if !p.is_empty() {
                        // Steam 常写成 C:/Program Files (x86)/Steam，统一成反斜杠
                        return Some(PathBuf::from(p.replace('/', "\\")));
                    }
                }
            }
        }
    }
    None
}

fn probe_dirs() -> Vec<PathBuf> {
    [
        r"C:\Program Files (x86)\Steam",
        r"C:\Program Files\Steam",
        r"D:\Steam",
        r"D:\SteamLibrary",
        r"E:\SteamLibrary",
        r"F:\SteamLibrary",
    ]
    .iter()
    .map(PathBuf::from)
    .filter(|p| p.is_dir())
    .collect()
}

pub(crate) fn steam_roots() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    if let Some(p) = steam_from_registry() {
        if p.is_dir() && !out.iter().any(|x| same_path(x, &p)) {
            out.push(p);
        }
    }
    for p in probe_dirs() {
        if !out.iter().any(|x| same_path(x, &p)) {
            out.push(p);
        }
    }
    // 只有含 steamapps 的才算
    out.retain(|p| p.join("steamapps").is_dir() || p.join("steam.exe").is_file());
    out
}

fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy())
}

/// 从 vdf 文本里抠出所有 `"path" "..."`。
fn vdf_paths(text: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        if !t.starts_with("\"path\"") {
            continue;
        }
        let Some(first) = t.find('"') else { continue };
        let rest = &t[first + 6..];
        let Some(q1) = rest.find('"') else { continue };
        let after = &rest[q1 + 1..];
        let Some(q2) = after.find('"') else { continue };
        let val = &after[q2 + 1..];
        let Some(q3) = val.find('"') else { continue };
        let raw = &val[..q3];
        let unescaped = raw.replace("\\\\", "\\");
        if !unescaped.is_empty() {
            out.push(PathBuf::from(unescaped));
        }
    }
    out
}

pub(crate) fn libraries(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut libs: Vec<PathBuf> = roots.to_vec();
    let mut i = 0;
    // 多轮：每个库自己也可能带 libraryfolders.vdf
    while i < libs.len() && i < 32 {
        let lib = libs[i].clone();
        i += 1;
        for rel in ["steamapps/libraryfolders.vdf", "config/libraryfolders.vdf"] {
            let f = lib.join(rel);
            if let Ok(text) = fs::read_to_string(&f) {
                for p in vdf_paths(&text) {
                    if p.is_dir() && !libs.iter().any(|x| same_path(x, &p)) {
                        libs.push(p);
                    }
                }
            }
        }
    }
    libs
}

// ---------------------------------------------------------------- 壁纸项目

struct Item {
    title: String,
    kind: String,  // video | web | scene | image | application
    dir: PathBuf,
    file: Option<PathBuf>,    // 主文件（video/web 播放用；scene 为 scene.pkg/scene.json）
    preview: Option<PathBuf>, // 预览图
    workshopid: String,
    size: u64,
    source: String, // project | workshop
}

fn inside(dir: &Path, p: &Path) -> bool {
    let d = dir.to_string_lossy().to_lowercase();
    let q = p.to_string_lossy().to_lowercase();
    q.starts_with(&d)
}

fn resolve(dir: &Path, rel: &str) -> Option<PathBuf> {
    let rel = rel.trim().replace('/', "\\");
    if rel.is_empty() || rel.contains("..") || rel.starts_with('\\') {
        return None;
    }
    let p = dir.join(&rel);
    if p.is_file() && inside(dir, &p) {
        Some(p)
    } else {
        None
    }
}

fn infer_kind(declared: &str, main: Option<&Path>, preset_image: Option<&str>, category: &str) -> String {
    let d = declared.to_ascii_lowercase();
    if ["video", "web", "scene", "application"].contains(&d.as_str()) {
        return d;
    }
    // 创意工坊里有一类 "Asset"（script.json / 依赖包），没有 type 字段，本来就不是能直接放的壁纸。
    // 明确按 category 标成 application，而不是按 .json 扩展名猜成 scene 去骗用户。
    if category.trim().eq_ignore_ascii_case("asset") {
        return "application".to_string();
    }
    let ext = main
        .and_then(|p| p.extension())
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "webm" | "mov" | "m4v" | "avi" | "mkv" => "video",
        "html" | "htm" => "web",
        "pkg" | "json" => "scene",
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" => "image",
        "exe" => "application",
        _ => {
            if preset_image.is_some() {
                if main.is_some() { "scene" } else { "image" }
            } else if main.is_some() {
                "scene"
            } else {
                "application"
            }
        }
    }
    .to_string()
}

fn dir_size(dir: &Path, depth: u32) -> u64 {
    if depth > 8 {
        return 0;
    }
    let Ok(rd) = fs::read_dir(dir) else { return 0 };
    let mut total = 0u64;
    for e in rd.flatten() {
        let p = e.path();
        match e.metadata() {
            Ok(md) if md.is_dir() => total += dir_size(&p, depth + 1),
            Ok(md) if md.is_file() => total += md.len(),
            _ => {}
        }
    }
    total
}

fn scan_project_json(dir: &Path, source: &str) -> Option<Item> {
    let text = fs::read_to_string(dir.join("project.json")).ok()?;
    let root = parse_json(&text)?;
    let title = root
        .get("title")
        .and_then(|v| v.str_of())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default());
    let declared = root.get("type").and_then(|v| v.str_of()).unwrap_or("").to_string();
    let category = root.get("category").and_then(|v| v.str_of()).unwrap_or("").to_string();
    let file_rel = root.get("file").and_then(|v| v.str_of()).unwrap_or("");
    let preset_image = root
        .get("preset")
        .and_then(|v| v.get("image"))
        .and_then(|v| v.str_of())
        .map(|s| s.to_string());

    let mut main = resolve(dir, file_rel);
    if main.is_none() {
        if let Some(img) = preset_image.as_deref() {
            main = resolve(dir, img);
        }
    }
    let kind = infer_kind(&declared, main.as_deref(), preset_image.as_deref(), &category);

    // 场景类：project.json 里 file 可能是 scene.json；缺省时按 scene.pkg → scene.json 找
    if kind == "scene" && main.is_none() {
        for cand in ["scene.pkg", "scene.json"] {
            if let Some(p) = resolve(dir, cand) {
                main = Some(p);
                break;
            }
        }
    }
    // scene.json 的场景在 WebWallGL 里装配不了（需要 pkg 或完整引擎），
    // 前端根据主文件扩展名标注「场景类暂不支持」。
    let preview_rel = root.get("preview").and_then(|v| v.str_of()).unwrap_or("");
    let mut preview = resolve(dir, preview_rel);
    if preview.is_none() {
        if let Some(p) = preview_rel
            .is_empty()
            .then(|| main.clone())
            .flatten()
        {
            if matches!(
                p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()),
                Some(ref e) if ["jpg", "jpeg", "png", "gif", "webp", "bmp"].contains(&e.as_str())
            ) {
                preview = Some(p);
            }
        }
    }
    let workshopid = root
        .get("workshopid")
        .and_then(|v| v.num_of())
        .map(|n| format!("{}", n as u64))
        .or_else(|| {
            if source == "workshop" {
                dir.file_name().map(|n| n.to_string_lossy().to_string())
            } else {
                None
            }
        })
        .unwrap_or_default();
    let size = dir_size(dir, 0);
    Some(Item {
        title,
        kind,
        dir: dir.to_path_buf(),
        file: main,
        preview,
        workshopid,
        size,
        source: source.to_string(),
    })
}

/// 递归找 project.json；workshop 每个 item 目录一个。
fn walk_projects(dir: &Path, depth: u32, source: &str, out: &mut Vec<Item>) {
    if depth > 7 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    let entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    for p in &entries {
        if p.is_dir() {
            walk_projects(p, depth + 1, source, out);
        }
    }
    if dir.join("project.json").is_file() {
        if let Some(it) = scan_project_json(dir, source) {
            out.push(it);
        }
    }
}

pub(crate) fn find_we_dirs(libs: &[PathBuf]) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let mut we: Vec<PathBuf> = Vec::new();
    let mut workshop: Vec<PathBuf> = Vec::new();
    for lib in libs {
        let w = lib.join(r"steamapps\common\wallpaper_engine");
        if w.is_dir() && !we.iter().any(|x| same_path(x, &w)) {
            we.push(w);
        }
        let ws = lib.join(r"steamapps\workshop\content\431960");
        if ws.is_dir() && !workshop.iter().any(|x| same_path(x, &ws)) {
            workshop.push(ws);
        }
    }
    (we, workshop)
}

// ---------------------------------------------------------------- 对外命令

/// 安全加固（0.6.10）：asset 协议 scope 需要的「扫描到的壁纸库根目录」。
///
/// 由 main.rs 在启动与每次重新扫描时逐个 `allow_directory(..., true)`，这样
/// `asset:` 协议只对 Wallpaper Engine 主目录和创意工坊 431960 目录放行，
/// 不再像旧的 `"**"` 那样放行整块磁盘。路径完全由 Steam 库发现逻辑决定，
/// 不写死盘符，所以换机器/换库位置也能用。
pub fn asset_scope_dirs() -> Vec<PathBuf> {
    let roots = steam_roots();
    let libs = libraries(&roots);
    let (we_dirs, workshop_dirs) = find_we_dirs(&libs);
    let mut out: Vec<PathBuf> = Vec::new();
    for we in &we_dirs {
        if we.is_dir() && !out.iter().any(|x| same_path(x, we)) {
            out.push(we.clone());
        }
    }
    for ws in &workshop_dirs {
        if ws.is_dir() && !out.iter().any(|x| same_path(x, ws)) {
            out.push(ws.clone());
        }
    }
    out
}

pub fn scan() -> String {
    let roots = steam_roots();
    let libs = libraries(&roots);
    let (we_dirs, workshop_dirs) = find_we_dirs(&libs);

    // 创意工坊里「订阅条目」的总数：每个 item id 一个目录。有 78 个条目但只有 20 个带
    // project.json 是正常的（其余是依赖/素材/被下架内容），这个数字直接告诉用户，
    // 免得把「扫描不到」误当成扫描器坏了。
    let mut workshop_item_dirs: usize = 0;
    for ws in &workshop_dirs {
        if let Ok(rd) = fs::read_dir(ws) {
            workshop_item_dirs += rd.flatten().filter(|e| e.path().is_dir()).count();
        }
    }

    let mut items: Vec<Item> = Vec::new();
    for we in &we_dirs {
        walk_projects(&we.join("projects"), 0, "project", &mut items);
    }
    for ws in &workshop_dirs {
        walk_projects(ws, 0, "workshop", &mut items);
    }
    // 去重（同一目录只留一次）并按标题排序，前端展示稳定
    items.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    items.dedup_by(|a, b| same_path(&a.dir, &b.dir));
    let project_items = items.iter().filter(|i| i.source == "project").count();
    let workshop_projects = items.iter().filter(|i| i.source == "workshop").count();

    let mut out = String::new();
    out.push_str("{\"ok\":true");
    out.push_str(&format!(",\"steamFound\":{}", if !roots.is_empty() { "true" } else { "false" }));
    out.push_str(&format!(",\"weFound\":{}", if !we_dirs.is_empty() || workshop_projects > 0 { "true" } else { "false" }));
    // 主程序是否装了：创意工坊内容可以单独下载，但要真正播放 scene 需要 WE 的引擎文件。
    out.push_str(&format!(",\"mainFound\":{}", if !we_dirs.is_empty() { "true" } else { "false" }));
    out.push_str(&format!(",\"workshopItems\":{}", workshop_item_dirs));
    out.push_str(&format!(",\"workshopProjects\":{}", workshop_projects));
    out.push_str(&format!(",\"projectItems\":{}", project_items));
    out.push_str(",\"steamPath\":");
    out.push_str(&match roots.first() {
        Some(p) => format!("\"{}\"", jesc(&p.to_string_lossy())),
        None => "null".to_string(),
    });
    out.push_str(",\"libraries\":[");
    let lib_strs: Vec<String> = libs
        .iter()
        .map(|p| format!("\"{}\"", jesc(&p.to_string_lossy())))
        .collect();
    out.push_str(&lib_strs.join(","));
    out.push(']');
    out.push_str(",\"wePaths\":[");
    let we_strs: Vec<String> = we_dirs
        .iter()
        .map(|p| format!("\"{}\"", jesc(&p.to_string_lossy())))
        .collect();
    out.push_str(&we_strs.join(","));
    out.push_str("],\"items\":[");
    let mut parts: Vec<String> = Vec::with_capacity(items.len());
    for it in &items {
        parts.push(format!(
            "{{\"title\":\"{}\",\"type\":\"{}\",\"dir\":\"{}\",\"file\":{},\"preview\":{},\"workshopid\":\"{}\",\"size\":{},\"source\":\"{}\"}}",
            jesc(&it.title),
            it.kind,
            jesc(&it.dir.to_string_lossy()),
            match &it.file {
                Some(p) => format!("\"{}\"", jesc(&p.to_string_lossy())),
                None => "null".to_string(),
            },
            match &it.preview {
                Some(p) => format!("\"{}\"", jesc(&p.to_string_lossy())),
                None => "null".to_string(),
            },
            jesc(&it.workshopid),
            it.size,
            it.source,
        ));
    }
    out.push_str(&parts.join(","));
    out.push_str("]}");
    out
}

#[cfg(test)]
mod tests {
    /// 扫描本机并把结果打印出来，方便人工核对（不依赖具体机器内容，所以不断言数量）。
    #[test]
    fn dump_scan() {
        let s = super::scan();
        assert!(s.starts_with("{\"ok\":true"));
        assert!(s.contains("\"items\":["));
        println!("{}", s);
    }
}
