use crate::store::{Note, Store, Task};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::State;

pub type Db = Mutex<Option<Store>>;

const NOT_INIT: &str = "Not initialized";

fn data_dir() -> Result<PathBuf, String> {
    let appdata = std::env::var("APPDATA").map_err(|_| "APPDATA not set".to_string())?;
    Ok(PathBuf::from(appdata).join("raku-todo"))
}

fn db_path_in(dir: &Path) -> PathBuf {
    dir.join("todo.db")
}

fn init_in(dir: &Path) -> Result<(Store, Vec<Task>), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let store = Store::open(&db_path_in(dir))?;
    let tasks = store.list_all()?;
    Ok((store, tasks))
}

fn with_store<T>(db: &Db, f: impl FnOnce(&Store) -> Result<T, String>) -> Result<T, String> {
    let guard = db.lock().map_err(|_| "Internal error".to_string())?;
    f(guard.as_ref().ok_or_else(|| NOT_INIT.to_string())?)
}

#[tauri::command]
pub fn init(db: State<Db>) -> Result<Vec<Task>, String> {
    let mut guard = db.lock().map_err(|_| "Internal error".to_string())?;
    if let Some(store) = guard.as_ref() {
        return store.list_all();
    }
    let (store, tasks) = init_in(&data_dir()?)?;
    *guard = Some(store);
    Ok(tasks)
}

#[tauri::command]
pub fn add_task(
    db: State<Db>,
    title: String,
    list: String,
    priority: u8,
    due: Option<String>,
    due_time: Option<String>,
    remind_at: Option<String>,
) -> Result<Task, String> {
    with_store(&db, |s| s.add(&title, &list, priority, due.as_deref(), due_time.as_deref(), remind_at.as_deref()))
}

#[tauri::command]
pub fn update_task(
    db: State<Db>,
    id: i64,
    title: String,
    list: String,
    priority: u8,
    due: Option<String>,
    due_time: Option<String>,
    remind_at: Option<String>,
) -> Result<Task, String> {
    with_store(&db, |s| {
        s.update(id, &title, &list, priority, due.as_deref(), due_time.as_deref(), remind_at.as_deref())
    })
}

#[tauri::command]
pub fn set_done(db: State<Db>, id: i64, done: bool) -> Result<(), String> {
    with_store(&db, |s| s.set_done(id, done))
}

#[tauri::command]
pub fn delete_task(db: State<Db>, id: i64) -> Result<(), String> {
    with_store(&db, |s| s.delete(id))
}

#[tauri::command]
pub fn list_notes(db: State<Db>) -> Result<Vec<Note>, String> {
    with_store(&db, |s| s.list_notes())
}

#[tauri::command]
pub fn add_note(db: State<Db>, body: String) -> Result<Note, String> {
    with_store(&db, |s| s.add_note(&body))
}

#[tauri::command]
pub fn update_note(db: State<Db>, id: i64, body: String) -> Result<Note, String> {
    with_store(&db, |s| s.update_note(id, &body))
}

#[tauri::command]
pub fn delete_note(db: State<Db>, id: i64) -> Result<(), String> {
    with_store(&db, |s| s.delete_note(id))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("raku-todo-cmd-{}-{}", std::process::id(), name));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn db_path_in_appends_todo_db() {
        assert_eq!(db_path_in(Path::new("x")), Path::new("x").join("todo.db"));
    }

    #[test]
    fn init_in_empty_dir_creates_db_and_returns_empty_list() {
        let d = tmp_dir("empty");
        let (_s, tasks) = init_in(&d).unwrap();
        assert!(tasks.is_empty());
        assert!(d.join("todo.db").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn init_in_old_schema_db_keeps_tasks() {
        let d = tmp_dir("oldschema");
        std::fs::create_dir_all(&d).unwrap();
        {
            let c = rusqlite::Connection::open(d.join("todo.db")).unwrap();
            c.execute(
                "CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, list TEXT NOT NULL DEFAULT 'Inbox', priority INTEGER NOT NULL DEFAULT 0, due TEXT, done INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)",
                [],
            )
            .unwrap();
            c.execute("INSERT INTO tasks (title, created_at) VALUES ('alt', 1)", []).unwrap();
        }
        let (_s, tasks) = init_in(&d).unwrap();
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].title, "alt");
        assert_eq!(tasks[0].remind_at, None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn init_in_corrupt_db_errors_and_keeps_file() {
        let d = tmp_dir("corrupt");
        std::fs::create_dir_all(&d).unwrap();
        let junk = b"this is definitely not a sqlite database, just some text padding it out to be long enough to look like a header page".to_vec();
        std::fs::write(d.join("todo.db"), &junk).unwrap();
        assert!(init_in(&d).is_err());
        assert_eq!(std::fs::read(d.join("todo.db")).unwrap(), junk);
        let _ = std::fs::remove_dir_all(&d);
    }
}
