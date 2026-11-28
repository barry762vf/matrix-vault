# Contributing to MV — Matrix Vault

Thank you for helping make **MV** stronger, faster, and more secure!

## Core Principles

1. **Zero Cloud & Zero Telemetry:** Never add analytics, crash reporters, remote fonts, or silent background network calls.
2. **Zero Disk Leakage:** Never write decrypted vault contents, previews, or filenames to temporary folders on disk.
3. **Cross-Platform Crypto Parity:** Any change to the **MV Drop** protocol in `src/shared/mvDropCrypto.ts` must stay byte-for-byte compatible with `mv-mobile/app/src/main/java/com/mv/vault/crypto/MvDropCrypto.kt`.
4. **Tests Required:** Security, vault, and protocol changes must include Vitest coverage in `tests/vault.test.ts`.

## Local Setup

### Desktop
```bash
npm install
npm run typecheck
npm run test
npm run start
```

### Android (`mv-mobile/`)
```bash
cd mv-mobile
gradle assembleDebug
```

## Pull Request Checklist
- [ ] `npm run typecheck` passes with 0 errors
- [ ] `npm run test` passes all tests
- [ ] No sensitive files, test vaults (`*.mvault`), or build artifacts are staged
- [ ] UI changes keep the Apple Obsidian Glass + Matrix aesthetic with crisp vector icons (no emojis)
