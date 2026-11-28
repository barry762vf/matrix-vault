# Security Policy & Cryptographic Overview

MV — Matrix Vault is designed as a **zero-knowledge, offline-first personal vault**. Because privacy tools must earn trust through transparency, our entire cryptographic implementation is open source and auditable.

## Cryptographic Primitives

| Component | Desktop (Windows) | Mobile (Android) |
| :--- | :--- | :--- |
| **Key Derivation** | `scrypt` (`N=131072, r=8, p=1`, 32-byte random salt) | `PBKDF2WithHmacSHA256` (210,000 iterations, 32-byte salt) |
| **Vault Data Encryption** | Chunked `AES-256-GCM` (1 MB chunks, per-chunk 96-bit IV + AAD + `HKDF-SHA256` subkey) | `AES-256-GCM` (per-blob 96-bit IV + AAD) |
| **MV Drop Key Exchange** | Ephemeral `ECDH P-256` (`secp256r1`) + 8-char Private Pairing Code + `HKDF-SHA256` | Identical wire-compatible `ECDH P-256` + `HKDF-SHA256` |
| **MV Drop Authentication** | Mutual `HMAC-SHA256` proof + 6-digit Visual Safety Code | Identical wire-compatible mutual `HMAC-SHA256` + Safety Code |
| **MV Drop Payload Tunnel** | `AES-256-GCM` authenticated envelope with session AAD | Identical `AES-256-GCM` authenticated envelope |
| **Screen Protection** | Electron `setContentProtection(true)` | `WindowManager.LayoutParams.FLAG_SECURE` |
| **Clipboard Hygiene** | Windows Clipboard History / Cloud Sync exclusion flags + auto-wipe | Android 13+ `EXTRA_IS_SENSITIVE` + auto-wipe |

## Threat Model

**Protected Against:**
- Disk inspection, forensic scraping, and AI/OS indexing of vault files, filenames, folder structures, or thumbnails (zero plaintext stored on disk; RAM-only media streaming).
- Passive or active network sniffing during PC ↔ Phone **MV Drop** transfers (ephemeral ECDH + out-of-band Private Pairing Code + mutual HMAC + Safety Code).
- Unauthorized screenshots, screen recording, and AI desktop vision capture while Screen Shield is enabled.
- Coerced unlock scenarios via optional **Duress Decoy Password** key slot.

**Out of Scope:**
- A device already compromised at the OS kernel level (rootkits, hardware keyloggers, or live RAM dumpers running with administrator privileges while the vault is unlocked).
- Weak or reused master passwords chosen by the user.

## Reporting a Vulnerability

If you discover a cryptographic flaw, memory/disk leakage bug, or security vulnerability:

1. **Do not open a public issue** with exploit details.
2. Use GitHub's **Private Vulnerability Reporting** (Security tab → *Report a vulnerability*) on [`barry762vf/matrix-vault`](https://github.com/barry762vf/matrix-vault/security).
3. Include reproduction steps, affected version/platform, and impact assessment.

We will acknowledge reports promptly and credit researchers (with permission) once patched.
