#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod reminders;
mod store;
mod tray;

use std::sync::atomic::Ordering;
use std::sync::Mutex;
use tauri::{Manager, WindowEvent};
use tauri_plugin_notification::NotificationExt;

fn spawn_reminder_thread(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        let db = app.state::<commands::Db>();
        reminders::check_once(&db, &reminders::local_now(), |task| {
            app.notification()
                .builder()
                .title("Reminder")
                .body(reminders::reminder_body(task))
                .show()
                .map_err(|e| e.to_string())
        });
        std::thread::sleep(reminders::CHECK_INTERVAL);
    });
}

fn main() {
    tauri::Builder::default()
        // must be first: a second launch hands over to the running instance and exits
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            tray::show_main(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .manage(Mutex::new(None::<store::Store>))
        .setup(|app| {
            tray::build(app)?;
            spawn_reminder_thread(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && !tray::QUITTING.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::init,
            commands::add_task,
            commands::update_task,
            commands::set_done,
            commands::delete_task,
            commands::list_notes,
            commands::add_note,
            commands::update_note,
            commands::delete_note
        ])
        .run(tauri::generate_context!())
        .expect("error while running raku-todo");
}
