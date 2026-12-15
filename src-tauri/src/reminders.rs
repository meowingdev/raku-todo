use crate::commands::Db;
use crate::store::Task;
use chrono::{Datelike, NaiveDateTime, Timelike};
use std::sync::atomic::{AtomicBool, Ordering};

pub const CHECK_INTERVAL: std::time::Duration = std::time::Duration::from_secs(30);

/// Set once the poisoned-lock message has been printed, so it is not repeated every check.
static POISON_LOGGED: AtomicBool = AtomicBool::new(false);

fn log_poisoned() {
    if !POISON_LOGGED.swap(true, Ordering::Relaxed) {
        eprintln!("reminders: store lock is poisoned, reminders are disabled");
    }
}

/// Formats a local time as "YYYY-MM-DD HH:MM", the format `remind_at` is stored in.
pub fn format_now(t: &NaiveDateTime) -> String {
    format!("{:04}-{:02}-{:02} {:02}:{:02}", t.year(), t.month(), t.day(), t.hour(), t.minute())
}

pub fn local_now() -> String {
    format_now(&chrono::Local::now().naive_local())
}

/// Notification body: task title, then the list and (if set) the due date and time.
pub fn reminder_body(task: &Task) -> String {
    let mut second = task.list.clone();
    if let Some(due) = task.due.as_deref().filter(|d| !d.is_empty()) {
        second.push_str(" - due ");
        second.push_str(due);
        if let Some(t) = task.due_time.as_deref().filter(|t| !t.is_empty()) {
            second.push(' ');
            second.push_str(t);
        }
    }
    format!("{}\n{}", task.title, second)
}

/// One reminder check. The store lock is held only to fetch due reminders and to mark
/// each one; `send` is called without the lock. A task is marked reminded only if `send`
/// succeeded, so a failed notification is retried on the next check.
/// Returns the number of reminders sent.
pub fn check_once(db: &Db, now: &str, mut send: impl FnMut(&Task) -> Result<(), String>) -> usize {
    let due = {
        let Ok(guard) = db.lock() else {
            log_poisoned();
            return 0;
        };
        let Some(store) = guard.as_ref() else { return 0 };
        match store.list_due_reminders(now) {
            Ok(v) => v,
            Err(e) => {
                eprintln!("reminders: query failed: {e}");
                return 0;
            }
        }
    };
    let mut sent = 0;
    for task in &due {
        if let Err(e) = send(task) {
            eprintln!("reminders: notification for task {} failed: {e}", task.id);
            continue;
        }
        sent += 1;
        let Ok(guard) = db.lock() else {
            log_poisoned();
            continue;
        };
        if let Some(store) = guard.as_ref() {
            if let Err(e) = store.mark_reminded(task.id) {
                eprintln!("reminders: mark_reminded({}) failed: {e}", task.id);
            }
        }
    }
    sent
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;
    use chrono::NaiveDate;
    use std::sync::Mutex;

    fn task(due: Option<&str>, due_time: Option<&str>) -> Task {
        Task {
            id: 1,
            title: "Buy milk".into(),
            list: "Home".into(),
            priority: 0,
            due: due.map(Into::into),
            done: false,
            created_at: 1,
            due_time: due_time.map(Into::into),
            remind_at: None,
            reminded: false,
        }
    }

    fn tmp_db(name: &str) -> (Db, std::path::PathBuf) {
        let p = std::env::temp_dir().join(format!("raku-todo-rem-{}-{name}.db", std::process::id()));
        let _ = std::fs::remove_file(&p);
        (Mutex::new(Some(Store::open(&p).unwrap())), p)
    }

    #[test]
    fn format_now_pads_fields() {
        let t = NaiveDate::from_ymd_opt(2026, 1, 5).unwrap().and_hms_opt(7, 3, 59).unwrap();
        assert_eq!(format_now(&t), "2026-01-05 07:03");
        let t = NaiveDate::from_ymd_opt(2026, 12, 31).unwrap().and_hms_opt(23, 59, 0).unwrap();
        assert_eq!(format_now(&t), "2026-12-31 23:59");
    }

    #[test]
    fn local_now_has_remind_at_shape() {
        let s = local_now();
        assert_eq!(s.len(), 16);
        assert_eq!(&s[10..11], " ");
    }

    #[test]
    fn body_variants() {
        assert_eq!(reminder_body(&task(None, None)), "Buy milk\nHome");
        assert_eq!(reminder_body(&task(Some("2026-12-20"), None)), "Buy milk\nHome - due 2026-12-20");
        assert_eq!(
            reminder_body(&task(Some("2026-12-20"), Some("14:30"))),
            "Buy milk\nHome - due 2026-12-20 14:30"
        );
    }

    #[test]
    fn uninitialized_store_is_skipped() {
        let db: Db = Mutex::new(None);
        assert_eq!(check_once(&db, "2026-12-20 09:00", |_| panic!("must not send")), 0);
    }

    #[test]
    fn past_and_simultaneous_reminders_fire_once() {
        let (db, p) = tmp_db("fire");
        {
            let g = db.lock().unwrap();
            let s = g.as_ref().unwrap();
            s.add("a", "Inbox", 0, None, None, Some("2026-12-20 08:00")).unwrap();
            s.add("b", "Inbox", 0, None, None, Some("2026-12-20 08:00")).unwrap();
            s.add("later", "Inbox", 0, None, None, Some("2026-12-20 10:00")).unwrap();
        }
        let mut titles = vec![];
        let n = check_once(&db, "2026-12-20 09:00", |t| {
            // the lock must not be held while sending
            assert!(db.try_lock().is_ok());
            titles.push(t.title.clone());
            Ok(())
        });
        assert_eq!(n, 2);
        assert_eq!(titles, vec!["a", "b"]);
        assert_eq!(check_once(&db, "2026-12-20 09:00", |_| panic!("fired twice")), 0);
        drop(db);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn failed_send_is_retried() {
        let (db, p) = tmp_db("retry");
        db.lock().unwrap().as_ref().unwrap().add("a", "Inbox", 0, None, None, Some("2026-12-20 08:00")).unwrap();
        assert_eq!(check_once(&db, "2026-12-20 09:00", |_| Err("boom".into())), 0);
        assert_eq!(check_once(&db, "2026-12-20 09:00", |_| Ok(())), 1);
        assert_eq!(check_once(&db, "2026-12-20 09:00", |_| Ok(())), 0);
        drop(db);
        let _ = std::fs::remove_file(&p);
    }
}
