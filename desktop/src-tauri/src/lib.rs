//! RegTab 桌面版：只包含主窗口与托盘。速贴板是独立应用，不在这里。

use std::fs::OpenOptions;
use std::io::Write;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
};

fn log(message: &str) {
    let next_to_exe = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|dir| dir.join("regtab-desktop.log")));
    let fallback = std::env::temp_dir().join("regtab-desktop.log");
    for path in next_to_exe.into_iter().chain(std::iter::once(fallback)) {
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
            let _ = writeln!(file, "{message}");
            return;
        }
    }
}

fn focus_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let open_main = MenuItem::with_id(app, "open_main", "打开主窗口", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_main, &separator, &quit])?;

    let mut builder = TrayIconBuilder::with_id("regtab-tray")
        .tooltip("RegTab")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open_main" => focus_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                focus_main(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

pub fn run() {
    log("boot: 主程序启动");
    std::panic::set_hook(Box::new(|info| log(&format!("panic: {info}"))));

    tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();

            match build_tray(&handle) {
                Ok(()) => log("tray: 创建成功"),
                Err(error) => log(&format!("tray: 创建失败 {error}")),
            }

            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
                log("main: 已显示");
            } else {
                log("main: 窗口缺失");
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("RegTab 启动失败");
}