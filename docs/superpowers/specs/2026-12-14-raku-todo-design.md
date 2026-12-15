# Raku Todo – Entwurf

Stand: 2026-12-14 · freigegeben im Chat ("Ja, Tauri-Fenster")

> **Änderung 2026-12-15 (vom Nutzer): vorerst keine Verschlüsselung.** Die Datenbank ist reines SQLite (`rusqlite` mit `bundled`), ohne Passwort und ohne Sperrbildschirm. Die Tauri-Befehle sind `init`, `add_task`, `update_task`, `set_done`, `delete_task`. Die Verschlüsselung (SQLCipher, Argon2id) kommt später als eigener Plan zurück; `Store::open` bleibt dafür die einzige Stelle, die die Datenbank öffnet. Die Aussagen zu Verschlüsselung, Passwort, Entsperren und Salt weiter unten sind damit vorerst überholt.

## Absicht

Ein persönliches To-do-Tool für Windows, in Rust. Es soll sich wie ein Teil der Raku-Marke anfühlen (Design aus dem Repo rakuac-web, siehe CLAUDE.md), sofort reagieren und alle Daten lokal speichern (Verschlüsselung folgt später).

## Ziele

- Aufgaben anlegen, bearbeiten, abhaken, löschen; Listen, Priorität, Fälligkeitsdatum.
- Menüs und Ansichten laden nie: kein Spinner, kein Skeleton, kein Warten beim Wechsel.
- Daten liegen lokal in einer SQLite-Datei (vorerst unverschlüsselt, Verschlüsselung später).
- Raku-Look: schwarzer Grund, Zinnoberrot `#f2562f` als einziger Akzent, linke Seitenleiste mit rotem Balken am aktiven Eintrag, halbtransparente Karten ohne Rahmen, Turret Road / Rajdhani für Titel, Inter für Text, JetBrains Mono für Zahlen/Pfade.

## Nicht-Ziele

- Keine Cloud, kein Sync, kein Konto, keine Mehrbenutzer-Funktion.
- Kein Framework (React o. Ä.) in der Oberfläche.

## Anti-Ziele

- Neon-Gaming-Look, Glassmorphism, SaaS-Karten-Raster (wie in rakuac-web ausgeschlossen).
- Jede Ansicht, die sichtbar nachlädt.
- Klartext-Daten auf der Platte (vorerst bewusst zurückgestellt, siehe Änderung oben).

## Rahmenbedingungen

- Windows 11, Rust (cargo 1.100), Tauri 2.
- Bauen braucht die VS 2022 C++ Build Tools (MSVC-Toolchain, `rust-toolchain.toml`); aus Git Bash `cmd //c cargo-vs.cmd ...` verwenden.
- Oberfläche: schlankes HTML/CSS/JS, Tokens und Fonts aus rakuac-web (`src/index.css`, `assets/fonts`) übernommen.

## Ansätze

| Ansatz | Trade-off |
|---|---|
| **Tauri 2, Rust-Backend, HTML/CSS-Oberfläche (gewählt)** | Raku-Look fast eins zu eins; etwas mehr Aufbau als reine Rust-GUI. |
| Terminal-UI (ratatui) | Sehr schlank, aber Raku-Design nicht übertragbar (verworfen). |
| Reine Rust-GUI (egui/iced) | Alles in Rust, aber Look und Schriften nur mit viel Aufwand nachzubauen. |

## Entscheidungen

- **Kein Laden:** Die Oberfläche steckt im Programm. Beim Start (`init`) liest das Backend alle Aufgaben einmal; die Oberfläche hält sie im Speicher. Ansichtswechsel (Listen, Filter) laufen lokal ohne Anfrage. Änderungen werden sofort angezeigt und im Hintergrund gespeichert. *(Claudes Entscheidung)*
- **Verschlüsselung (zurückgestellt, siehe Änderung oben):** SQLCipher (`rusqlite` mit `bundled-sqlcipher`). Master-Passwort beim Start, Schlüssel per Argon2id abgeleitet, Salt in einer Begleitdatei. Falsches Passwort → Fehlermeldung, keine Daten. Vergessenes Passwort heißt: Daten nicht wiederherstellbar; die Oberfläche sagt das bei der Einrichtung. *(Claudes Entscheidung, Nutzer hat Alternative Schlüsseldatei nicht gewählt)*
- **Speicherort:** Datenordner der App unter `%APPDATA%\raku-todo`. *(Claudes Entscheidung)*
- **Erststart (zurückgestellt):** Passwort festlegen (zweimal eingeben), danach Entsperren-Bildschirm bei jedem Start.
- **Schnittstelle:** Tauri-Befehle `init`, `add_task`, `update_task`, `set_done`, `delete_task`.

## Dem Umsetzenden überlassen

Genaue Icons, Animationsdauern im Rahmen der rakuac-web-Tokens, Texte, Tastenkürzel.

## Erweiterung 2026-12-15: Quicknotes, Tabellen, Map

Vom Nutzer gewünscht ("mach das alles"): drei neue Ansichten neben der Aufgabenliste. Plan: `docs/superpowers/plans/2026-12-15-notes-table-map.md`.

- **Quicknotes:** Schnellfeld immer sichtbar (Seitenleiste), Enter speichert eine Notiz ohne Liste/Datum/Priorität. Notizenansicht zum Lesen/Bearbeiten/Löschen; "In Aufgabe umwandeln".
- **Tabellen:** (1) Tabellenansicht aller Aufgaben mit sortierbaren Spalten und Filter; (2) einfache Markdown-Tabellen (`| a | b |`) in Notizen werden als Tabelle dargestellt. *(Claudes Entscheidung: beide Lesarten, weil die Rückfrage offen blieb.)*
- **Map (wie Obsidian):** Graph auf einer Zeichenfläche (Canvas, ohne Bibliothek). Listen sind Knoten, Aufgaben hängen daran. Größe/Farbe = Wichtigkeit, Abstand zur Mitte = Dringlichkeit (überfällig/heute innen, ohne Datum außen). Notizen werden über `[[Aufgabentitel]]` mit Aufgaben verknüpft.
- **Daten:** neue Tabelle `notes` in derselben SQLite-Datei; bestehende Aufgaben bleiben unverändert.
- **Weiterhin:** kein Framework, nichts lädt sichtbar, Ansichtswechsel laufen lokal.
