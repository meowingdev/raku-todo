# Times and Reminders Implementation Plan

> **For agentic workers:** Implement task by task with review after each task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Add an optional time of day to tasks and reminders that fire Windows notifications, also while the app is minimized to the system tray, plus an optional start with Windows.

**Architecture:** The SQLite `tasks` table gets two new nullable columns, `due_time` (`HH:MM`) and `remind_at` (local `YYYY-MM-DD HH:MM`), plus `reminded` (0/1). A background thread in Rust checks every 30 seconds for due reminders and sends a notification through `tauri-plugin-notification`. Closing the window hides it to a tray icon; the tray menu has "Show", "Start with Windows" (checkbox, via `tauri-plugin-autostart`) and "Quit". The UI shows and edits time and reminder values in the task form and rows.

**Tech Stack:** Rust, Tauri 2, rusqlite, `tauri-plugin-notification`, `tauri-plugin-autostart`, tray icon from Tauri core.

## Global Constraints

- Migration: existing databases keep all tasks; new columns are added with `ALTER TABLE ... ADD COLUMN` only if missing.
- Validation: `due_time` must match `^([01]\d|2[0-3]):[0-5]\d$` or be null. `remind_at` must match `^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$` or be null. A `due_time` requires a `due` date. Invalid input returns `Err` with an English message.
- A reminder fires once: after firing, `reminded` becomes 1. Editing `remind_at` resets `reminded` to 0.
- Times are local time. Compare reminders using local time.
- Nothing visibly loads. The UI stays synchronous. English UI text only.
- cargo only via `cmd //c ".\cargo-vs.cmd" ... --manifest-path src-tauri/Cargo.toml`.
- Commit trailer: `Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>`.

## Review Focus

- Existing database without new columns opens and keeps tasks.
- Reminder in the past when created: fires on the next check, once.
- Two reminders due at the same time: both fire.
- Closing the window with the X button hides it, it does not quit. "Quit" in the tray really exits.
- Autostart toggle reflects the real state after restart.

---

### Task A: Backend fields, validation, migration, reminder check

**Files:** Modify `src-tauri/src/store.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/main.rs`, `src-tauri/Cargo.toml`.

- [ ] Tests first: migration from an old schema keeps rows; `due_time` without `due` rejected; invalid `due_time` and `remind_at` rejected; `due_time` `"09:05"` ok, `"24:00"` rejected; `list_due_reminders(now: &str)` returns only `remind_at <= now` and `reminded = 0`; `mark_reminded(id)` sets the flag; editing `remind_at` resets `reminded`.
- [ ] Implement `Task` fields `due_time: Option<String>`, `remind_at: Option<String>`, `reminded: bool`. Extend `add`/`update` signatures with `due_time` and `remind_at` (both `Option<&str>`). Add `Store::list_due_reminders(&self, now: &str) -> Result<Vec<Task>, String>` and `Store::mark_reminded(&self, id: i64) -> Result<(), String>`.
- [ ] Extend the Tauri command args `add_task` and `update_task` with `dueTime` and `remindAt` (single-word names are not needed; use `due_time` and `remind_at` Rust args, JS sends `dueTime`/`remindAt` in camelCase).
- [ ] Run the full suite, build, commit `add due times and reminder fields`.

### Task B: UI fields and display

**Files:** Modify `ui/app.js`, `ui/notes.js`, `ui/table.js`, `ui/map.js` (only where tasks are shown), `ui/styles.css`, `ui/index.html`.

- [ ] Add form and inline edit form: optional time input (`type="time"`) next to the date; optional reminder input (`type="datetime-local"`). Send `due_time` and `remind_at` as null when empty. Client validation mirrors backend (time requires date).
- [ ] Rows show `due` with `due_time` (e.g. "2026-12-20 14:30") and a bell marker when a reminder is set. Overdue check: if `due_time` is set, overdue means now is past date + time.
- [ ] Fake in-memory api handles the new fields.
- [ ] Table view shows the due date with time; map unchanged except the overdue rule.
- [ ] Verify in the browser pane; commit `add time and reminder fields to ui`.

### Task C: Tray, notifications, autostart

**Files:** Modify `src-tauri/src/main.rs`, `src-tauri/Cargo.toml`, `src-tauri/capabilities/default.json`, `src-tauri/tauri.conf.json` if needed.

- [ ] Add `tauri-plugin-notification` and `tauri-plugin-autostart` (versions compatible with Tauri 2). Register plugins in `main.rs`. Grant the needed permissions in `capabilities/default.json`.
- [ ] Tray icon with menu: "Show", "Start with Windows" (check item reflecting `autostart.is_enabled()`), "Quit".
- [ ] Window close button hides the window; tray "Show" restores it; "Quit" exits.
- [ ] Background thread: every 30 s, lock the store, call `list_due_reminders(now_local)`, send a notification ("Reminder: <title>", body with list and due time), then `mark_reminded`. Lock must not be held while sending the notification.
- [ ] Test: unit test the pure function that formats "now" and filters due reminders; manual check that closing hides and "Quit" exits (report what was and was not verified).
- [ ] Build, commit `add tray, reminder notifications and autostart`.
