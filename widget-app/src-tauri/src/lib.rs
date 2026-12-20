//! RegTab 速贴板：一个独立的无边框悬浮窗。
//! 托盘常驻，`Ctrl+Alt+R` 显示/收起；点 × 只隐藏不退出。

use std::fs::OpenOptions;
use std::io::Write;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn log(message: &str) {
    let next_to_exe = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|dir| dir.join("regtab-widget.log")));
    let fallback = std::env::temp_dir().join("regtab-widget.log");
    for path in next_to_exe.into_iter().chain(std::iter::once(fallback)) {
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
            let _ = writeln!(file, "{message}");
            return;
        }
    }
}

fn toggle(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("widget") else {
        log("toggle: 找不到窗口");
        return;
    };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
    } else {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "显示速贴板  Ctrl+Alt+R", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &separator, &quit])?;

    let mut builder = TrayIconBuilder::with_id("regtab-widget-tray")
        .tooltip("RegTab 速贴板")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => toggle(app),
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
                toggle(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

pub fn run() {
    log("boot: 速贴板启动");
    std::panic::set_hook(Box::new(|info| log(&format!("panic: {info}"))));

    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyR);

    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle(app);
                    }
                })
                .build(),
        )
        .on_window_event(|window, event| {
            // 点 × 只隐藏，不退出进程
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
                log("close-requested: 已隐藏而不是退出");
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();

            match handle.global_shortcut().register(shortcut) {
                Ok(()) => log("hotkey: 注册成功 Ctrl+Alt+R"),
                Err(error) => log(&format!("hotkey: 注册失败 {error}")),
            }

            match build_tray(&handle) {
                Ok(()) => log("tray: 创建成功"),
                Err(error) => log(&format!("tray: 创建失败 {error}")),
            }

            if let Some(window) = handle.get_webview_window("widget") {
                let _ = window.show();
                let _ = window.set_focus();
                log("window: 已显示");
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("速贴板启动失败");
}