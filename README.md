<div align="center">
  <img src="src/renderer/assets/mv-logo.png" alt="MV — Matrix Vault Logo" width="110" />

  <h1>MV — Matrix Vault</h1>

  <p>
    <strong>Zero-Knowledge Encrypted Personal Vault &amp; Offline MV Drop QuickShare</strong><br />
    for <strong>Windows Desktop</strong> and <strong>Android</strong>
  </p>

  <p>
    <a href="https://github.com/barry762vf/matrix-vault/releases">
      <img src="https://img.shields.io/github/v/release/barry762vf/matrix-vault?include_prereleases&style=for-the-badge&color=10e87a&labelColor=0b110e" alt="Latest Release" />
    </a>
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/License-GPL--3.0-10e87a?style=for-the-badge&labelColor=0b110e" alt="GPL-3.0 License" />
    </a>
    <img src="https://img.shields.io/badge/Encryption-AES--256--GCM-2dd4bf?style=for-the-badge&labelColor=0b110e" alt="AES-256-GCM" />
    <img src="https://img.shields.io/badge/Cloud-Zero%20Cloud%20%2F%20Offline-38bdf8?style=for-the-badge&labelColor=0b110e" alt="Zero Cloud" />
  </p>
</div>

---

## Downloads

All official installers are distributed via **GitHub Releases** (alongside `SHA256SUMS.txt` so you can verify file integrity before installing):

| Platform | Package | Download |
| :--- | :--- | :--- |
| **Windows (64-bit)** | Desktop Installer (`MV-Setup-*.exe`) | [**Download for Windows**](https://github.com/barry762vf/matrix-vault/releases/latest) |
| **Android (8.0+)** | Native Companion App (`MV-Mobile-*.apk`) | [**Download Android APK**](https://github.com/barry762vf/matrix-vault/releases/latest) |
| **Verification** | Checksums (`SHA256SUMS.txt`) | [**View All Releases & Checksums**](https://github.com/barry762vf/matrix-vault/releases) |

> **Why GitHub Releases instead of storing `.exe`/`.apk` inside Git?**
> Hosting binaries on GitHub Releases keeps cloning fast while giving everyone 1-click downloads, automatic SHA-256 checksums, and built-in update checking inside both apps (**Settings → Privacy & Lock → Check for Updates** on PC, or the **Update** button in MV Mobile).

---

## Key Features

### Zero-Knowledge Security
- **Desktop Crypto Engine:** Chunked **AES-256-GCM** (1 MB chunks with unique IVs, AAD binding, and HKDF-SHA256 subkeys) wrapped by **scrypt** (`N=131072, r=8, p=1`) key slots. Zero plaintext filenames, folder names, thumbnails, or temp files ever touch disk.
- **Android Crypto Engine:** **PBKDF2WithHmacSHA256** (210,000 iterations) + **AES-256-GCM** inside app-private storage (`allowBackup="false"`).
- **Duress Decoy Vault:** Configure an optional secondary password that unlocks an innocent decoy vault while keeping your real vault completely hidden.
- **Anti-Screenshot & Anti-AI Screen Shield:** Enabled by default using Electron `setContentProtection(true)` on Windows and `FLAG_SECURE` on Android.
- **Hardened Clipboard Auto-Wipe:** Excludes copied secrets from Windows Clipboard History (`Win+V`) and Cloud Clipboard, marks Android 13+ clips as `EXTRA_IS_SENSITIVE`, and wipes automatically on timer or vault lock.
- **Per-Folder PIN Lock:** Seal sensitive folders individually with a secondary PIN that re-locks whenever MV locks.
- **Privacy-First Updates:** Zero silent phone-home. Both apps only contact GitHub Releases when you click **Check for Updates** (or explicitly enable the opt-in toggle).

### MV Drop — Encrypted PC ↔ Phone QuickShare
Share files, folders, photos, passwords, people dossiers, and notes directly between **MV Desktop** and **MV Mobile** with **zero internet and zero cloud servers**:
1. Open **MV Drop** on PC to generate a fresh ephemeral **ECDH P-256** session, QR code, and one-time 8-character **Private Pairing Code** (`XXXX-XXXX`).
2. Connect from **MV Mobile** over local Wi-Fi, Phone Hotspot, Bluetooth Tether, or native Android **Bluetooth RFCOMM** and enter the Private Pairing Code.
3. Both devices verify a matching **6-digit Safety Code** via mutual **HMAC-SHA256** authentication, then transfer inside an **AES-256-GCM** encrypted tunnel with explicit **Accept / Decline** approval.

### Dedicated Workspaces & Offline Artifact Viewers
- **Workspaces:** Overview, Starred, Passwords & 2FA (offline RFC 6238 TOTP, health audit, history, generator), People Dossiers, Encrypted Notes (interactive checklists), Intel Map (pan/zoom knowledge graph), and MV Drop.
- **Offline Viewers:** Photo Book, HiDPI PDF Book, PowerPoint Slide Book, Editable Clipped Excel Sheets, Sandboxed Offline HTML/SVG Browser, RAM ZIP Inspector, Bound Notebook, and Custom CRT Video/Audio Player.
- **Safe Move from PC & Transaction Log:** Encrypts and verifies SHA-256 before removing originals (blocking OS/system directories), with 1-click Return-to-PC restoration.

---

## Repository Layout

- `src/` — Electron + React + TypeScript desktop app (Windows)
- `tests/` — Vitest cryptographic, Safe Move, MV Drop & updater test suite
- `mv-mobile/` — Native Android Kotlin + Jetpack Compose companion app
- `.github/workflows/release.yml` — Automated release build workflow (Windows `.exe` + Android `.apk` + `SHA256SUMS.txt`)

## Building from Source

### Desktop (Windows)

```bash
npm install
npm run typecheck
npm run test
npm run pack:win
```

### Android (`mv-mobile/`)

Requires JDK 17 and Android SDK 35:

```bash
cd mv-mobile
gradle assembleDebug
```

## License

Licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](./LICENSE).
