# InkFolio

[![License: MIT](https://img.shields.io/badge/License-MIT-6B21A8.svg)](./LICENSE)

**InkFolio** ist eine kollaborative, selbst hostbare Notizbuch-Webanwendung mit frei positionierbaren Inhaltsfenstern, druckempfindlicher Handschrift (WebAssembly & WebGPU/Canvas2D), OpenStreetMap-Kartenfeldern, Versionsverwaltung, feingranularen Freigaben, 2FA/Passkeys sowie flexibler Ordner-Ablage (Lokal, S3, WebDAV mit AES-256-GCM-Verschlüsselung).

---

## Funktionen

### Notizbücher, Abschnitte & Seiten
- Hierarchische Struktur aus **Notizbüchern**, **Abschnitten** und **Seiten**
- Anpassbare Papierstile (**Blanko**, **Liniert**, **Kariert**, **Punktraster**) sowie frei wählbare **Seiten- und Notizbuch-Hintergrundfarben**
- Direkte Navigation auf der Arbeitsfläche: **Linke Maustaste auf freier Fläche** zum Verschieben, **Strg/Cmd + Mausrad** oder **Zwei-Finger-Pinch** zum Zoomen
- **Papierkorb** mit konfigurierbarer Aufbewahrungsdauer und Wiederherstellung für gelöschte Notizbücher, Abschnitte und Seiten
- Hell- und Dunkelmodus sowie responsives Layout für Desktop, Tablet und Smartphone

### Flexible Inhaltsfenster
- **Textblöcke (Rich-Text):** Fett, Kursiv, Unterstrichen, Durchgestrichen, Schriftart, Schriftgröße, Textfarbe, Überschriften, Listen, Zitate, Links und Ausrichtung
- **Markdown-Blöcke:** Schreiben in Markdown mit umschaltbarer Live-Vorschau
- **Checklisten & Code-Blöcke:** Interaktive Aufgabenlisten und formatierte Code-Snippets
- **OpenStreetMap-Kartenfelder:** Einbetten von Kartenausschnitten direkt auf der Notizbuchseite mit **automatischer GPS-Standortermittlung** beim Einfügen (inkl. 1-Klick-GPS-Button & automatischer Ortsnamen-Auflösung), Ortssuche, Koordinaten- und OSM-Link-Import, Zoom, Ausschnitt-Feinjustierung, Marker-Schalter und vier Kartenstilen (*Standard*, *Radkarte*, *ÖPNV*, *Humanitär*) – inklusive direktem Überzeichnen mit Handschrift
- **Kamera, Dateien & Medien:** Direktes **Foto aufnehmen mit der Geräte-Kamera** (native Kamera auf iPhone, iPad & Android sowie Live-Webcam-Aufnahme am Desktop) sowie Drag-and-Drop oder Upload für Bilder, Videos, PDFs und allgemeine Dateianhänge *(Hinweis: Für Kamera & GPS im Selbst-Hosting ist HTTPS erforderlich)*
- **Design & Layout pro Fenster:** Hintergrundfarbe und **Transparenz (0 %–100 %)** anpassbar, Fenster **fixieren** (gegen versehentliches Verschieben) und **Ebenen-Anordnung** (nach vorne/hinten) ändern

### Handschrift, Formen & Auswahl
- **Stift, Füllfederhalter & Textmarker** (Standard 6 px) mit Farbpalette, eigenen speicherbaren Farben und variabler Strichstärke
- **23 Paint-inspirierte Formen** in vier Gruppen (*Linien & Pfeile*, *Grundformen*, *Sterne & Symbole*, *Sprechblasen*) – inklusive **Shift-Taste** für 1:1-Proportionen und 45°-Linien
- **Radiergummi** sowie **Auswahl-Werkzeuge** mit **Freihand-Lasso** und **Rechteck-Auswahl** (Löschen per Schaltfläche oder `Entf`/`Backspace`)
- **Nur-Stift-Modus (Handballenerkennung)** für Tablets und Stylus-Eingabe
- Hochperformante Tesselierung und Trefferprüfung über **Rust/WebAssembly** sowie Rendering über **WebGPU** mit automatischem **Canvas2D**-Fallback

### Zusammenarbeit, Freigaben & Versionsverwaltung
- **Echtzeit-Synchronisierung** über WebSockets mit Live-Strichvorschau und Präsenz-Cursorn
- **Klare Rollenstruktur:** Zwei einfache Rollen (**Admin** und **Benutzer**) – ohne komplexe Gruppenverwaltung
- **Feingranulare Freigaben:** Ganze **Notizbücher**, einzelne **Abschnitte** oder einzelne **Seiten** direkt für einzelne **Benutzer** (`read`, `write`, `admin`) oder per optional passwortgeschütztem und zeitlich begrenztem **Freigabe-Link** teilen
- **Klare Kennzeichnung geteilter Inhalte:** Empfänger erkennen geteilte Notizbücher, Abschnitte und Seiten direkt in der Seitenleiste und im Kopfbereich samt Eigentümer und Berechtigung
- **Versionsverwaltung:** Automatische Schnappschüsse und benannte manuelle Versionen pro Notizbuch mit Vergleichsansicht, Seitenvorschau und Wiederherstellung einzelner Seiten oder ganzer Notizbücher (inkl. automatischer Sicherung vor jeder Wiederherstellung)

### Sicherheit & Authentifizierung
- **Ersteinrichtungs-Assistent** im Browser für den initialen Administrator-Account
- **Passwortrichtlinien & Selbstverwaltung:** Lokale Benutzer können ihr Passwort selbst ändern; Passwörter erfordern mindestens **8 Zeichen** sowie mindestens **3 von 4 Zeichenklassen** (Großbuchstaben, Kleinbuchstaben, Ziffern, Sonderzeichen)
- **Zwei-Faktor-Authentifizierung (2FA / TOTP):** Einrichtung per lokal erzeugtem QR-Code für gängige Authenticator-Apps inkl. Einmal-Wiederherstellungscodes und Admin-Reset
- **Passkeys (WebAuthn / FIDO2):** Passwortlose Anmeldung über Biometrie, Hardware-Sicherheitsschlüssel oder Passwort-Manager
- **SSO / OAuth2 / OIDC & optionaler SSO-Only-Modus:** Konfigurierbar im Admin-Panel oder über Umgebungsvariablen (z. B. Keycloak, Authentik, Microsoft Entra ID, Google, GitHub); lokale Passwort-/Passkey-Anmeldung lässt sich optional über WebUI oder `SSO_ONLY` (überschreibt immer die WebUI-Einstellung) sperren

### Datenbank, Ordner-Speicher & Verschlüsselung
- **Flexible Datenbank:** Out-of-the-box mit **SQLite** (Node.js built-in `node:sqlite`) oder produktiv mit **MariaDB / MySQL** inklusive Live-Migration und SQL-Export im Admin-Panel
- **Strukturierte Ordner-Ablage (Nextcloud-ähnlich):** Notizbücher, Abschnitte, Seiten (`content.md` + JSON), Versionen und Anhänge werden übersichtlich in Ordnerstrukturen abgelegt
- **Pluggable Storage Backends:** Unterstützt **Lokalen Speicher**, **S3-kompatiblen Object Storage** (AWS S3, MinIO, Hetzner, Cloudflare R2, Wasabi u. a.) sowie **WebDAV** (Nextcloud, ownCloud, Synology, Hetzner Storage Box) inklusive Live-Migration im Admin-Panel
- **AES-256-GCM-Verschlüsselung & Stealth-Tarnung:** Bei gesetztem `STORAGE_ENCRYPTION_KEY` werden in **S3** und **WebDAV** nicht nur alle Dateiinhalte verschlüsselt, sondern auch Ordnerstruktur, Dateinamen, Dateiendungen, Dateiköpfe (kein Klartext-Header) und exakte Dateigrößen (Bucket-Padding) vollständig verborgen – extern sichtbar sind nur neutrale Hex-Blobs (`a7/3f91…`, `application/octet-stream`)

---

## Technologie-Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, Lucide Icons
- **Zeichen-Engine:** Rust (`wasm32-unknown-unknown`) / TypeScript-Fallback, WebGPU & Canvas2D
- **Backend:** Node.js (v22+), Express, WebSockets (`ws`), `@simplewebauthn/server`, `qrcode`
- **Datenbank:** SQLite (`node:sqlite`) oder MariaDB / MySQL (`mysql2`)
- **Container:** Multi-Stage Docker-Image auf Basis von **Alpine Linux (`node:22-alpine`)**

---

## Voraussetzungen

- **Node.js 22 oder neuer** (für integriertes `node:sqlite`)
- **npm** (oder `bun`)
- Alternativ: **Docker** & **Docker Compose**
- Optional: **MariaDB / MySQL**, **S3** oder **WebDAV** für den Mehrbenutzer-Produktionsbetrieb
- Optional: **Rust Toolchain (`wasm32-unknown-unknown`)** zum Neukompilieren von `rust-ink-engine`

---

## Schnellstart (Lokal)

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

   Passe bei Bedarf `APP_URL`, MariaDB-, S3-/WebDAV- oder SSO-Werte in `.env` an. Ohne weitere Konfiguration startet InkFolio direkt mit SQLite und lokaler Ordner-Ablage unter `data/`.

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

## Docker (Alpine Linux) & GitHub Container Registry

InkFolio enthält ein mehrstufiges [`Dockerfile`](./Dockerfile) auf Basis von **`node:22-alpine`** (mit `PUID`/`PGID`-Benutzerwechsel via `su-exec`, `TZ`-Zeitzonenunterstützung über `tzdata`, `tini`, sauberes `SIGTERM`-Herunterfahren und Healthcheck unter `/api/health`) sowie einen GitHub-Actions-Workflow unter [`.github/workflows/docker-publish.yml`](./.github/workflows/docker-publish.yml).

- Bei jedem Push auf `main`/`master`, bei einem Release-Tag (`v1.0.0`) oder per manuellem Start im Tab **Actions** baut GitHub automatisch Multi-Arch-Images (`linux/amd64` und `linux/arm64`) und veröffentlicht sie in der **GitHub Container Registry** (`ghcr.io/<owner>/<repo>`).
- Bei Pull Requests wird das Alpine-Image automatisch zur Prüfung gebaut (ohne Push).

**Lokal mit Docker Compose starten:**

```bash
cp .env.example .env
docker compose up -d --build
```

**Oder direkt das über GitHub gebaute Image starten:**

```bash
docker run -d \
  --name inkfolio \
  --restart unless-stopped \
  -p 3000:3000 \
  -v inkfolio_data:/app/data \
  -e PUID=1000 \
  -e PGID=1000 \
  -e TZ=Europe/Berlin \
  -e APP_URL="https://notizen.beispiel.de" \
  ghcr.io/<owner>/<repo>:latest
```

Für verschlüsselten S3-/WebDAV-Speicher kannst du zusätzlich `-e STORAGE_ENCRYPTION_KEY="..."` (oder eine `.env`-Datei) übergeben. Alle SQLite-Daten und die lokale Ordner-Ablage liegen persistent im Volume `/app/data` und werden beim Start automatisch mit `PUID:PGID` berechtigt.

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
| `PORT` | HTTP-Port des Servers | `3000` |
| `PUID` | Benutzer-ID (UID) für den Docker-Container & `/app/data`-Rechte | `1000` |
| `PGID` | Gruppen-ID (GID) für den Docker-Container & `/app/data`-Rechte | `1000` |
| `TZ` | Zeitzone im Docker-Container (z. B. `Europe/Berlin`, `Europe/Vienna`, `UTC`) | `Europe/Berlin` |
| `APP_URL` | Öffentliche Basis-URL der Anwendung (u. a. für SSO-Callbacks & Passkeys) | `http://localhost:3000` |
| `ADMIN_BOOTSTRAP_USERNAME` | Optionaler Benutzername für den initialen Admin-Account | *(über Web-Setup)* |
| `ADMIN_BOOTSTRAP_PASSWORD` | Optionales Passwort für den initialen Admin-Account | *(über Web-Setup)* |
| `MARIADB_HOST` | Hostname eines MariaDB-/MySQL-Servers | *(leer = SQLite)* |
| `MARIADB_PORT` | Datenbank-Port | `3306` |
| `MARIADB_DATABASE` | Name der Datenbank | – |
| `MARIADB_USER` | Datenbank-Benutzer | – |
| `MARIADB_PASSWORD` | Datenbank-Passwort | – |
| `SSO_CLIENT_ID` | OAuth2/OIDC Client-ID | – |
| `SSO_CLIENT_SECRET` | OAuth2/OIDC Client-Secret | – |
| `SSO_ONLY` | Erzwingt oder deaktiviert „Nur SSO-Anmeldung“ (`true` / `false`); überschreibt immer die WebUI-Einstellung | *(leer = WebUI)* |
| `STORAGE_DRIVER` | Speicher-Backend für Notizbuch-Ordner (`local`, `s3`, `webdav`) | `local` |
| `LOCAL_STORAGE_SUBDIR` | Unterverzeichnis innerhalb von `data/` bei lokalem Speicher | `storage` |
| `S3_ENDPOINT` | Endpunkt-URL eines S3-kompatiblen Speichers | – |
| `S3_REGION` | S3-Region | `eu-central-1` |
| `S3_BUCKET` | Name des S3-Buckets | – |
| `S3_PREFIX` | Optionaler Objekt-Präfix im Bucket (neutral empfohlen) | `vault` |
| `S3_ACCESS_KEY_ID` | S3 Access Key ID | – |
| `S3_SECRET_ACCESS_KEY` | S3 Secret Access Key | – |
| `S3_FORCE_PATH_STYLE` | Path-Style-Zugriff für S3-kompatible Dienste wie MinIO (`true`/`false`) | `true` |
| `WEBDAV_URL` | Basis-URL des WebDAV-Servers (z. B. Nextcloud-WebDAV-Endpunkt) | – |
| `WEBDAV_BASE_PATH` | Unterpfad im WebDAV-Speicher (neutral empfohlen) | `vault` |
| `WEBDAV_USERNAME` | WebDAV-Benutzername | – |
| `WEBDAV_PASSWORD` | WebDAV-Passwort / App-Passwort | – |
| `STORAGE_ENCRYPTION_KEY` | AES-256-GCM-Schlüssel + Stealth-Tarnung (Pfade, Namen, Typen, Header & Größen verborgen) für S3 & WebDAV (`openssl rand -hex 32`) | *(aus)* |

---

## Projektstruktur

```text
.
├── Dockerfile                         # Multi-Stage Alpine-Linux-Container (node:22-alpine)
├── docker-entrypoint.sh               # Setzt TZ, PUID & PGID und wechselt per su-exec auf Non-Root
├── docker-compose.yml                 # Docker-Compose-Vorlage mit persistentem Volume
├── .dockerignore                      # Ausschluss von lokalen Daten, Secrets & Build-Resten
├── .github/workflows/
│   └── docker-publish.yml             # GitHub Actions: Multi-Arch Build & Push nach GHCR
├── server.ts                          # Express-Server, REST-API, Healthcheck & Static/Vite-Serving
├── server/
│   ├── auth.ts                        # Sessions, Passwort-Hashing, Passwortrichtlinien & SSO/OIDC
│   ├── db.ts                          # SQLite- & MariaDB-Adapter inkl. Versionen, Freigaben & Papierkorb
│   ├── mfa.ts                         # TOTP-2FA, QR-Code, Wiederherstellungscodes & WebAuthn/Passkeys
│   ├── realtime.ts                    # WebSocket-Synchronisierung & Präsenz
│   └── storage.ts                     # Pluggable Ordner-Storage (Local/S3/WebDAV) + AES-256-GCM
├── src/
│   ├── App.tsx                        # Hauptanwendung, Navigation & Authentifizierung
│   ├── types.ts                       # Gemeinsame TypeScript-Typen (Client & Server)
│   ├── components/
│   │   ├── NoteCanvas.tsx             # Arbeitsfläche, Inhaltsfenster, Handschrift & Formen
│   │   ├── CameraCaptureModal.tsx     # Live-Kameraaufnahme mit Vorschau & Kamerawechsel
│   │   ├── OsmMapBlock.tsx            # OpenStreetMap-Kartenblock mit GPS, Suche & Kartenstilen
│   │   ├── ShareModal.tsx             # Feingranulare Freigaben (Notizbuch/Abschnitt/Seite & Links)
│   │   ├── SharedLinkView.tsx         # Ansicht für geteilte Freigabe-Links
│   │   ├── VersionHistoryModal.tsx    # Versionsverlauf, Diff-Vorschau & Wiederherstellung
│   │   ├── TrashModal.tsx             # Papierkorb & Wiederherstellung
│   │   ├── AccountSecurityModal.tsx   # Passwort ändern, 2FA (TOTP) & Passkeys
│   │   ├── AdminPanel.tsx             # Benutzer & Rollen (Admin/Benutzer), Datenbank, Speicher & SSO
│   │   ├── AuthGate.tsx               # Login (Passwort, 2FA, Passkey, SSO) & Ersteinrichtung
│   │   └── PasswordPolicyChecklist.tsx# Live-Prüfung der Passwortrichtlinien
│   ├── engine/                        # WebAssembly-Ink-Engine & WebGPU/Canvas2D-Renderer
│   └── lib/                           # API-Client, Rich-Text, Markdown, Passwortregeln & OSM-Helfer
├── rust-ink-engine/                   # Rust-Quellcode für das WebAssembly-Ink-Modul
├── .env.example                       # Vorlage für Umgebungsvariablen
└── LICENSE                            # MIT-Lizenz
```

---

## Lizenz

Dieses Projekt steht unter der **MIT-Lizenz**. Vollständiger Lizenztext siehe [`LICENSE`](./LICENSE).
