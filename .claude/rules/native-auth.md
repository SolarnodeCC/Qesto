---
paths:
  - "src/lib/native-*"
  - "src/api/client.ts"
  - "packages/capacitor-keychain/**"
  - "functions/api/routes/auth*"
---

# Native shell auth

**Native shell auth goes through the vault (ADR-0042):** in the iOS Capacitor shell the session cookie is third-party and blocked, so the session JWT is mirrored into the iOS Keychain by [`src/lib/native-session-vault.ts`](../../src/lib/native-session-vault.ts) (via `onAuthTokenChange` in `src/api/client.ts`) through the in-repo `QestoKeychain` plugin ([`packages/capacitor-keychain`](../../packages/capacitor-keychain), this-device-only and never synced, fixed in Swift) and rotated through `POST /api/auth/refresh` on launch. Never persist a token in localStorage, sessionStorage or `@capacitor/preferences`, and never call the vault outside `vaultEnabled()`: the web build stays in-memory token + HttpOnly cookie.
