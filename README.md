# MV — Matrix Vault

**MV** is an open-source, offline-first, zero-knowledge encrypted personal vault and knowledge archive for **Windows Desktop** and **Android**, featuring an Apple Obsidian Glass + Deep Matrix interface and end-to-end encrypted **MV Drop** device-to-device transfers.

## Security Architecture

- **Zero-Knowledge Local Encryption (Desktop):** Chunked **AES-256-GCM** (1 MB chunks with per-chunk nonces, AAD binding, and HKDF-SHA256 subkeys) wrapped by **scrypt** (`N=131072, r=8, p=1`) master & optional **Duress Decoy** key slots. Zero plaintext filenames, folder names, thumbnails, or temp files are ever written to disk.
- **Zero-Knowledge Local Encryption (Android):** **PBKDF2WithHmacSHA256** (210,000 iterations) + **AES-256-GCM** inside app-private storage (`allowBackup="false"`), with optional Duress Decoy slot and `FLAG_SECURE` screen shield enabled by default.
- **Anti-Screenshot & Anti-AI Screen Shield:** Uses Electron `setContentProtection(true)` on Windows and `WindowManager.LayoutParams.FLAG_SECURE` on Android.
- **Clipboard Auto-Wipe:** Excludes copied secrets from Windows 10/11 Clipboard History (`Win+V`) and Cloud Clipboard, marks Android 13+ clips with `EXTRA_IS_SENSITIVE`, and wipes automatically after the configured timeout or on lock.
- **MV Drop (PC <-> Phone Encrypted QuickShare):** Works 100% offline over local Wi-Fi, Hotspot, Bluetooth Tether, or Android Bluetooth RFCOMM using ephemeral **ECDH P-256** + one-time 8-character **Private Pairing Code** + **HKDF-SHA256** + mutual **HMAC-SHA256** verification + **6-digit Visual Safety Code** + **AES-256-GCM**.
- **Privacy-First Updates:** MV never phones home silently. You can check [GitHub Releases](https://github.com/barry762vf/matrix-vault/releases) manually (or enable optional opt-in checks) in Settings, with SHA-256 checksum reporting.

## Highlights

- **Dedicated Workspaces:** Overview, Starred, Passwords & 2FA (offline RFC 6238 TOTP, health audit, history, generator), People Dossiers, Encrypted Notes (interactive checklists), Intel Map (pan/zoom knowledge graph), and MV Drop.
- **Offline Physical Artifact Viewers:** Photo Book, HiDPI PDF Book, PowerPoint Slide Book, Editable Clipped Excel Sheets, Sandboxed Offline HTML/SVG Browser, RAM ZIP Inspector, Bound Notebook, and Custom CRT Media Player.
- **Safe Move from PC & Transaction Log:** Encrypts and verifies SHA-256 before removing originals (blocking OS/system directories), with 1-click Return-to-PC restoration.
- **Per-Folder PIN Lock:** Optional secondary PIN per folder that automatically re-locks when the vault locks.

## Repository Layout

- `src/` — Electron + React + TypeScript desktop app (Windows)
- `tests/` — Vitest cryptographic & vault engine test suite
- `mv-mobile/` — Native Android Kotlin + Jetpack Compose companion app
- `.github/workflows/release.yml` — Automated release build workflow (Windows `.exe` + Android `.apk` + `SHA256SUMS.txt`)

## Development

### Desktop (Windows)

```bash
npm install
npm run typecheck
npm run test
npm run pack:win
```

### Android (`mv-mobile/`)

Open `mv-mobile/` in Android Studio or build via Gradle with JDK 17 and Android SDK 35:

```bash
cd mv-mobile
gradle assembleDebug
```

## License

Licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](./LICENSE).
