# ADR-0042: Native shell strategy (Capacitor + push only)

**Status:** Accepted (S73)  
**Date:** 2026-05-27

## Decision

Capacitor wraps the existing PWA for store-ready shells in S81+; S73–S80 ship push + offline only (no store submission).

## Consequences

- Developer portal v2 and push SLA are web-first.
- App Store assets deferred.

## Amendment 2026-12-17 — iOS WebView origin

**Status:** Accepted. Simulator check pending (see checklist below).

### Finding

`capacitor.config.ts` set `server.iosScheme: 'https'`, but that value never took effect. WKWebView refuses a custom scheme handler for any scheme it already handles (`http`, `https`). Capacitor's iOS `InstanceDescriptor.normalize()` checks `WKWebView.handlesURLScheme(scheme)` and silently resets such a value to the default, `capacitor`. The code is identical in `@capacitor/ios` 7.6.11 (current `main`) and 9.2.0 (the Capacitor 9 upgrade). **The effective iOS origin has always been `capacitor://localhost`.**

This is based on the Capacitor source. It has not yet been observed on a device, because no Mac was available when this was written.

### Decision

- `capacitor.config.ts` now states the real value, `iosScheme: 'capacitor'`. This matches Capacitor's default, so **runtime behaviour does not change**.
- The API trusts the shell origin through one allowlist, `NATIVE_SHELL_ORIGINS = ['capacitor://localhost']` in `functions/api/lib/origin.ts`. The CORS callback (`functions/api/app.ts`), the CSRF middleware (`functions/api/middleware/csrf.ts`) and the WebSocket cookie-trust check (`isTrustedBrowserOrigin`) all use it.
- The check compares the raw `Origin` header (trimmed, lower-cased) for an exact match. It cannot use `new URL(origin).origin`, because WHATWG URL gives a non-special scheme an opaque origin: `new URL('capacitor://localhost').origin === 'null'`. Before this change, that `'null'` result meant CORS, CSRF and WS trust all rejected the iOS shell.
- **Why trusting it is safe:** no regular browser can serve a page from the `capacitor:` scheme. Each iOS app has its own WKWebView cookie store, so another vendor's Capacitor app shares the origin string but holds no Qesto cookie. Bearer tokens are never attached automatically.

### What depends on the iOS origin

| Dependency | Effect |
|---|---|
| CORS `Access-Control-Allow-Origin` + credentials | Now echoes `capacitor://localhost` |
| CSRF Origin check on POST/PATCH/PUT/DELETE | Now accepts `capacitor://localhost` |
| WS presenter-role cookie trust (`routes/sessions/public.ts`) | Now trusts `capacitor://localhost` |
| localStorage partition: offline vote queue `qesto:offline-votes` (`src/lib/offline-vote-queue.ts`), preferences | Bound to `capacitor://localhost`; unchanged |
| `API_BASE_URL` | Shell builds must set an absolute `VITE_API_BASE_URL=https://qesto.cc` (CI already does). A relative `/api` would resolve against `capacitor://localhost`, which is the bundle. |

### localStorage carry-over

The effective origin does not change, so nothing is lost. If the scheme or hostname changes later, everything stored under the old origin is orphaned: the offline vote queue (at most 50 short-lived live-session votes, so low impact) and the user's preferences. No store build has shipped yet (there is no `ios/` project; see DD-29), so this has **no impact before the first store release**. After a release, any origin change needs a migration through `@capacitor/preferences`.

### Cookies / SameSite

The session cookie is `HttpOnly; Secure; SameSite=None` on `qesto.cc`. From `capacitor://localhost` it is a **third-party** cookie, and WKWebView's Intelligent Tracking Prevention is expected to block it. In that case login lasts only as long as the in-memory Bearer token (`src/api/client.ts`) and the WS bearer subprotocol, and does not survive an app restart. Addressed by the amendment **Persistent native auth (iOS)** below: the iOS shell keeps the session JWT in the Keychain and no longer depends on this cookie.

### Android gap (follow-up)

`androidScheme: 'https'` gives the origin `https://localhost`, which the API still rejects. It is deliberately not allowlisted: real browsers also produce that origin for local HTTPS dev servers, and those hold the `qesto.cc` `SameSite=None` cookie, so allowing it would reopen the loopback CSRF hole that `csrf.ts` closes. Candidate fixes: a dedicated `server.hostname` for the Android shell, or a Bearer-only shell that does not depend on cookies.

### Pending Mac verification (not yet run)

Needs Xcode 27 on macOS:

1. `npm ci && npm run cap:sync && npx cap add ios`, then run the app on an iOS simulator.
2. In Safari, open Develop → Simulator → Qesto and run `window.location.origin`. Expect `capacitor://localhost`.
3. Sign in, then perform a write (for example, create a session). The request to `https://qesto.cc/api/...` must not fail CORS or return `403 forbidden_origin`.
4. Check whether `qesto_session` persists across an app relaunch. This tells us whether the cookie follow-up above is needed before store release.

Record the observed result here and change the status line to "Verified on simulator".

## Amendment 2026-12-17 — Persistent native auth (iOS)

**Status:** Accepted. Simulator verification pending (checklist below). Must be checked on a simulator, and M1/M2 below closed, before the iOS shell reaches real users.

### Problem

From `capacitor://localhost` the `qesto_session` cookie is third-party, and WKWebView has blocked all third-party cookies by default since iOS 13.4. The only credential left is the in-memory Bearer token in `src/api/client.ts`, so **sign-in does not survive an app relaunch**. This follows from documented WebKit behaviour. It has not been observed on a device yet, because no Mac was available (item 4 of the checklist above still records the observation).

### Decision

In the **iOS shell only**, the session JWT is kept in the iOS Keychain and rotated on every launch:

- **Storage:** `src/lib/native-session-vault.ts` uses `@aparajita/capacitor-secure-storage` with `KeychainAccess.whenUnlockedThisDeviceOnly` and `sync=false`. The item is never synced to iCloud Keychain and never restored to another device from a backup. `capacitor-secure-storage-plugin` was rejected because it hard-codes `afterFirstUnlock`.
- **Mirroring:** `src/api/client.ts` gains `onAuthTokenChange()`. The vault subscribes to it, so every existing `setAuthToken()` call site keeps the Keychain in sync with no per-site changes: login, MFA, signup, password reset, step-up, revoke-others, logout, and the 401 handler.
- **Launch:** `restoreNativeSession()` runs before the first `/api/auth/me`. It reads the stored token and calls `POST /api/auth/refresh` with it as the Bearer.
  - The route mints a new JWT, revokes every token presented (the cookie and the same user's bearer), and returns the new token in the body **only when `Origin` is exactly `capacitor://localhost`** (`isNativeShellOrigin`).
  - A 401 clears the Keychain. A network or server error keeps the stored token, so launching without network does not sign the user out.
  - The restore runs at most once per launch, because React StrictMode's second concurrent rotation would present an already-revoked token.
- **Reinstall:** iOS deletes app storage on uninstall, but Keychain items survive it. A non-secret install marker in `@capacitor/preferences` therefore tells a fresh install apart, and on a fresh install any leftover Keychain token is deleted before restore.
- **Server controls, unchanged and reused:** the per-token revocation list, the DD-09 session epoch (password reset, "sign out other devices"), logout revocation, and the 14-day JWT TTL, which rotation turns into a sliding window.
- `/api/auth/refresh` now answers `403` while impersonating. Before, an admin impersonating a user could exchange the impersonation token for an ordinary 14-day session for the target, escaping DD-23's time box. The response is also `Cache-Control: no-store`.
- `useAuth` drops the in-memory token only on a **401** from `/api/auth/me`, not on network or 5xx errors.

### Web build: unchanged

`vaultEnabled()` requires `Capacitor.isNativePlatform()` **and** `getPlatform() === 'ios'`. In a browser every vault call is a no-op. The plugin, `@capacitor/core` and `@capacitor/preferences` sit in a dynamically imported chunk that browsers never load (`vite.config.ts` keeps them out of the eager `vendor` chunk). The plugin's own web fallback, which writes to localStorage, is unreachable. A browser cannot send `Origin: capacitor://localhost`, so `/refresh` never returns a token in the body to a browser. Web sessions keep the in-memory token and the HttpOnly cookie.

### Options rejected

| Option | Why not |
|---|---|
| Opaque refresh token in D1, with rotation and reuse detection | Stronger, and allows listing devices, but needs a schema migration and new routes. It remains the upgrade path if M1/M2 cannot be closed on the JWT. |
| `CapacitorHttp` / `CapacitorCookies` (native cookie jar) | Patches `fetch`/XHR app-wide, with different behaviour for uploads, `AbortSignal` and streaming. Whether it works can only be verified on a device. |
| WKAppBoundDomains + `limitsNavigationsToAppBoundDomains` | Does not make a cross-site API cookie first-party for a page served from `capacitor://localhost`. |
| `@capacitor/preferences` for the token | Not encrypted. |

### Security review (qesto-security, 2026-12-17)

**Verdict: ship with follow-ups.** There are no critical or high findings.

- **Fixed in this change:**
  - impersonation-to-session escalation (403);
  - a bearer is revoked only if it verifies as the same user's token;
  - the 401-only rule is applied in both `useAuth` paths;
  - fresh installs discard a Keychain token left by a previous install;
  - `no-store` on the refresh response.
- **Accepted:**
  - A jailbroken device can read the Keychain; the token is revocable.
  - XSS in the WebView can read the token through the bridge, the same exposure as the existing in-memory bearer. It can also write an attacker's token into the vault (low impact).
  - A response lost after rotation signs the user out on the next `/me`; this is availability only.

**Open. Must close before the shell reaches real users:**

| ID | Finding | Planned fix |
|---|---|---|
| M1 | No reuse detection on rotation. KV is not atomic, so a stolen copy rotated first wins silently. | Mark rotated tokens; presenting a rotated token bumps the session epoch (kills the family). Or move rotation to D1 with a conditional UPDATE. |
| M2 | No absolute session lifetime: every launch renews for 14 days. The epoch compares against `iat`, which a refresh served from a stale KV point of presence right after a password reset can outlive. | Add an `auth_time` claim at login, carried through `/refresh`. Compare the epoch against `auth_time`, and cap `now - auth_time` at about 90 days. |
| L5 | KeychainSwift (`~> 21.0`) floats in the podspec. | When `ios/` is added, commit `ios/App/Podfile.lock` and pin KeychainSwift exactly. |
| L6 | No dedicated rate limit on `/api/auth/refresh` (pre-existing). | Add a sustained per-user limit next to `/api/auth/request`. |

### Known gaps

- **Sign-in methods:** magic link, Google OAuth and SAML open in the system browser, so the session lands in Safari, not the app. Today the shell can only sign in with password (plus MFA). Follow-up: universal links or `ASWebAuthenticationSession` handing a one-time code back to the app.
- **Android:** not covered. Its origin `https://localhost` is still rejected (see "Android gap" above), and `vaultEnabled()` excludes it.
- **Idle limit:** after 14 days without opening the app, the stored token has expired and the user signs in again.

### Pending Mac verification: persistent auth

These steps run on the same setup as the checklist above. Shell builds need `VITE_API_BASE_URL=https://qesto.cc npm run cap:sync`.

1. With a build where `restoreNativeSession` returns early (vault off), sign in, force-quit and relaunch. Record whether `qesto_session` survived; this is item 4 above. Expected: it did not.
2. Normal build: sign in with a password, force-quit, relaunch. Expect to still be signed in. In Web Inspector, confirm that the first request is `POST /api/auth/refresh` and its response has `data.token`.
3. Log out, force-quit, relaunch. Expect to be signed out.
4. Sign in, then use "sign out other devices" from another device or a password reset, then relaunch. Expect to be signed out.
5. Airplane mode, relaunch. Expect the Keychain token not to be deleted. Back online, relaunch: signed in.
6. Delete the app, reinstall, launch. Expect to be signed out (the token from the previous install is discarded).
7. Web Inspector: `localStorage`, `sessionStorage` and cookies hold no session token.

Record the results here and change the status line to "Verified on simulator".

