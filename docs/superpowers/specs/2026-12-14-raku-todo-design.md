# Raku Todo – Design

Date: 2026-12-14 · approved in chat ("Yes, Tauri window")

> **Amendment 2026-12-15 (from the user): no encryption for now.** The database is plain SQLite (`rusqlite` with `bundled`), with no password and no lock screen. The Tauri commands are `init`, `add_task`, `update_task`, `set_done`, `delete_task`. Encryption (SQLCipher, Argon2id) comes back later as a separate plan; `Store::open` stays the only place that opens the database for that purpose. The statements about encryption, password, unlocking and salt further below are therefore superseded for now.

## Intent

A personal to-do tool for Windows, written in Rust. It should feel like part of the Raku brand (design from the rakuac-web repo, see CLAUDE.md), respond instantly and store all data locally (encryption follows later).

## Goals

- Create, edit, check off and delete tasks; lists, priority, due date.
- Menus and views never load: no spinner, no skeleton, no waiting when switching.
- Data lives locally in a SQLite file (unencrypted for now, encryption later).
- Raku look: black background, vermilion `#f2562f` as the only accent, left sidebar with a red bar on the active entry, semi-transparent cards without borders, Turret Road / Rajdhani for titles, Inter for text, JetBrains Mono for numbers/paths.

## Non-goals

- No cloud, no sync, no account, no multi-user support.
- No framework (React or similar) in the UI.

## Anti-goals

- Neon gaming look, glassmorphism, SaaS card grids (as excluded in rakuac-web).
- Any view that visibly reloads.
- Plain-text data on disk (deliberately postponed for now, see the amendment above).

## Constraints

- Windows 11, Rust (cargo 1.100), Tauri 2.
- Building needs the VS 2022 C++ Build Tools (MSVC toolchain, `rust-toolchain.toml`); from Git Bash use `cmd //c cargo-vs.cmd ...`.
- UI: lean HTML/CSS/JS, tokens and fonts taken from rakuac-web (`src/index.css`, `assets/fonts`).

## Approaches

| Approach | Trade-off |
|---|---|
| **Tauri 2, Rust backend, HTML/CSS UI (chosen)** | Raku look almost one to one; somewhat more setup than a pure Rust GUI. |
| Terminal UI (ratatui) | Very lean, but the Raku design does not carry over (rejected). |
| Pure Rust GUI (egui/iced) | Everything in Rust, but look and fonts are costly to recreate. |

## Decisions

- **No loading:** The UI is part of the program. At startup (`init`) the backend reads all tasks once; the UI keeps them in memory. View switches (lists, filters) run locally without a request. Changes are shown immediately and saved in the background. *(Claude's decision)*
- **Encryption (postponed, see the amendment above):** SQLCipher (`rusqlite` with `bundled-sqlcipher`). Master password at startup, key derived via Argon2id, salt in a companion file. Wrong password gives an error message and no data. A forgotten password means the data cannot be recovered; the UI says so during setup. *(Claude's decision, the user did not choose the key file alternative)*
- **Storage location:** The app's data folder under `%APPDATA%\raku-todo`. *(Claude's decision)*
- **First start (postponed):** Set a password (enter it twice), then an unlock screen on every start.
- **Interface:** Tauri commands `init`, `add_task`, `update_task`, `set_done`, `delete_task`.

## Left to the implementer

Exact icons, animation durations within the rakuac-web tokens, texts, keyboard shortcuts.

## Extension 2026-12-15: Quicknotes, tables, map

Requested by the user ("do all of it"): three new views next to the task list. Plan: `docs/superpowers/plans/2026-12-15-notes-table-map.md`.

- **Quicknotes:** Quick field always visible (sidebar); Enter saves a note without list/date/priority. A notes view for reading/editing/deleting; "convert to task".
- **Tables:** (1) A table view of all tasks with sortable columns and a filter; (2) simple Markdown tables (`| a | b |`) in notes are rendered as a table. *(Claude's decision: both readings, because the follow-up question stayed open.)*
- **Map (like Obsidian):** Graph on a drawing surface (canvas, no library). Lists are nodes, tasks hang off them. Size/color = importance, distance from the center = urgency (overdue/today inside, no date outside). Notes are linked to tasks via `[[Task title]]`.
- **Data:** new `notes` table in the same SQLite file; existing tasks stay unchanged.
- **Still:** no framework, nothing visibly loads, view switches run locally.
