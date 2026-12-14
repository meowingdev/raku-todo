# Raku Todo – Entwurf

Stand: 2026-12-14 · freigegeben im Chat ("Ja, Tauri-Fenster")

## Absicht

Ein persönliches To-do-Tool für Windows, in Rust. Es soll sich wie ein Teil der Raku-Marke anfühlen (Design aus dem Repo rakuac-web, siehe CLAUDE.md), sofort reagieren und alle Daten lokal verschlüsselt speichern.

## Ziele

- Aufgaben anlegen, bearbeiten, abhaken, löschen; Listen, Priorität, Fälligkeitsdatum.
- Menüs und Ansichten laden nie: kein Spinner, kein Skeleton, kein Warten beim Wechsel.
- Daten liegen lokal in einer SQLite-Datei, verschlüsselt mit SQLCipher (AES-256).
- Raku-Look: schwarzer Grund, Zinnoberrot `#f2562f` als einziger Akzent, linke Seitenleiste mit rotem Balken am aktiven Eintrag, halbtransparente Karten ohne Rahmen, Turret Road / Rajdhani für Titel, Inter für Text, JetBrains Mono für Zahlen/Pfade.

## Nicht-Ziele

- Keine Cloud, kein Sync, kein Konto, keine Mehrbenutzer-Funktion.
- Kein Framework (React o. Ä.) in der Oberfläche.

## Anti-Ziele

- Neon-Gaming-Look, Glassmorphism, SaaS-Karten-Raster (wie in rakuac-web ausgeschlossen).
- Jede Ansicht, die sichtbar nachlädt.
- Klartext-Daten auf der Platte.

## Rahmenbedingungen

- Windows 11, Rust (cargo 1.100), Tauri 2.
- Oberfläche: schlankes HTML/CSS/JS, Tokens und Fonts aus rakuac-web (`src/index.css`, `assets/fonts`) übernommen.

## Ansätze

| Ansatz | Trade-off |
|---|---|
| **Tauri 2, Rust-Backend, HTML/CSS-Oberfläche (gewählt)** | Raku-Look fast eins zu eins; etwas mehr Aufbau als reine Rust-GUI. |
| Terminal-UI (ratatui) | Sehr schlank, aber Raku-Design nicht übertragbar (verworfen). |
| Reine Rust-GUI (egui/iced) | Alles in Rust, aber Look und Schriften nur mit viel Aufwand nachzubauen. |

## Entscheidungen

- **Kein Laden:** Die Oberfläche steckt im Programm. Nach dem Entsperren liest das Backend alle Aufgaben einmal; die Oberfläche hält sie im Speicher. Ansichtswechsel (Listen, Filter) laufen lokal ohne Anfrage. Änderungen werden sofort angezeigt und im Hintergrund gespeichert. *(Claudes Entscheidung)*
- **Verschlüsselung:** SQLCipher (`rusqlite` mit `bundled-sqlcipher`). Master-Passwort beim Start, Schlüssel per Argon2id abgeleitet, Salt in einer Begleitdatei. Falsches Passwort → Fehlermeldung, keine Daten. Vergessenes Passwort heißt: Daten nicht wiederherstellbar; die Oberfläche sagt das bei der Einrichtung. *(Claudes Entscheidung, Nutzer hat Alternative Schlüsseldatei nicht gewählt)*
- **Speicherort:** Datenordner der App unter `%APPDATA%\raku-todo`. *(Claudes Entscheidung)*
- **Erststart:** Passwort festlegen (zweimal eingeben), danach Entsperren-Bildschirm bei jedem Start.
- **Schnittstelle:** Tauri-Befehle `unlock`, `list_all`, `add`, `update`, `toggle`, `delete`.

## Dem Umsetzenden überlassen

Genaue Icons, Animationsdauern im Rahmen der rakuac-web-Tokens, Texte, Tastenkürzel.
