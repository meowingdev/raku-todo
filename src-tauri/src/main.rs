#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod store;

use std::sync::Mutex;

fn main() {
    tauri::Builder::default()
        .manage(Mutex::new(None::<store::Store>))
        .invoke_handler(tauri::generate_handler![
            commands::init,
            commands::add_task,
            commands::update_task,
            commands::set_done,
            commands::delete_task
        ])
        .run(tauri::generate_context!())
        .expect("error while running raku-todo");
}
