# Code Signing & Eliminating Antivirus / SmartScreen / Smart App Control Warnings

## Why Windows Defender, SmartScreen & Smart App Control Flag Unsigned Apps

MV — Matrix Vault is 100% open source (GPL-3.0) with zero telemetry and zero malware. However, modern Windows 11 security features enforce **cryptographic publisher identity**, not just malware scanning:

1. **Windows 11 Smart App Control (SAC):** Strictly blocks **every** downloaded `.exe` that does not carry a valid **Authenticode Digital Signature** from a Microsoft-trusted Certificate Authority (CA), regardless of how clean the source code is.
2. **Microsoft Defender SmartScreen & Chrome/Edge:** Flags newly compiled unsigned `.exe` installers until they either carry a CA-issued code signing certificate or accumulate thousands of verified downloads.
3. **Android Play Protect / OEM Scanners:** Flags APKs signed with the public `Android Debug` (`debug.keystore`) key; switching to a dedicated private Release Keystore eliminates that warning.

---

## Permanent Fix #1 (FREE for Open Source): SignPath Foundation

Because MV — Matrix Vault is an open-source **GPL-3.0** project on GitHub, it qualifies for **100% FREE Authenticode Code Signing** via the **[SignPath Foundation](https://signpath.org/)**:

1. Apply at https://signpath.org/ (select Open Source / GPL-3.0 GitHub repo `barry762vf/matrix-vault`).
2. Add the official SignPath GitHub Action (`signpath/github-action-submit-signing-request`) to `.github/workflows/release.yml`.
3. Every tagged GitHub Release (`v*`) is automatically built in GitHub Actions and Authenticode-signed by SignPath's trusted CA certificate — clearing **Windows Smart App Control**, **SmartScreen**, **Edge/Chrome**, and **Antivirus** warnings!

---

## Permanent Fix #2 (Instant Day-1 Trust): Microsoft Azure Trusted Signing

If you want **instant Day-1 SmartScreen & Smart App Control trust** (~$9.99/month, no $400 hardware USB token required):

1. Enroll in **[Microsoft Azure Trusted Signing](https://azure.microsoft.com/en-us/products/trusted-signing)** (Individual or Organization identity verification).
2. Configure `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, and `AZURE_CLIENT_SECRET` in your GitHub Repository Secrets, or add `WIN_CSC_LINK` (base64 `.pfx`) + `WIN_CSC_KEY_PASSWORD` for standard OV/EV certificates.
3. `.github/workflows/release.yml` automatically picks up `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` during `npm run pack:win`.

---

## Fast False-Positive Clearing (Takes ~2–6 Hours Per Release)

For any release binary that triggers a heuristic warning before your CA certificate is active, submit the `.exe` directly as the software developer:

- **Microsoft Defender / SmartScreen Developer Submission:** https://www.microsoft.com/en-us/wdsi/filesubmission *(Choose "Software developer" → "Incorrectly detected as malware / PUA")*
- **Kaspersky Threat Intelligence Portal (OpenTIP):** https://opentip.kaspersky.com/ *(Upload file → click "Submit to reanalyze" if falsely flagged)*
- **VirusTotal Transparency:** Upload each release SHA-256 to https://www.virustotal.com/ and link the clean scan report in your Release Notes.

---

## Permanent Fix #3 (Android): Dedicated Release Keystore

Never ship production Android APKs signed with `debug.keystore` (`CN=Android Debug`). Generate a unique, private 4096-bit release keystore stored **outside** this git repository:

```powershell
mkdir $env:USERPROFILE\.mv-signing
keytool -genkey -v -keystore "$env:USERPROFILE\.mv-signing\mv-release.jks" `
  -alias mvrelease -keyalg RSA -keysize 4096 -validity 9125 `
  -dname "CN=MV Matrix Vault, O=MV Open Source"
```

Then base64-encode `mv-release.jks` into GitHub Secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASS`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASS`) so `.github/workflows/release.yml` signs every release APK automatically.

---

## Verifying GitHub Build Provenance

All CI-built releases include official GitHub Cryptographic Build Provenance attestations (`actions/attest-build-provenance`). Any user can verify a downloaded installer came unmodified from this public repo:

```bash
gh attestation verify MV-Setup-1.4.0.exe --repo barry762vf/matrix-vault
```
