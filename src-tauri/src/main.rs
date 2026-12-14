#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[allow(dead_code)]
mod store;

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running raku-todo");
}
