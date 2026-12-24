use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};

/// True while the splash window is downloading/installing an update.
/// While set, "open Duet" (tray, second launch) focuses the splash
/// progress window instead of showing the main window mid-install.
static UPDATING: AtomicBool = AtomicBool::new(false);

/// True when this process was started by autostart with `--minimized`:
/// Duet starts hidden in the tray and only the silent update check runs.
static MINIMIZED_START: AtomicBool = AtomicBool::new(false);

/// Called by the splash window around download/install. Only the splash
/// window may flip this, so main/pip content cannot fake an update state.
#[tauri::command]
fn set_updating(window: tauri::WebviewWindow, updating: bool) {
    if window.label() == "splash" {
        UPDATING.store(updating, Ordering::SeqCst);
    }
}

/// Called by the splash window on startup to learn whether it must stay
/// hidden and keep the main window in the tray after the update check.
#[tauri::command]
fn is_minimized_start() -> bool {
    MINIMIZED_START.load(Ordering::SeqCst)
}

fn show_main_window(app: &tauri::AppHandle) {
    if UPDATING.load(Ordering::SeqCst) {
        if let Some(splash) = app.get_webview_window("splash") {
            let _ = splash.show();
            let _ = splash.unminimize();
            let _ = splash.set_focus();
            return;
        }
        // Splash already gone: fall through and open main normally.
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    // No bundled icon (should not happen): skip the tray instead of
    // panicking. Duet still opens normally; only the tray entry point
    // is missing.
    let Some(icon) = app.default_window_icon() else {
        eprintln!("Duet: no default window icon, skipping tray icon");
        return Ok(());
    };
    let icon = icon.clone();

    let open = MenuItem::with_id(app, "open", "Open Duet", true, None::<&str>)?;
    let end_room = MenuItem::with_id(app, "end-room", "End room", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Duet", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &end_room, &quit])?;

    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("Duet — one song, same second")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main_window(app),
            "end-room" => {
                show_main_window(app);
                let _ = app.emit("duet-end-room", ());
            }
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
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // A duplicate autostart launch must not pop the window open;
            // a normal second launch (no --minimized) opens Duet.
            if !args.iter().any(|arg| arg == "--minimized") {
                show_main_window(app);
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .invoke_handler(tauri::generate_handler![set_updating, is_minimized_start])
        .setup(|app| {
            let minimized = std::env::args().any(|arg| arg == "--minimized");
            MINIMIZED_START.store(minimized, Ordering::SeqCst);

            // The splash window is created hidden (visible: false in
            // tauri.conf.json) so an autostart launch never flashes it.
            // Show it here for a normal launch; for --minimized it stays
            // hidden while its update check runs silently, and the main
            // window stays hidden in the tray.
            if minimized {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.hide();
                }
            } else if let Some(splash) = app.get_webview_window("splash") {
                let _ = splash.show();
                let _ = splash.set_focus();
            }

            // A tray failure must never stop Duet from opening.
            if let Err(error) = build_tray(app) {
                eprintln!("Duet: could not create tray icon: {error}");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the MAIN window keeps Duet in the tray so room/message
            // notifications can still arrive. Quit is explicit from the tray.
            // Splash and pip close/destroy normally.
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Duet desktop");
}
