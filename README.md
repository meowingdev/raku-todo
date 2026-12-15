<p align="center"><img src="src-tauri/icons/icon.png" width="96" alt="Raku Todo Icon"></p>

# Raku Todo

Ein kleines, schnelles To-do-Programm für Windows, geschrieben in Rust (Tauri 2) mit einer schlanken HTML/CSS/JS-Oberfläche im Raku-Look: schwarz, Zinnoberrot als Akzent, Seitenleiste links.

> **Hinweis: Dieses Tool wurde mit KI gebaut.** Der Code, das Design und die Dokumentation in diesem Repository wurden von Claude (Anthropic) geschrieben und von einem Menschen angestoßen und abgenommen. Es wurde nur im Rahmen dieses Projekts getestet. Nutze es auf eigene Verantwortung und prüfe den Code, bevor du ihm wichtige Daten anvertraust.

## Funktionen

- Aufgaben anlegen, abhaken, bearbeiten und löschen
- Listen, Priorität (keine, niedrig, mittel, hoch) und Fälligkeitsdatum
- Filter: Alle, Offen, Erledigt
- **Quicknotes:** Schnellnotiz-Feld immer sichtbar in der Seitenleiste (Enter speichert, `Strg+Umschalt+N` fokussiert es). Notizen lassen sich bearbeiten, löschen und in eine Aufgabe umwandeln. Einfache Markdown-Tabellen (`| a | b |`) werden als Tabelle angezeigt, `[[Aufgabentitel]]` verlinkt auf Aufgaben, Listen und andere Notizen
- **Tabelle:** alle Aufgaben in einer sortierbaren und filterbaren Tabelle
- **Map:** Graph wie in Obsidian. Listen sind Knoten mit ihren Aufgaben, Größe und Farbe zeigen die Wichtigkeit, der Abstand die Dringlichkeit (überfällig innen, ohne Datum außen). Notizen hängen über `[[Links]]` an ihren Aufgaben. Zoomen mit dem Mausrad, Verschieben per Ziehen, Doppelklick setzt die Ansicht zurück
- Ansichten laden nie: Beim Start werden alle Aufgaben einmal gelesen, danach wechseln Listen und Filter sofort, ohne Spinner
- Lokale Speicherung in SQLite unter `%APPDATA%\raku-todo\todo.db`

**Noch nicht enthalten:** Verschlüsselung. Die Datenbank ist vorerst reines, unverschlüsseltes SQLite. Eine Verschlüsselung (SQLCipher mit Master-Passwort) ist geplant.

## Bauen

Voraussetzungen: Windows 11, [Rust](https://rustup.rs) und die Visual Studio 2022 C++ Build Tools (das Projekt nutzt die MSVC-Toolchain, siehe `rust-toolchain.toml`).

```powershell
.\cargo-vs.cmd build --release --manifest-path src-tauri/Cargo.toml
```

Das Programm liegt danach unter `src-tauri\target\release\raku-todo.exe`. Tests:

```powershell
.\cargo-vs.cmd test --manifest-path src-tauri/Cargo.toml
```

`cargo-vs.cmd` startet Cargo in der Visual-Studio-Umgebung. Der Pfad zu `vcvars64.bat` ist darin auf die Build Tools 2022 festgelegt, passe ihn an, falls du eine andere Edition nutzt. Bei Installationen, bei denen `link.exe` von MSVC im PATH steht, geht auch ein normales `cargo build`.

## Aufbau

- `src-tauri/` – Rust-Backend: `store.rs` (SQLite), `commands.rs` (Tauri-Befehle `init`, `add_task`, `update_task`, `set_done`, `delete_task`, `list_notes`, `add_note`, `update_note`, `delete_note`)
- `ui/` – Oberfläche ohne Framework und ohne Build-Schritt (`app.js` Grundgerüst und Aufgaben, `notes.js`, `table.js`, `map.js` als Ansichten)
- `docs/superpowers/` – Entwurf und Umsetzungsplan

## Schriften

Die Oberfläche bündelt Turret Road, Inter und JetBrains Mono (`ui/fonts/`). Diese Schriften stehen unter der SIL Open Font License; die jeweiligen Lizenzen findest du bei den Schriftautoren.
