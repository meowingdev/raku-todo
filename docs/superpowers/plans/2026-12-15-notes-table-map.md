# Quicknotes, Tabellen und Map Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add quick notes, a sortable table view and an Obsidian-style map view to the existing Raku Todo app.

**Architecture:** Backend gets a `notes` table plus four Tauri commands. The UI keeps one in-memory `state` (tasks + notes) and gains a view registry: `app.js` owns the shell, rail and the `state.view` switch; each extra view lives in its own file (`notes.js`, `table.js`, `map.js`) and registers itself. All view switching is synchronous and local.

**Tech Stack:** Rust 2021, Tauri 2, rusqlite `bundled`; plain HTML/CSS/JS, `<canvas>` for the map. No framework, no npm.

**Spec:** `docs/superpowers/specs/2026-12-14-raku-todo-design.md` (section "Erweiterung 2026-12-15")

## Global Constraints

- Existing look and tokens in `ui/styles.css` stay: base `#000000`, panel `#09090b`, surface `#111114`, raised `#1b1b20`, line `#2c2c33`, fg `#eeebe4`, fg-2 `#a8a8b2`, fg-3 `#73737e`, accent `#f2562f`, ok `#4cbf98`, warn `#e7b24a`; Turret Road titles, Inter text, JetBrains Mono numbers; UI language German; calm, no neon, no glassmorphism.
- Nothing may visibly load: no spinner/skeleton/"Laden"; `render()` and view switching are synchronous and never call `invoke`/await.
- All user text (titles, notes, list names) is inserted via `textContent`/`createElement`/`value` only, never raw `innerHTML`.
- cargo is run only through the wrapper: Git Bash `cmd //c cargo-vs.cmd <args> --manifest-path src-tauri/Cargo.toml`, PowerShell `.\cargo-vs.cmd ...`.
- Commit trailer on every commit: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Git identity is already configured in the repo (noreply address); do not change it.
- Fake in-memory API (browser preview) only when `window.__TAURI__` is missing; with Tauri present, real `invoke` errors must surface.
- `due` is `YYYY-MM-DD` or null; priority 0 none, 1 low, 2 medium, 3 high.

## Review Focus

- Note with HTML text (`<img src=x onerror=alert(1)>`), 20,000+ characters, only whitespace: stored safely/rejected, rendered as plain text.
- Malformed markdown tables (ragged rows, no separator row, pipes in text) and empty `[[]]`/unclosed `[[x`: no crash, shown as text.
- `[[Name]]` to a task/list/note that does not exist or exists twice: no crash, link shown as plain/disabled.
- Map with 0 tasks, with 500 tasks, all tasks without due date, all same due date, overdue dates, invalid date strings: draws, no NaN positions, stays responsive.
- Canvas on HiDPI screens and after window resize; clicking empty space; two nodes at the same position.

---

### Task 1: Notes in the backend

**Files:**
- Modify: `src-tauri/src/store.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/main.rs`

**Interfaces:**
- Produces in `store.rs`:
  - `#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)] pub struct Note { pub id: i64, pub body: String, pub created_at: i64, pub updated_at: i64 }`
  - `Store::list_notes(&self) -> Result<Vec<Note>, String>` (newest `updated_at` first, then id desc)
  - `Store::add_note(&self, body: &str) -> Result<Note, String>`
  - `Store::update_note(&self, id: i64, body: &str) -> Result<Note, String>` (missing id -> `Err("Notiz nicht gefunden")`)
  - `Store::delete_note(&self, id: i64) -> Result<(), String>` (missing id is Ok, like tasks)
  - Validation (add and update): body trimmed; empty -> `Err("Notiz darf nicht leer sein")`; more than 20,000 characters (chars, not bytes) -> `Err("Notiz ist zu lang")`.
  - `Store::open` also creates table `notes(id INTEGER PRIMARY KEY, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)` if missing; existing databases keep their tasks.
- Produces Tauri commands in `commands.rs` (registered in `main.rs`): `list_notes() -> Result<Vec<Note>, String>`, `add_note(body: String) -> Result<Note, String>`, `update_note(id: i64, body: String) -> Result<Note, String>`, `delete_note(id: i64) -> Result<(), String>`; all return `Err("Nicht initialisiert")` when state is `None`, via the existing `with_store` helper.

- [ ] **Step 1:** Write tests in `store.rs`: `note_add_then_list_roundtrips`, `note_empty_and_whitespace_rejected`, `note_over_20000_chars_rejected_and_exactly_20000_ok` (use multibyte `"楽"` x 20000 to prove char counting), `note_update_changes_body_and_updated_at`, `note_update_missing_id_errors`, `note_delete_removes_and_missing_is_ok`, `notes_do_not_touch_tasks` (add task + note, delete note, task remains), `old_database_without_notes_table_opens` (create a db file with only the tasks schema via rusqlite, then `Store::open`, then `add_note` works).
- [ ] **Step 2:** Run `cmd //c cargo-vs.cmd test --manifest-path src-tauri/Cargo.toml note`. Expected: FAIL.
- [ ] **Step 3:** Implement the `Note` type, store methods and the four commands (thin wrappers over `with_store`).
- [ ] **Step 4:** Run the full suite and a build. Expected: all tests pass (previous 10 + new), no warnings.
- [ ] **Step 5:** Commit `add notes backend`.

### Task 2: View switching, quicknotes and notes view

**Files:**
- Create: `ui/notes.js`
- Modify: `ui/app.js`, `ui/styles.css`, `ui/index.html` (script tags: `app.js` first, then `notes.js`, `table.js`, `map.js`; missing files for Tasks 3/4 must not break the page, so add the tags in those tasks)

**Interfaces:**
- Consumes: Task 1 commands via the existing `api(name, args)` helper (add `list_notes`, `add_note`, `update_note`, `delete_note` to it, including the fake in-memory implementation with the same validation messages).
- Produces in `app.js` (globals): `state.notes: Note[]` and `state.view: "tasks"|"notes"|"table"|"map"`; `registerView(id, label, mount)` where `mount(root: HTMLElement) -> { update(): void }` is called once lazily when the view is first shown and `update()` on every `render()` while that view is active; `switchTo(view)` (synchronous, plays the 180 ms enter animation only here); `openTask(id)` (switches to `tasks` view, clears filters so the task is visible, scrolls it into view and starts the edit form); helpers `findTask`, `listNames`, `todayStr`, `errText`, `toast`, `el` stay global. Rail gets an "Ansichten" group (Aufgaben, Notizen, Tabelle, Map; entries for views not registered yet are hidden) and, always visible at the bottom of the rail, a quicknote input (placeholder "Schnellnotiz…", Enter saves via `addNote(body)`, shows a short toast "Notiz gespeichert", keeps focus, clears the field; Ctrl+Shift+N focuses it from anywhere).
- Produces in `notes.js`: `resolveNoteLink(name: string) -> {type: "task", id: number} | {type: "list", name: string} | {type: "note", id: number} | null` (global; case-insensitive trimmed match, order task title, list name, note first line, first match wins; used by `renderNoteBody` and by `map.js`), `extractLinks(body: string) -> string[]` (global; all non-empty `[[Name]]` names in a body), `addNote(body)` (optimistic with temp negative id and revert + toast on error, same pattern as tasks), `renderNoteBody(container, body, onLink)` (pure DOM builder, see below), registers view `notes`.
- `renderNoteBody` rules: split into lines; a run of lines starting with `|` whose second line is a separator row (`|---|:--:|`) becomes a `<table>` (first row `th`, ragged rows padded with empty cells); everything else is plain text paragraphs preserving line breaks; `[[Name]]` becomes a link chip if `Name` matches (case-insensitive, first match, order: task title, list name, note first line) a task/list/note, otherwise it stays plain text including the brackets; empty `[[]]` and unclosed `[[x` stay plain text. Clicking a task chip calls `openTask(id)`, a list chip switches to the task view filtered to that list, a note chip scrolls to/highlights that note. Never use `innerHTML`.
- Notes view: newest first; each note card shows rendered body, time (`created_at`), buttons "Bearbeiten" (inline textarea, Ctrl+Enter saves, Esc cancels, focus/caret survive re-renders), "In Aufgabe" (first non-empty line, max 200 chars, becomes the title of a task in list "Inbox" via the existing add flow, then the note is deleted; if the add fails the note stays), "Löschen". Empty state text "Keine Notizen" only after init settled.

- [ ] **Step 1:** Refactor `app.js` rail/main so the existing task UI becomes the `tasks` view inside the same shell without behavior change (existing tests by hand: add/toggle/edit/delete, focus kept while typing, 180 ms animation only on view switches).
- [ ] **Step 2:** Add `state.notes`, init of notes after `init` (`list_notes` called once at startup, merged like tasks: keep temp rows), `registerView`, `switchTo`, `openTask`, the "Ansichten" rail group and the quicknote input.
- [ ] **Step 3:** Implement `notes.js` per the interfaces.
- [ ] **Step 4:** Verify: `node --check ui/app.js ui/notes.js`; cargo build; in the browser pane (temporary local http server in `ui/`, stop only your own): quicknote via rail with Enter, HTML-looking note stays text, 20,001-char note shows the error toast, table note renders as table (also ragged), `[[…]]` chips work for task/list/note and stay plain when unknown, note -> task conversion, edit keeps caret across a toggle elsewhere, view switches never show loading text.
- [ ] **Step 5:** Commit `add quicknotes and notes view`.

### Task 3: Table view

**Files:**
- Create: `ui/table.js`
- Modify: `ui/index.html` (script tag), `ui/styles.css`

**Interfaces:**
- Consumes: `registerView`, `state.tasks`, `toggleTask(id)`, `deleteTask(id)`, `openTask(id)`, `findTask`.
- Produces: view `table` registered via `registerView("table", "Tabelle", mount)`.
- Behavior: a real `<table>` of ALL tasks (not filtered by the rail) with columns Status (check button), Titel, Liste, Priorität (text: Keine/Niedrig/Mittel/Hoch plus the marker dot), Fällig (date in `warn` when overdue and open), Erstellt. Click on a header sorts asc/desc (indicator arrow, `aria-sort`); default sort: open first, then priority desc, then due asc with nulls last. Filter input above the table (matches title or list, case-insensitive) and a status select (Alle/Offen/Erledigt). Row title click calls `openTask(id)`. Tabular numbers in JetBrains Mono. Sorting/filtering are synchronous and keep the filter input focused while typing. Sorting is stable and null/invalid dates sort last in both directions. Empty result row "Keine Treffer". Long titles wrap.

- [ ] **Step 1:** Implement `ui/table.js`; add the script tag after `notes.js`; add minimal CSS reusing existing tokens.
- [ ] **Step 2:** Verify: `node --check ui/table.js`; build; browser pane: sort each column both ways, filter while typing (focus kept), toggle from the table updates the task view too, 500-char title wraps, row click opens the task for editing.
- [ ] **Step 3:** Commit `add table view`.

### Task 4: Map view

**Files:**
- Create: `ui/map.js`
- Modify: `ui/index.html` (script tag), `ui/styles.css`

**Interfaces:**
- Consumes: `registerView`, `state.tasks`, `state.notes`, `openTask(id)`, `todayStr()`, `listNames()`, `switchTo`.
- Produces: view `map` via `registerView("map", "Map", mount)`; pure function `layoutMap(tasks, notes, today, width, height) -> { nodes: Node[], edges: Edge[] }` (global, no DOM) so it is testable by calling it in the browser console / node.
- Layout rules (deterministic, no physics library): center point = middle of the canvas. Each distinct list is a hub node placed on a ring at 28% of the smaller canvas side, evenly spaced by angle (sorted by name). Each open or done task is a node attached to its list hub (done tasks are dim and small). A task's distance from its hub = urgency: overdue and today = nearest, then closer for sooner due dates (days 1-3, 4-7, 8-30, >30), no due date = farthest; tasks of one hub fan out in a sector around the hub's angle, sorted by priority desc then due asc, so same-urgency tasks never overlap exactly (add a small angular/radial offset per index). Node radius by priority: none 5, low 7, medium 10, high 14 px; colour: high accent `#f2562f`, medium `#e7b24a`, low `#73737e`, none `#a8a8b2`; overdue open tasks get a ring in `warn`; hubs are `#eeebe4` squares/diamonds with the list name. Notes appear as small `#8ea3cf` nodes linked by an edge to every task referenced via `[[Task title]]` (use `extractLinks` and `resolveNoteLink` from `notes.js`; notes with no resolvable link are not drawn). Edges are thin `#2c2c33` lines.
- Interaction: canvas fills the view, redraws on window resize and on `update()` (state change) using `requestAnimationFrame` coalescing; HiDPI aware (`devicePixelRatio`); wheel zooms around the cursor (0.4x to 3x), drag pans; hover shows a tooltip (title, list, priority text, due date) via a DOM element (textContent); click on a task node calls `openTask(id)`; click on a hub filters the task view to that list; legend (Wichtigkeit = Größe/Farbe, Abstand = Dringlichkeit) as small DOM text in a corner; hit-testing uses node radius + 4 px and picks the topmost/nearest node. With 0 tasks show the text "Noch keine Aufgaben für die Map" in the view (DOM, not canvas). 500 tasks must draw in well under 50 ms per frame (no per-frame allocations of big arrays beyond the layout cache; cache the layout until state or size changes).

- [ ] **Step 1:** Implement `layoutMap` and write checks you can run with `node -e` against the extracted function (put pure code so it can be required: e.g. `if (typeof module !== "undefined") module.exports = { layoutMap };`): no NaN/Infinity for 0, 1, 500 tasks; all-same-due and all-no-due tasks get distinct positions; overdue is nearer to its hub than a task due in 30 days; invalid date strings treated as no due date.
- [ ] **Step 2:** Implement the canvas drawing, zoom/pan, tooltip, click handling, legend; add the script tag after `table.js`.
- [ ] **Step 3:** Verify: `node --check ui/map.js` and the node checks; build; browser pane: screenshot with ~12 tasks across 3 lists incl. overdue and undated, with a note linking one task; hover tooltip, click opens task edit, zoom/pan, resize.
- [ ] **Step 4:** Commit `add map view`.
