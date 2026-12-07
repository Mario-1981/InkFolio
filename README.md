# InkFolio

[![License: MIT](https://img.shields.io/badge/License-MIT-6B21A8.svg)](./LICENSE)

**InkFolio** ist eine kollaborative, selbst hostbare Notizbuch-Webanwendung mit frei positionierbaren Inhaltsfenstern, druckempfindlicher Handschrift (WebAssembly & WebGPU/Canvas2D), Echtzeit-Synchronisierung über WebSockets sowie Benutzer-, Gruppen- und Rechteverwaltung.

---

## Funktionen

### Notizbücher, Abschnitte & Seiten
- Hierarchische Struktur aus **Notizbüchern**, **Abschnitten** und **Seiten**
- Anpassbare Papierstile (**Blanko**, **Liniert**, **Kariert**, **Punktraster**) sowie frei wählbare **Seiten- und Notizbuch-Hintergrundfarben**
- Direkte Navigation auf der Arbeitsfläche: **Linke Maustaste auf freier Fläche** zum Verschieben, **Strg/Cmd + Mausrad** oder **Zwei-Finger-Pinch** zum Zoomen
- Hell- und Dunkelmodus sowie responsives Layout für Desktop, Tablet und Smartphone

### Flexible Inhaltsfenster
- **Textblöcke (Rich-Text):** Fett, Kursiv, Unterstrichen, Durchgestrichen, Schriftart, Schriftgröße, Textfarbe, Überschriften, Listen, Zitate, Links und Ausrichtung
- **Markdown-Blöcke:** Schreiben in Markdown mit umschaltbarer Vorschau
- **Checklisten & Code-Blöcke:** Interaktive Aufgabenlisten und formatierte Code-Snippets
- **Dateien & Medien:** Drag-and-Drop oder Upload für Bilder, Videos, PDFs und allgemeine Dateianhänge
- **Design & Layout pro Fenster:** Hintergrundfarbe und **Transparenz (0 %–100 %)** anpassbar, Fenster **fixieren** (gegen versehentliches Verschieben) und **Ebenen-Anordnung** (nach vorne/hinten) ändern

### Handschrift, Formen & Auswahl
- **Stift, Füllfederhalter & Textmarker** (Standard 6 px) mit Farbpalette, eigenen speicherbaren Farben und variabler Strichstärke
- **23 Paint-inspirierte Formen** in vier Gruppen (*Linien & Pfeile*, *Grundformen*, *Sterne & Symbole*, *Sprechblasen*) – inklusive **Shift-Taste** für 1:1-Proportionen und 45°-Linien
- **Radiergummi** sowie **Auswahl-Werkzeuge** mit **Freihand-Lasso** und **Rechteck-Auswahl** (Löschen per Schaltfläche oder `Entf`/`Backspace`)
- **Nur-Stift-Modus (Handballenerkennung)** für Tablets und Stylus-Eingabe
- Hochperformante Tesselierung und Trefferprüfung über **Rust/WebAssembly** sowie Rendering über **WebGPU** mit automatischem **Canvas2D**-Fallback

### Zusammenarbeit, Authentifizierung & Datenbank
- **Echtzeit-Synchronisierung** über WebSockets mit Live-Strichvorschau und Präsenz-Cursorn
- **Benutzer-, Gruppen- und Berechtigungssystem** (`read`, `write`, `admin`) pro Notizbuch
- **Ersteinrichtungs-Assistent** im Browser für den initialen Administrator-Account
- **SSO / OAuth2 / OIDC-Unterstützung** konfigurierbar über Admin-Panel oder Umgebungsvariablen
- **Flexible Datenhaltung:** Out-of-the-box mit **SQLite** (Node.js built-in `node:sqlite`) oder produktiv mit **MariaDB / MySQL**

---

## Technologie-Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, Lucide Icons
- **Zeichen-Engine:** Rust (`wasm32-unknown-unknown`) / TypeScript-Fallback, WebGPU & Canvas2D
- **Backend:** Node.js (v22+), Express, WebSockets (`ws`)
- **Datenbank:** SQLite (`node:sqlite`) oder MariaDB / MySQL (`mysql2`)

---

## Voraussetzungen

- **Node.js 22 oder neuer** (für integriertes `node:sqlite`)
- **npm** (oder `bun`)
- Optional: **MariaDB / MySQL** für den Mehrbenutzer-Produktionsbetrieb
- Optional: **Rust Toolchain (`wasm32-unknown-unknown`)** zum Neukompilieren von `rust-ink-engine`

---

## Schnellstart

1. **Repository klonen und Abhängigkeiten installieren**

   ```bash
   git clone <REPOSITORY-URL>
   cd inkfolio
   npm install
   ```

2. **Umgebungsvariablen konfigurieren (optional)**

   ```bash
   cp .env.example .env
   ```

   Passe bei Bedarf `APP_URL`, MariaDB-Zugangsdaten oder SSO-Werte in `.env` an. Ohne weitere Konfiguration startet InkFolio direkt mit einer lokalen SQLite-Datenbank unter `data/`.

3. **Entwicklungsserver starten**

   ```bash
   npm run dev
   ```

   Die Anwendung ist anschließend unter `http://localhost:3000` erreichbar. Beim ersten Start führt der Einrichtungs-Assistent durch das Anlegen des Admin-Kontos.

4. **Produktions-Build erstellen und starten**

   ```bash
   npm run build
   npm start
   ```

---

## Verfügbare Skripte

| Befehl | Beschreibung |
| --- | --- |
| `npm run dev` | Startet den Express- & Vite-Entwicklungsserver auf Port `3000` |
| `npm run build` | Erstellt den optimierten Produktions-Build im Verzeichnis `dist/` |
| `npm start` | Startet den Produktionsserver (`NODE_ENV=production`) |
| `npm run lint` | Führt die TypeScript-Typprüfung (`tsc --noEmit`) aus |

---

## Konfiguration (Umgebungsvariablen)

Alle unterstützten Variablen sind in [`.env.example`](./.env.example) dokumentiert:

| Variable | Beschreibung | Standard |
| --- | --- | --- |
| `APP_URL` | Öffentliche Basis-URL der Anwendung (u. a. für SSO-Callbacks) | `http://localhost:3000` |
| `ADMIN_BOOTSTRAP_USERNAME` | Optionaler Benutzername für den initialen Admin-Account | *(über Web-Setup)* |
| `ADMIN_BOOTSTRAP_PASSWORD` | Optionales Passwort für den initialen Admin-Account | *(über Web-Setup)* |
| `MARIADB_HOST` | Hostname eines MariaDB-/MySQL-Servers | *(leer = SQLite)* |
| `MARIADB_PORT` | Datenbank-Port | `3306` |
| `MARIADB_DATABASE` | Name der Datenbank | – |
| `MARIADB_USER` | Datenbank-Benutzer | – |
| `MARIADB_PASSWORD` | Datenbank-Passwort | – |
| `SSO_CLIENT_ID` | OAuth2/OIDC Client-ID | – |
| `SSO_CLIENT_SECRET` | OAuth2/OIDC Client-Secret | – |

---

## Projektstruktur

```text
.
├── server.ts               # Express-Server, REST-API & Vite-Middleware
├── server/
│   ├── auth.ts             # Sessions, Passwort-Hashing & SSO/OIDC
│   ├── db.ts               # SQLite- & MariaDB-Adapter inkl. Migrationen
│   └── realtime.ts         # WebSocket-Synchronisierung & Präsenz
├── src/
│   ├── App.tsx             # Hauptanwendung, Navigation & Authentifizierung
│   ├── types.ts            # Gemeinsame TypeScript-Typen (Client & Server)
│   ├── components/         # Notizbuch-Canvas, Sidebar, Admin-Panel, Setup
│   ├── engine/             # WebAssembly-Ink-Engine & WebGPU/Canvas2D-Renderer
│   └── lib/                # Rich-Text-Sanitizer & Markdown-Renderer
├── rust-ink-engine/        # Rust-Quellcode für das WebAssembly-Ink-Modul
├── .env.example            # Vorlage für Umgebungsvariablen
└── LICENSE                 # MIT-Lizenz
```

---

## Lizenz

Dieses Projekt steht unter der **MIT-Lizenz**. Vollständiger Lizenztext siehe [`LICENSE`](./LICENSE).
