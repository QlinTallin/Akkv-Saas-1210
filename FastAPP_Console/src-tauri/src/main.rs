#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::Path;

/// 递归统计目录（限 5 层，避免某些卡里超深的目录树把界面卡住）
fn walk(dir: &Path, depth: u32, files: &mut u64, bytes: &mut u64) {
    if depth > 5 {
        return;
    }
    let rd = match fs::read_dir(dir) {
        Ok(v) => v,
        Err(_) => return,
    };
    for e in rd.flatten() {
        let p = e.path();
        match e.metadata() {
            Ok(md) if md.is_dir() => walk(&p, depth + 1, files, bytes),
            Ok(md) => {
                *files += 1;
                *bytes += md.len();
            }
            Err(_) => {}
        }
    }
}

/// 扫描 D: ~ Z: 里带 DCIM 的卷，返回 (盘符, DCIM 路径, 文件数, 字节数)
///
/// 只读不写、只统计不复制。摄像机/相机存照片的位置几乎都是 `<盘>:\DCIM`，
/// 所以拿它当"插了一张记录卡"的判据，不用枚举设备类型（那要额外的系统 API）。
#[tauri::command]
fn list_cards() -> Vec<(String, String, u64, u64)> {
    let mut out = Vec::new();
    for c in b'D'..=b'Z' {
        let letter = (c as char).to_string();
        let dcim = format!("{}:\\DCIM", letter);
        let p = Path::new(&dcim);
        if p.is_dir() {
            let (mut f, mut b) = (0u64, 0u64);
            walk(p, 0, &mut f, &mut b);
            out.push((letter, dcim, f, b));
        }
    }
    out
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![list_cards])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
