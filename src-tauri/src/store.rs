use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Task {
    pub id: i64,
    pub title: String,
    pub list: String,
    pub priority: u8,
    pub due: Option<String>,
    pub done: bool,
    pub created_at: i64,
    pub due_time: Option<String>,
    pub remind_at: Option<String>,
    pub reminded: bool,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Note {
    pub id: i64,
    pub body: String,
    pub created_at: i64,
    pub updated_at: i64,
}

const MAX_NOTE_CHARS: usize = 20_000;

fn validate_note(body: &str) -> Result<String, String> {
    let body = body.trim();
    if body.is_empty() {
        return Err("Note must not be empty".to_string());
    }
    if body.chars().count() > MAX_NOTE_CHARS {
        return Err("Note is too long".to_string());
    }
    Ok(body.to_string())
}

fn now_secs() -> Result<i64, String> {
    Ok(std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_secs() as i64)
}

fn row_to_note(r: &rusqlite::Row) -> rusqlite::Result<Note> {
    Ok(Note { id: r.get(0)?, body: r.get(1)?, created_at: r.get(2)?, updated_at: r.get(3)? })
}

pub struct Store {
    conn: Connection,
}

fn err(e: rusqlite::Error) -> String {
    e.to_string()
}

fn validate(title: &str, list: &str, priority: u8) -> Result<(String, String), String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("Title must not be empty".to_string());
    }
    if priority > 3 {
        return Err("Invalid priority".to_string());
    }
    let list = list.trim();
    let list = if list.is_empty() { "Inbox" } else { list };
    Ok((title.to_string(), list.to_string()))
}

fn row_to_task(r: &rusqlite::Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: r.get(0)?,
        title: r.get(1)?,
        list: r.get(2)?,
        priority: r.get(3)?,
        due: r.get(4)?,
        done: r.get::<_, i64>(5)? != 0,
        created_at: r.get(6)?,
        due_time: r.get(7)?,
        remind_at: r.get(8)?,
        reminded: r.get::<_, i64>(9)? != 0,
    })
}

const COLS: &str = "id, title, list, priority, due, done, created_at, due_time, remind_at, reminded";

fn is_hhmm(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 5
        && b[2] == b':'
        && b[0].is_ascii_digit()
        && b[1].is_ascii_digit()
        && b[3].is_ascii_digit()
        && b[4].is_ascii_digit()
        && ((b[0] - b'0') * 10 + (b[1] - b'0')) <= 23
        && ((b[3] - b'0') * 10 + (b[4] - b'0')) <= 59
}

fn is_date_shape(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() })
}

fn validate_times(due: Option<&str>, due_time: Option<&str>, remind_at: Option<&str>) -> Result<(), String> {
    if let Some(t) = due_time {
        if !is_hhmm(t) {
            return Err("Invalid time".to_string());
        }
        if due.map_or(true, |d| d.is_empty()) {
            return Err("A time requires a due date".to_string());
        }
    }
    if let Some(r) = remind_at {
        let ok = r.len() == 16 && r.is_char_boundary(10) && is_date_shape(&r[..10]) && &r[10..11] == " " && is_hhmm(&r[11..]);
        if !ok {
            return Err("Invalid reminder".to_string());
        }
    }
    Ok(())
}

fn has_column(conn: &Connection, table: &str, col: &str) -> Result<bool, String> {
    let mut st = conn.prepare(&format!("PRAGMA table_info({table})")).map_err(err)?;
    let names = st.query_map([], |r| r.get::<_, String>(1)).map_err(err)?;
    for n in names {
        if n.map_err(err)? == col {
            return Ok(true);
        }
    }
    Ok(false)
}

impl Store {
    /// Single place where the database is opened (encryption can be added here later).
    pub fn open(path: &Path) -> Result<Store, String> {
        let corrupt = || format!("Database is corrupt: {}", path.display());
        let conn = Connection::open(path).map_err(|_| corrupt())?;
        conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0))
            .map_err(|_| corrupt())?;
        conn.execute(
            "CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                list TEXT NOT NULL DEFAULT 'Inbox',
                priority INTEGER NOT NULL DEFAULT 0,
                due TEXT,
                done INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            )",
            [],
        )
        .map_err(err)?;
        for (col, def) in [
            ("due_time", "TEXT"),
            ("remind_at", "TEXT"),
            ("reminded", "INTEGER NOT NULL DEFAULT 0"),
        ] {
            if !has_column(&conn, "tasks", col)? {
                conn.execute(&format!("ALTER TABLE tasks ADD COLUMN {col} {def}"), []).map_err(err)?;
            }
        }
        conn.execute(
            "CREATE TABLE IF NOT EXISTS notes (
                id INTEGER PRIMARY KEY,
                body TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )",
            [],
        )
        .map_err(err)?;
        Ok(Store { conn })
    }

    pub fn list_all(&self) -> Result<Vec<Task>, String> {
        let mut st = self
            .conn
            .prepare(&format!("SELECT {COLS} FROM tasks ORDER BY id"))
            .map_err(err)?;
        let rows = st.query_map([], row_to_task).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)
    }

    fn get(&self, id: i64) -> Result<Task, String> {
        self.conn
            .query_row(&format!("SELECT {COLS} FROM tasks WHERE id = ?1"), [id], row_to_task)
            .map_err(err)
    }

    pub fn add(
        &self,
        title: &str,
        list: &str,
        priority: u8,
        due: Option<&str>,
        due_time: Option<&str>,
        remind_at: Option<&str>,
    ) -> Result<Task, String> {
        let (title, list) = validate(title, list, priority)?;
        validate_times(due, due_time, remind_at)?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_secs() as i64;
        self.conn
            .execute(
                "INSERT INTO tasks (title, list, priority, due, done, created_at, due_time, remind_at, reminded) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, ?7, 0)",
                rusqlite::params![title, list, priority, due, now, due_time, remind_at],
            )
            .map_err(err)?;
        self.get(self.conn.last_insert_rowid())
    }

    pub fn update(
        &self,
        id: i64,
        title: &str,
        list: &str,
        priority: u8,
        due: Option<&str>,
        due_time: Option<&str>,
        remind_at: Option<&str>,
    ) -> Result<Task, String> {
        let (title, list) = validate(title, list, priority)?;
        validate_times(due, due_time, remind_at)?;
        // reminded is reset only when remind_at actually changes
        let n = self
            .conn
            .execute(
                "UPDATE tasks SET title = ?1, list = ?2, priority = ?3, due = ?4, due_time = ?5,
                 reminded = CASE WHEN remind_at IS ?6 THEN reminded ELSE 0 END,
                 remind_at = ?6 WHERE id = ?7",
                rusqlite::params![title, list, priority, due, due_time, remind_at, id],
            )
            .map_err(err)?;
        if n == 0 {
            return Err("Task not found".to_string());
        }
        self.get(id)
    }

    /// Open tasks whose reminder is due (`remind_at <= now`, both "YYYY-MM-DD HH:MM") and not yet fired.
    pub fn list_due_reminders(&self, now: &str) -> Result<Vec<Task>, String> {
        let mut st = self
            .conn
            .prepare(&format!(
                "SELECT {COLS} FROM tasks WHERE remind_at IS NOT NULL AND remind_at <= ?1 AND reminded = 0 AND done = 0 ORDER BY remind_at, id"
            ))
            .map_err(err)?;
        let rows = st.query_map([now], row_to_task).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)
    }

    pub fn mark_reminded(&self, id: i64) -> Result<(), String> {
        self.conn.execute("UPDATE tasks SET reminded = 1 WHERE id = ?1", [id]).map_err(err)?;
        Ok(())
    }

    pub fn set_done(&self, id: i64, done: bool) -> Result<(), String> {
        self.conn
            .execute("UPDATE tasks SET done = ?1 WHERE id = ?2", rusqlite::params![done as i64, id])
            .map_err(err)?;
        Ok(())
    }

    pub fn delete(&self, id: i64) -> Result<(), String> {
        self.conn.execute("DELETE FROM tasks WHERE id = ?1", [id]).map_err(err)?;
        Ok(())
    }

    pub fn list_notes(&self) -> Result<Vec<Note>, String> {
        let mut st = self
            .conn
            .prepare("SELECT id, body, created_at, updated_at FROM notes ORDER BY updated_at DESC, id DESC")
            .map_err(err)?;
        let rows = st.query_map([], row_to_note).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)
    }

    fn get_note(&self, id: i64) -> Result<Note, String> {
        self.conn
            .query_row("SELECT id, body, created_at, updated_at FROM notes WHERE id = ?1", [id], row_to_note)
            .map_err(err)
    }

    pub fn add_note(&self, body: &str) -> Result<Note, String> {
        let body = validate_note(body)?;
        let now = now_secs()?;
        self.conn
            .execute(
                "INSERT INTO notes (body, created_at, updated_at) VALUES (?1, ?2, ?2)",
                rusqlite::params![body, now],
            )
            .map_err(err)?;
        self.get_note(self.conn.last_insert_rowid())
    }

    pub fn update_note(&self, id: i64, body: &str) -> Result<Note, String> {
        let body = validate_note(body)?;
        let now = now_secs()?;
        let n = self
            .conn
            .execute(
                "UPDATE notes SET body = ?1, updated_at = ?2 WHERE id = ?3",
                rusqlite::params![body, now, id],
            )
            .map_err(err)?;
        if n == 0 {
            return Err("Note not found".to_string());
        }
        self.get_note(id)
    }

    pub fn delete_note(&self, id: i64) -> Result<(), String> {
        self.conn.execute("DELETE FROM notes WHERE id = ?1", [id]).map_err(err)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU32, Ordering};

    static N: AtomicU32 = AtomicU32::new(0);

    struct Tmp(PathBuf);
    impl Tmp {
        fn new() -> Tmp {
            let n = N.fetch_add(1, Ordering::SeqCst);
            Tmp(std::env::temp_dir().join(format!("raku-todo-test-{}-{}.db", std::process::id(), n)))
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    #[test]
    fn add_then_list_roundtrips() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let a = s.add("  Milch kaufen ", "", 2, Some("2026-12-24"), None, None).unwrap();
        assert_eq!(a.title, "Milch kaufen");
        assert_eq!(a.list, "Inbox");
        assert_eq!(a.priority, 2);
        assert_eq!(a.due.as_deref(), Some("2026-12-24"));
        assert!(!a.done);
        assert!(a.created_at > 0);
        assert_eq!(s.list_all().unwrap(), vec![a]);
    }

    #[test]
    fn empty_title_rejected() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        assert!(s.add("", "Inbox", 0, None, None, None).is_err());
        assert!(s.add("   ", "Inbox", 0, None, None, None).is_err());
        assert!(s.list_all().unwrap().is_empty());
    }

    #[test]
    fn priority_above_3_rejected() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        assert!(s.add("x", "Inbox", 4, None, None, None).is_err());
        assert!(s.add("x", "Inbox", 3, None, None, None).is_ok());
    }

    #[test]
    fn unicode_and_long_title_roundtrip() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let title = format!("\u{697d} \u{2705} {}", "a".repeat(500));
        s.add(&title, "Inbox", 0, None, None, None).unwrap();
        assert_eq!(s.list_all().unwrap()[0].title, title);
    }

    #[test]
    fn corrupt_file_fails_to_open_and_is_untouched() {
        let t = Tmp::new();
        let junk = b"this is definitely not a sqlite database, just some text padding it out to be long enough to look like a header page".to_vec();
        std::fs::write(&t.0, &junk).unwrap();
        let err = Store::open(&t.0).err().unwrap();
        assert!(err.starts_with("Database is corrupt: "), "{err}");
        assert!(err.contains(&t.0.display().to_string()));
        assert_eq!(std::fs::read(&t.0).unwrap(), junk);
    }

    #[test]
    fn set_done_and_delete_work() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let a = s.add("a", "Inbox", 0, None, None, None).unwrap();
        let b = s.add("b", "Inbox", 0, None, None, None).unwrap();
        s.set_done(a.id, true).unwrap();
        let all = s.list_all().unwrap();
        assert!(all.iter().find(|x| x.id == a.id).unwrap().done);
        s.set_done(a.id, false).unwrap();
        assert!(!s.list_all().unwrap().iter().find(|x| x.id == a.id).unwrap().done);
        s.delete(b.id).unwrap();
        let all = s.list_all().unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].id, a.id);
    }

    #[test]
    fn update_changes_fields() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let a = s.add("alt", "Inbox", 0, None, None, None).unwrap();
        let u = s.update(a.id, " neu ", "Arbeit", 3, Some("2027-01-01"), None, None).unwrap();
        assert_eq!(u.id, a.id);
        assert_eq!(u.title, "neu");
        assert_eq!(u.list, "Arbeit");
        assert_eq!(u.priority, 3);
        assert_eq!(u.due.as_deref(), Some("2027-01-01"));
        assert_eq!(u.created_at, a.created_at);
        assert_eq!(s.list_all().unwrap(), vec![u]);
        assert!(s.update(a.id, " ", "Inbox", 0, None, None, None).is_err());
        assert!(s.update(a.id, "x", "Inbox", 9, None, None, None).is_err());
    }

    #[test]
    fn note_add_then_list_roundtrips() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let a = s.add_note("  first note ").unwrap();
        assert_eq!(a.body, "first note");
        assert!(a.created_at > 0);
        assert_eq!(a.created_at, a.updated_at);
        let b = s.add_note("zweite").unwrap();
        assert!(b.id > a.id);
        let all = s.list_notes().unwrap();
        assert_eq!(all.len(), 2);
        // equal updated_at -> id desc
        assert_eq!(all[0].id, b.id);
        assert_eq!(all[1], a);
    }

    #[test]
    fn note_empty_and_whitespace_rejected() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        assert_eq!(s.add_note("").unwrap_err(), "Note must not be empty");
        assert_eq!(s.add_note(" \n\t ").unwrap_err(), "Note must not be empty");
        assert!(s.list_notes().unwrap().is_empty());
    }

    #[test]
    fn note_over_20000_chars_rejected_and_exactly_20000_ok() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let ok = "\u{697d}".repeat(20000);
        assert_eq!(s.add_note(&ok).unwrap().body.chars().count(), 20000);
        let too_long = "\u{697d}".repeat(20001);
        assert_eq!(s.add_note(&too_long).unwrap_err(), "Note is too long");
        let n = s.add_note("x").unwrap();
        assert_eq!(s.update_note(n.id, &too_long).unwrap_err(), "Note is too long");
        assert_eq!(s.list_notes().unwrap().len(), 2);
    }

    #[test]
    fn note_update_changes_body_and_updated_at() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let a = s.add_note("alt").unwrap();
        s.conn.execute("UPDATE notes SET updated_at = 1 WHERE id = ?1", [a.id]).unwrap();
        let u = s.update_note(a.id, " neu ").unwrap();
        assert_eq!(u.id, a.id);
        assert_eq!(u.body, "neu");
        assert_eq!(u.created_at, a.created_at);
        assert!(u.updated_at > 1);
        assert_eq!(s.list_notes().unwrap(), vec![u]);
        assert!(s.update_note(a.id, "  ").is_err());
    }

    #[test]
    fn note_update_missing_id_errors() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        assert_eq!(s.update_note(42, "x").unwrap_err(), "Note not found");
    }

    #[test]
    fn note_delete_removes_and_missing_is_ok() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let a = s.add_note("a").unwrap();
        let b = s.add_note("b").unwrap();
        s.delete_note(a.id).unwrap();
        assert_eq!(s.list_notes().unwrap(), vec![b]);
        s.delete_note(9999).unwrap();
    }

    #[test]
    fn notes_do_not_touch_tasks() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let task = s.add("Task", "Inbox", 0, None, None, None).unwrap();
        let n = s.add_note("Note").unwrap();
        s.delete_note(n.id).unwrap();
        assert_eq!(s.list_all().unwrap(), vec![task]);
    }

    #[test]
    fn old_database_without_notes_table_opens() {
        let t = Tmp::new();
        {
            let c = Connection::open(&t.0).unwrap();
            c.execute(
                "CREATE TABLE tasks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    list TEXT NOT NULL DEFAULT 'Inbox',
                    priority INTEGER NOT NULL DEFAULT 0,
                    due TEXT,
                    done INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL
                )",
                [],
            )
            .unwrap();
            c.execute("INSERT INTO tasks (title, created_at) VALUES ('alt', 1)", []).unwrap();
        }
        let s = Store::open(&t.0).unwrap();
        assert_eq!(s.list_all().unwrap().len(), 1);
        assert_eq!(s.add_note("hallo").unwrap().body, "hallo");
    }

    fn old_schema_db(path: &Path) {
        let c = Connection::open(path).unwrap();
        c.execute(
            "CREATE TABLE tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                list TEXT NOT NULL DEFAULT 'Inbox',
                priority INTEGER NOT NULL DEFAULT 0,
                due TEXT,
                done INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            )",
            [],
        )
        .unwrap();
        c.execute("INSERT INTO tasks (title, due, created_at) VALUES ('alt', '2026-12-20', 1)", []).unwrap();
    }

    #[test]
    fn migration_keeps_rows_and_adds_columns() {
        let t = Tmp::new();
        old_schema_db(&t.0);
        let s = Store::open(&t.0).unwrap();
        let all = s.list_all().unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].title, "alt");
        assert_eq!(all[0].due.as_deref(), Some("2026-12-20"));
        assert_eq!(all[0].due_time, None);
        assert_eq!(all[0].remind_at, None);
        assert!(!all[0].reminded);
        drop(s);
        // opening a second time must not fail on existing columns
        let s = Store::open(&t.0).unwrap();
        assert_eq!(s.list_all().unwrap().len(), 1);
    }

    #[test]
    fn due_time_requires_due_and_is_validated() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        assert!(s.add("x", "Inbox", 0, None, Some("09:05"), None).is_err());
        let ok = s.add("x", "Inbox", 0, Some("2026-12-20"), Some("09:05"), None).unwrap();
        assert_eq!(ok.due_time.as_deref(), Some("09:05"));
        assert!(s.add("x", "Inbox", 0, Some("2026-12-20"), Some("23:59"), None).is_ok());
        assert!(s.add("x", "Inbox", 0, Some("2026-12-20"), Some("00:00"), None).is_ok());
        for bad in ["24:00", "9:05", "09:60", "09:5", "09:05:00", "ab:cd", "", " 09:05"] {
            let e = s.add("x", "Inbox", 0, Some("2026-12-20"), Some(bad), None).unwrap_err();
            assert_eq!(e, "Invalid time", "{bad}");
        }
        assert_eq!(
            s.add("x", "Inbox", 0, None, Some("09:05"), None).unwrap_err(),
            "A time requires a due date"
        );
        assert!(s.update(ok.id, "x", "Inbox", 0, None, Some("09:05"), None).is_err());
        assert!(s.update(ok.id, "x", "Inbox", 0, Some("2026-12-20"), Some("24:00"), None).is_err());
        assert_eq!(s.list_all().unwrap().len(), 3);
    }

    #[test]
    fn remind_at_is_validated() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        assert!(s.add("x", "Inbox", 0, None, None, Some("2026-12-20 09:05")).is_ok());
        for bad in ["2026-12-20", "2026-12-20T09:05", "2026-12-20 24:00", "2026-12-20 9:05", "26-12-20 09:05", "2026-12-20 09:05:00", ""] {
            let e = s.add("x", "Inbox", 0, None, None, Some(bad)).unwrap_err();
            assert_eq!(e, "Invalid reminder", "{bad}");
        }
        assert_eq!(s.list_all().unwrap().len(), 1);
    }

    #[test]
    fn list_due_reminders_filters_and_mark_reminded_works() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let past = s.add("past", "Inbox", 0, None, None, Some("2026-12-20 08:00")).unwrap();
        let same = s.add("same", "Inbox", 0, None, None, Some("2026-12-20 08:00")).unwrap();
        let exact = s.add("exact", "Inbox", 0, None, None, Some("2026-12-20 09:00")).unwrap();
        let _future = s.add("future", "Inbox", 0, None, None, Some("2026-12-20 09:01")).unwrap();
        let _none = s.add("none", "Inbox", 0, None, None, None).unwrap();
        let finished = s.add("finished", "Inbox", 0, None, None, Some("2026-12-20 08:00")).unwrap();
        s.set_done(finished.id, true).unwrap();
        let due = s.list_due_reminders("2026-12-20 09:00").unwrap();
        let ids: Vec<i64> = due.iter().map(|x| x.id).collect();
        assert_eq!(ids, vec![past.id, same.id, exact.id]);
        s.mark_reminded(past.id).unwrap();
        let ids: Vec<i64> = s.list_due_reminders("2026-12-20 09:00").unwrap().iter().map(|x| x.id).collect();
        assert_eq!(ids, vec![same.id, exact.id]);
        assert!(s.list_all().unwrap().iter().find(|x| x.id == past.id).unwrap().reminded);
        assert_eq!(s.list_due_reminders("2026-12-19 23:59").unwrap().len(), 0);
    }

    #[test]
    fn editing_remind_at_resets_reminded() {
        let t = Tmp::new();
        let s = Store::open(&t.0).unwrap();
        let a = s.add("a", "Inbox", 0, None, None, Some("2026-12-20 08:00")).unwrap();
        s.mark_reminded(a.id).unwrap();
        // unrelated edit keeps the flag
        let u = s.update(a.id, "a2", "Inbox", 0, None, None, Some("2026-12-20 08:00")).unwrap();
        assert!(u.reminded);
        // changed reminder resets it
        let u = s.update(a.id, "a2", "Inbox", 0, None, None, Some("2026-12-21 08:00")).unwrap();
        assert!(!u.reminded);
        assert_eq!(u.remind_at.as_deref(), Some("2026-12-21 08:00"));
        assert_eq!(s.list_due_reminders("2026-12-21 08:00").unwrap().len(), 1);
        // clearing the reminder
        let u = s.update(a.id, "a2", "Inbox", 0, None, None, None).unwrap();
        assert_eq!(u.remind_at, None);
        assert_eq!(s.list_due_reminders("2030-01-01 00:00").unwrap().len(), 0);
    }
}
