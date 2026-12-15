use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

/// Set right before exiting so the close handler does not turn the exit into a hide.
pub static QUITTING: AtomicBool = AtomicBool::new(false);

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn autostart_enabled(app: &AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or_else(|e| {
        eprintln!("autostart: is_enabled failed: {e}");
        false
    })
}

pub fn build(app: &App) -> tauri::Result<()> {
    let handle = app.handle();
    let show = MenuItem::with_id(app, "show", "Show", true, None::<&str>)?;
    let autostart = CheckMenuItem::with_id(
        app,
        "autostart",
        "Start with Windows",
        true,
        autostart_enabled(handle),
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &autostart, &sep, &quit])?;

    let check = autostart.clone();
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Raku Todo")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "show" => show_main(app),
            "autostart" => {
                let mgr = app.autolaunch();
                match mgr.is_enabled() {
                    Ok(was) => {
                        let res = if was { mgr.disable() } else { mgr.enable() };
                        if let Err(e) = res {
                            eprintln!("autostart: toggle failed: {e}");
                        }
                    }
                    // state unknown: do not toggle on a guess
                    Err(e) => eprintln!("autostart: is_enabled failed, not toggling: {e}"),
                }
                // reflect the real state, not the click
                let _ = check.set_checked(autostart_enabled(app));
            }
            "quit" => {
                QUITTING.store(true, Ordering::SeqCst);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
