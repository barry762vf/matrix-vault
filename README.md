<div align="center">
  <img src="src/renderer/assets/mv-logo.png" alt="MV — Matrix Vault" width="124" />

  <h1>MV — Matrix Vault</h1>

  <p>
    <strong>Your secrets shouldn't live on someone else's cloud — or in plaintext on your drive.</strong><br />
    An open-source, zero-knowledge encrypted personal vault, offline artifact reader, and encrypted PC ↔ Phone QuickShare suite for <strong>Windows</strong> and <strong>Android</strong>.
  </p>

  <p>
    <a href="https://github.com/barry762vf/matrix-vault/releases/latest/download/MV-Setup-2.0.0.exe">
      <img src="https://img.shields.io/badge/Download_Windows-v2.0.0_.exe_(64--bit)-10e87a?style=for-the-badge&logo=windows&logoColor=04120a&labelColor=0b110e" alt="Download Windows Installer" />
    </a>
    <a href="https://github.com/barry762vf/matrix-vault/releases/latest/download/MV-Mobile-2.0.0.apk">
      <img src="https://img.shields.io/badge/Download_Android-v2.0.0_.apk_(Rust_Core)-2dd4bf?style=for-the-badge&logo=android&logoColor=04120a&labelColor=0b110e" alt="Download Android APK" />
    </a>
    <a href="https://github.com/barry762vf/matrix-vault/releases/latest">
      <img src="https://img.shields.io/github/v/release/barry762vf/matrix-vault?style=for-the-badge&color=38bdf8&labelColor=0b110e" alt="Latest Release" />
    </a>
  </p>

  <p>
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/License-GPL--3.0-10e87a?style=flat-square&labelColor=0b110e" alt="GPL-3.0" />
    </a>
    <img src="https://img.shields.io/badge/Crypto-AES--256--GCM_%2B_scrypt_%2B_ECDH_P--256-10e87a?style=flat-square&labelColor=0b110e" alt="AES-256-GCM" />
    <img src="https://img.shields.io/badge/Telemetry-Zero_Cloud_%2F_Offline_First-2dd4bf?style=flat-square&labelColor=0b110e" alt="Offline First" />
    <a href="./SECURITY.md">
      <img src="https://img.shields.io/badge/Security-Threat_Model_%26_Audit-f59e0b?style=flat-square&labelColor=0b110e" alt="Security Policy" />
    </a>
  </p>
</div>

---

## Direct Downloads (v2.0.0)

| Platform | File | Direct Download | Notes |
| :--- | :--- | :--- | :--- |
| **Windows 10 / 11 (Installer)** | `MV-Setup-2.0.0.exe` | [**Direct Download (.exe)**](https://github.com/barry762vf/matrix-vault/releases/latest/download/MV-Setup-2.0.0.exe) | Persistent Rust Bluetooth Daemon + Secret Chat 2.0 (Voice Notes, View-Once Photos, Verified Contacts, Read Receipts) · Money 2.0 (IQD↔USD, 6M Cashflow, Receipts) · Emergency Recovery Key · PBKDF2 PINs · CSV Import, Wi-Fi QR & Seed Cards |
| **Windows 10 / 11 (Portable)** | `MV-Portable-2.0.0-win-x64.zip` | [**Direct Download (.zip)**](https://github.com/barry762vf/matrix-vault/releases/latest/download/MV-Portable-2.0.0-win-x64.zip) | No installer needed — unzip and run `MV.exe` directly |
| **Android (8.0+)** | `MV-Mobile-2.0.0.apk` | [**Direct Download (.apk)**](https://github.com/barry762vf/matrix-vault/releases/latest/download/MV-Mobile-2.0.0.apk) | BLE + RFCOMM Secret Chat 2.0 · Streaming MVB1 Storage + RAM Video/Audio Player + Pinch-Zoom PDF · Share-to-Vault + Private Camera + Quick Settings Tile · `.mvbackup` Export/Restore + Recovery Key · Money 2.0 + CSV Import |
| **Integrity Checksums** | `SHA256SUMS.txt` | [**Download Checksums**](https://github.com/barry762vf/matrix-vault/releases/latest/download/SHA256SUMS.txt) | Verify downloads locally · See [CODE_SIGNING.md](./CODE_SIGNING.md) |

<details>
<summary><strong>How to verify your download SHA-256 checksum</strong></summary>

On **Windows (PowerShell)**:
```powershell
Get-FileHash .\MV-Setup-2.0.0.exe -Algorithm SHA256
Get-FileHash .\MV-Mobile-2.0.0.apk -Algorithm SHA256
```
Compare the output hash against [`SHA256SUMS.txt`](https://github.com/barry762vf/matrix-vault/releases/latest/download/SHA256SUMS.txt) in the release.
</details>

---

## Why MV?

Most privacy apps force you to choose between a **password manager**, an **encrypted folder**, a **note app**, and a **cloud sync subscription**. MV unifies all of them into a single **100% offline, zero-knowledge vault** with an Apple Obsidian Glass × Matrix interface.

| Capability | Ordinary Folders | Cloud Vaults | **MV — Matrix Vault** |
| :--- | :---: | :---: | :---: |
| Zero cloud servers & zero accounts | ✅ | ❌ | **✅ 100% Offline** |
| Zero plaintext filenames, folders, or temp files on disk | ❌ | ⚠️ | **✅ Chunked AES-256-GCM** |
| Anti-Screenshot & Anti-AI Screen Shield | ❌ | ❌ | **✅ OS-level protection** |
| Duress / Decoy Password (plausible deniability) | ❌ | ❌ | **✅ Dual key slots** |
| Built-in Offline Readers (PDF/Photo/PPTX Books, Editable Excel, HTML) | ❌ | ❌ | **✅ 10 RAM-only viewers** |
| Passwords + Live Offline 2FA (TOTP) + People Dossiers + Intel Map | ❌ | Partial | **✅ Dedicated workspaces** |
| Encrypted PC ↔ Phone Transfer without Cloud (**MV Drop**) | ❌ | ❌ | **✅ ECDH + Private Code** |

---

## What's Inside

### 1. Zero-Knowledge Encryption (Desktop & Android)
- **Zero Disk Leakage:** Every file is split into **1 MB chunks** encrypted with **AES-256-GCM** (unique per-chunk IV, AAD binding, and HKDF-SHA256 subkeys). Videos, audio, PDFs, and photos stream strictly in **RAM** (`mv-stream://`) — never extracted to `%TEMP%`.
- **Master + Duress Decoy Password + Hardware Fingerprint Unlock:** Unlocking with your decoy password opens a completely separate, innocent vault while your real vault stays cryptographically indistinguishable. On Android, opt-in **Hardware Fingerprint / Screen-Lock Unlock** wraps the primary vault key inside AndroidKeyStore AES-256-GCM (with brute-force lockout & automatic wipe after 5 failed attempts, inactivity timer, and Vault Integrity Audit).
- **Anti-Screenshot & Anti-AI Shield:** Uses Windows `setContentProtection(true)` and Android `FLAG_SECURE` so screen capture tools and AI screen readers see a solid black screen.
- **Hardened Clipboard Auto-Wipe:** Excludes copied secrets from Windows 10/11 Clipboard History (`Win+V`) & Cloud Sync, flags Android 13+ clips as `EXTRA_IS_SENSITIVE`, shows a live countdown pill (`Clip 20s ×`), and wipes automatically on countdown or lock.
- **Per-Folder PIN Lock:** Right-click any folder to seal it with a secondary PIN that automatically re-locks whenever MV locks.
- **Safe Move from PC + Return-to-PC:** Import or safely move files/folders from disk with SHA-256 verification before removing originals (OS/system directories are strictly blocked), complete with an encrypted Transaction Log and 1-click **Return to PC**.

### 2. MV Drop — Universal Encrypted Device Sync (PC ↔ Phone, PC ↔ PC & Phone ↔ Phone)
Sync files, folders, photos, passwords, contacts, and notes across **any pair of devices** (`PC ↔ Phone`, `PC ↔ PC`, or `Phone ↔ Phone`) with **GZIP-before-AES-256-GCM compression**, **Smart Diff inventory** (only new or edited items are sent — zero wasted re-uploads!), and **Sync Direction & Consent Controls** (`Two-Way`, `Send Only`, `Receive Only`, plus optional *Ask before saving*):
1. **Local USB Direct & Wi-Fi / Hotspot LAN** (`0–1.3s` first-responder probe, zero internet).
2. **Zero-Knowledge Encrypted Blind Relay (`MV-RELAY-1` over HTTPS 443):** Automatically bridges through third-party firewalls (Kaspersky, Windows Firewall), mesh Wi-Fi AP isolation, or 4G/5G with end-to-end **ECDH P-256 + Private Code + mutual HMAC-SHA256 + GZIP + AES-256-GCM**.
3. **1-Click Shareable Sync Code (`MV1:...`) & On-Screen Android QR Hosting:** Copy/paste Sync Codes for effortless **PC ↔ PC** or camera-free pairing, or display a scannable Matrix QR right on your phone for **Phone ↔ Phone** sync.
4. **Native Bluetooth RFCOMM & Air-Gapped `.mvdrop` Transfer Files** (tucked cleanly under *More Ways to Connect*).

```mermaid
sequenceDiagram
    participant PC as MV Desktop (Windows)
    participant Phone as MV Mobile (Android)
    Note over PC: Generates ephemeral ECDH P-256 keypair<br/>+ one-time 8-char Private Pairing Code (XXXX-XXXX)
    Phone->>PC: GET /mv-drop/hello (discovers session + host public key)
    Note over PC,Phone: Both derive Session Key via<br/>HKDF-SHA256(ECDH_SharedSecret, Salt, "MV-DROP-v1:" + PrivateCode)
    Phone->>PC: POST /mv-drop/pair (client public key + HMAC proof)
    PC-->>Phone: Host HMAC proof + 6-digit Visual Safety Code
    Note over PC,Phone: User verifies matching 6-digit Safety Code<br/>Transfer sealed with AES-256-GCM + explicit Accept/Decline
```

### 3. Dedicated Workspaces & Offline Physical Artifact Viewers
- **Workspaces:**
  - **Overview:** Command hero, KPI summary, Recently Opened strip, visual folder shelf, and uniform artifact grid.
  - **Passwords & 2FA:** Split-pane vault with Health tabs (`All`, `2FA`, `Weak`, `Reused`, `Starred`), live offline RFC 6238 TOTP countdown rings, Password History, >180-day age warnings, and Random/Passphrase Generator.
  - **People Dossiers:** Encrypted contact profiles with encrypted avatar photos, relationship filters, copy pills, and linked records.
  - **Encrypted Notes:** Split/Edit/Read Markdown workspace with clickable auto-saving `- [ ]` / `- [x]` checklists.
  - **Intel Map:** Interactive pan/zoom knowledge graph with folder clustering, animated Matrix data pulses, 1-click **Connect Mode**, and Search Fly-To.
  - **Starred:** Executive quick-launch board with 1-click password copy.
- **10 Offline Artifact Viewers:** Photo Book (2-page flipbook), HiDPI PDF Book (2-page + Night Ink + bookmarks), PowerPoint `.pptx` Slide Book, Editable Clipped Excel `.xlsx`/`.csv` Sheet, Sandboxed Offline HTML/SVG Browser, RAM `.zip` Archive Inspector, Bound Word/Code Notebook, and Custom CRT Video/Audio Player.
- **Productivity Shortcuts:** Apple-style **Spotlight Search** in the titlebar, `Ctrl+K` Command Palette, `Ctrl+N` unified **Creation Studio**, **Spacebar Quick Look**, `Ctrl+Shift+L` Panic Lock, and `Ctrl+Shift+H` Stealth System Tray.

### 4. Privacy-First Smart Differential (Delta) Updates
MV **never phones home silently**. Both apps stay 100% offline unless you manually click **Check for Updates** (or explicitly enable the opt-in toggle on PC), which queries only the public GitHub Releases API:
- **Existing Users Download Only What Changed (`MVPTCH01`):** Instead of re-downloading the full installer or APK every release, MV compares your installed base SHA-256 and downloads only the compact differential patch (`~2.3 MB` on Windows, `~2.7 MB` on Android — saving ~89–97% bandwidth), reconstructs the update locally, and verifies exact `SHA-256` integrity before applying or falling back cleanly to the full installer!

---

## Architecture & Repository Layout

```text
matrix-vault/
├── mv-core-rs/               # Native Rust zero-knowledge cryptography core (AES-256-GCM, PBKDF2, HKDF, HMAC, Zeroize)
├── src/
│   ├── main/                 # Electron main process, scrypt + chunked AES-256-GCM vault engine, MV Drop QR Auto-Sync server
│   ├── renderer/             # React + TypeScript UI, dedicated workspaces, 10 offline artifact viewers
│   └── shared/               # Shared types, RFC 6238 TOTP, MV Drop ECDH crypto, folder PIN, updater
├── mv-mobile/                # Native Android app (Kotlin + Jetpack Compose + Rust JNI + CameraX QR + PDF/Photo/Intel Map)
├── tests/                    # Vitest suite (zero-knowledge disk audit, tamper detection, Safe Move, MV Drop)
└── .github/workflows/        # Automated Windows + Android release & SHA256SUMS CI pipeline
```

---

## Building From Source

### Windows Desktop (Node.js 20+)

```bash
git clone https://github.com/barry762vf/matrix-vault.git
cd matrix-vault
npm install
npm run typecheck
npm run test
npm run pack:win
```
Packaged outputs appear in `release/MV-Setup-1.0.0.exe` and `release/win-unpacked/MV.exe`.

### Android Companion (`mv-mobile/`, JDK 17 + Android SDK 35)

```bash
cd mv-mobile
gradle assembleDebug
```
APK output: `mv-mobile/app/build/outputs/apk/debug/app-debug.apk`.

---

## Security & Contributing

- **Security Audits & Disclosures:** Please read [SECURITY.md](./SECURITY.md) for our cryptographic specification and responsible disclosure guidelines.
- **Contributing:** PRs, security reviews, viewer improvements, and translations are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md).
- **License:** Released under the **GNU General Public License v3.0** ([LICENSE](./LICENSE)) so MV and its security improvements stay free and open source forever.

<div align="center">
  <br />
  <strong>If MV helps protect your privacy, consider giving the repo a ⭐ on GitHub!</strong>
</div>
