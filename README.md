<p align="center"><img src="src-tauri/icons/icon.png" width="96" alt="Raku Todo icon"></p>

# Raku Todo

A small, fast to-do app for Windows, written in Rust (Tauri 2) with a lean HTML/CSS/JS interface in the Raku look: black, vermilion as the accent, sidebar on the left.

> **Note: This tool was built with AI.** The code, the design and the documentation in this repository were written by Claude (Anthropic) and prompted and approved by a human. It has only been tested within the scope of this project. Use it at your own risk and review the code before you trust it with important data.

## Features

- Create, check off, edit and delete tasks
- Lists, priority (none, low, medium, high) and due date
- Filters: All, Open, Done
- **Quicknotes:** quick note field always visible in the sidebar (Enter saves, `Ctrl+Shift+N` focuses it). Notes can be edited, deleted and converted into a task. Simple Markdown tables (`| a | b |`) are shown as a table, `[[Task title]]` links to tasks, lists and other notes
- **Table:** all tasks in a sortable and filterable table
- **Map:** graph like in Obsidian. Lists are nodes with their tasks, size and color show importance, distance shows urgency (overdue inside, no date outside). Notes attach to their tasks via `[[links]]`. Zoom with the mouse wheel, pan by dragging, double-click resets the view
- Views never load: at startup all tasks are read once, after that lists and filters switch instantly, without a spinner
- Local storage in SQLite at `%APPDATA%\raku-todo\todo.db`

**Not included yet:** Encryption. For now the database is plain, unencrypted SQLite. Encryption (SQLCipher with a master password) is planned.

## Building

Requirements: Windows 11, [Rust](https://rustup.rs) and the Visual Studio 2022 C++ Build Tools (the project uses the MSVC toolchain, see `rust-toolchain.toml`).

```powershell
.\cargo-vs.cmd build --release --manifest-path src-tauri/Cargo.toml
```

The program is then located at `src-tauri\target\release\raku-todo.exe`. Tests:

```powershell
.\cargo-vs.cmd test --manifest-path src-tauri/Cargo.toml
```

`cargo-vs.cmd` starts Cargo inside the Visual Studio environment. The path to `vcvars64.bat` is fixed to the Build Tools 2022 in it; adjust it if you use a different edition. On installations where MSVC's `link.exe` is on the PATH, a plain `cargo build` also works.

## Structure

- `src-tauri/` – Rust backend: `store.rs` (SQLite), `commands.rs` (Tauri commands `init`, `add_task`, `update_task`, `set_done`, `delete_task`, `list_notes`, `add_note`, `update_note`, `delete_note`)
- `ui/` – interface without a framework and without a build step (`app.js` skeleton and tasks, `notes.js`, `table.js`, `map.js` as views)
- `docs/superpowers/` – design and implementation plan

## Fonts

The interface bundles Turret Road, Inter and JetBrains Mono (`ui/fonts/`). These fonts are under the SIL Open Font License; you can find the respective licenses with the font authors.
