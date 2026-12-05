fn main() {
    // Tauri 2 起，连应用自己的命令也走 IPC 权限（ACL）：
    // 只有在这里登记的命令才会生成 `allow-<command>` 权限，capabilities 才能授权。
    // 不登记的话前端 invoke() 会统一报 “xxx not allowed. Plugin not found”。
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "list_cards",
                "scan_media",
                "copy_card",
                "scan_wallpapers",
                "scene_server_port",
                "get_gpu",
                "set_gpu",
                "save_export",
                // 关闭主窗口的行为（最小化到托盘 / 直接退出）由前端设置页决定，
                // 通过这条命令把布尔值同步给 Rust 侧，所以要一起过 ACL。
                "set_close_to_tray",
                // LrC 插件本地桥：前端把 admin token / 后端地址写进桥的内存全局，
                // 设置页显示桥状态、安装/打开插件目录。
                "set_bridge_session",
                "bridge_status",
                "plugin_status",
                "pick_plugin_install_dir",
                "install_lr_plugin",
                "install_lr_plugin_to_documents",
                "open_plugin_dir",
            ]),
        ),
    )
    .expect("tauri-build failed");
}
