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

Android is handled in its own amendment below.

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

- **Storage:** `src/lib/native-session-vault.ts` stores the token through the in-repo `QestoKeychain` plugin (`packages/capacitor-keychain`, JS side `src/lib/native-keychain.ts`). The plugin writes a generic-password item with `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` and `kSecAttrSynchronizable = false`. That policy is fixed in Swift, not passed from JS. The item is never synced to iCloud Keychain and never restored to another device from a backup. Third-party plugins were rejected (see "Options rejected").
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

`vaultEnabled()` requires `Capacitor.isNativePlatform()` **and** `getPlatform() === 'ios'`. In a browser every vault call is a no-op. `src/lib/native-keychain.ts`, `@capacitor/core` and `@capacitor/preferences` sit in dynamically imported chunks that browsers never load (`vite.config.ts` keeps them out of the eager `vendor` chunk). The plugin has no web implementation, so off the iOS shell every call rejects; nothing ever falls back to localStorage. A browser cannot send `Origin: capacitor://localhost`, so `/refresh` never returns a token in the body to a browser. Web sessions keep the in-memory token and the HttpOnly cookie.

### Options rejected

| Option | Why not |
|---|---|
| Opaque refresh token in D1, with rotation and reuse detection | Stronger, and allows listing devices, but needs a schema migration and new routes. It remains the upgrade path if M1/M2 cannot be closed on the JWT. |
| `CapacitorHttp` / `CapacitorCookies` (native cookie jar) | Patches `fetch`/XHR app-wide, with different behaviour for uploads, `AbortSignal` and streaming. Whether it works can only be verified on a device. |
| WKAppBoundDomains + `limitsNavigationsToAppBoundDomains` | Does not make a cross-site API cookie first-party for a page served from `capacitor://localhost`. |
| `@capacitor/preferences` for the token | Not encrypted. |
| `capacitor-secure-storage-plugin` | Hard-codes `afterFirstUnlock`, which is not a this-device-only class. |
| `@aparajita/capacitor-secure-storage` (shipped first, in SolarnodeCC/Qesto#1039) | No Capacitor 9 release. 8.0.1 declares `@capacitor/core`/`ios`/`android` `^8` as regular dependencies, and its `Package.swift` requires `capacitor-swift-pm` from 8.0.0 (8.x only), which a Capacitor 9 SPM project cannot resolve. It also pulled in KeychainSwift. It blocked the Capacitor 9 upgrade (SolarnodeCC/Qesto#1035), so it was replaced by the in-repo plugin before any iOS build shipped. No stored items needed migrating. |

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
| L5 | ~~KeychainSwift (`~> 21.0`) floats in the podspec.~~ **Closed:** the in-repo plugin calls the Security framework directly and has no third-party native dependency. | n/a |
| L6 | No dedicated rate limit on `/api/auth/refresh` (pre-existing). | Add a sustained per-user limit next to `/api/auth/request`. |

### Known gaps

- **Sign-in methods:** magic link, Google OAuth and SAML open in the system browser, so the session lands in Safari, not the app. Today the shell can only sign in with password (plus MFA). Follow-up: universal links or `ASWebAuthenticationSession` handing a one-time code back to the app.
- **Android:** not covered. The Android shell is Bearer-only (see "Android shell origin: Bearer-only" below), and `vaultEnabled()` excludes it, so Android sign-in still lasts only until the app restarts. Extending the vault to Android (Keystore-backed) is the follow-up listed there.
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
8. The in-repo plugin builds: Xcode resolves the `QestoCapacitorKeychain` package that `cap sync ios` writes into `ios/App/CapApp-SPM/Package.swift`, and compiles it without warnings. In Web Inspector, `await Capacitor.Plugins.QestoKeychain.get({ key: 'qesto_session_jwt' })` returns `{ value: … }` after sign-in. This Swift has never been compiled, because no Mac was available when it was written.

Record the results here and change the status line to "Verified on simulator".

## Amendment 2026-12-17 — Android shell origin: Bearer-only

**Status:** Accepted. Emulator check pending (see checklist below).

### Finding

`androidScheme: 'https'` with the default hostname gives the Android WebView the origin `https://localhost`. The API rejected it in CORS, CSRF and WS cookie trust. It cannot simply be allowlisted like `capacitor://localhost`: real browsers also produce `https://localhost` for a local HTTPS dev server on port 443, and those browsers hold the `qesto.cc` `SameSite=None` session cookie. Giving that origin cookie authority would reopen the loopback CSRF hole that `functions/api/middleware/csrf.ts` closes, and with credentialed CORS a page on it could also read cookie-authenticated responses.

### Options evaluated

| Option | Verdict |
|---|---|
| Allowlist `https://localhost` like iOS | **Rejected.** This is the loopback CSRF hole described above. |
| Dedicated `server.hostname` (for example `android.qesto.cc` → origin `https://android.qesto.cc`) | **Rejected for now.** In Capacitor 7.6, `server.hostname` is a single key that both `CapConfig.java` (Android) and `CAPInstanceDescriptor.swift` (iOS) read, with no per-platform override. Setting it would also move the iOS origin to `capacitor://<host>`. That invalidates the iOS allowlist above and its pending simulator check, and drops the `localhost` secure-context guarantee on iOS. It also turns a DNS name into a credentialed origin, so a dangling record or subdomain takeover would become CSRF plus credentialed CORS reads against production. It does have one upside, kept here for the future: the session cookie would become same-site, which gives persistent cookie login on Android. Revisit if per-platform config becomes possible. |
| **Bearer-only Android shell** | **Accepted.** `https://localhost` gets no cookie authority. The origin does not change, iOS is untouched, and there is no DNS dependency. |

### Decision

One allowlist, `BEARER_ONLY_SHELL_ORIGINS = ['https://localhost']` in `functions/api/lib/origin.ts`, with `isBearerOnlyShellOrigin()`. It is an exact match after URL normalisation, so `https://localhost:8443`, `http://localhost` and look-alike hosts do not match. It is **not** part of `NATIVE_SHELL_ORIGINS`.

| Layer | Rule for `https://localhost` |
|---|---|
| CORS (`functions/api/app.ts`) | A separate `cors()` instance echoes the origin with **no** `Access-Control-Allow-Credentials` (preflight and actual responses). A browser page on that origin cannot read cookie-authenticated responses, and the shell can read responses to its Bearer requests. An API served on `https://localhost` itself keeps the normal same-origin credentialed rule. |
| CSRF (`middleware/csrf.ts`) | An unsafe request passes **only if it has no `Cookie` header at all**. With any cookie (`qesto_session`, `qesto_impersonation`, anything else) it falls through to the mismatch rule and gets `403 forbidden_origin`. That is exactly the attacker case, because a `text/plain` simple POST carries the cookie. Without a cookie there is no ambient authority to forge: the request is either unauthenticated or carries a Bearer token the attacker does not have. |
| WS presenter (`isTrustedBrowserOrigin`) | Stays `false` in every environment, so the presenter cookie is refused. The shell presents through the existing `qesto.bearer.<jwt>` subprotocol (`src/hooks/liveSessionWsTransport.ts`). |
| Client (`src/api/client.ts`) | `requestCredentials()` returns `'omit'` when `nativePlatform() === 'android'` and `'include'` otherwise. The Bearer header comes from the in-memory token, which password login, signup and MFA verification return in JSON. |

### localStorage

The origin is unchanged (`https://localhost`), so nothing is orphaned. Also, there is no `android/` project and no store build yet.

### Known limits / follow-ups

- **Login persistence.** The Bearer token lives only in memory, so the user must sign in again after an app restart. `/api/auth/me` bootstrap relies on the cookie, which the shell does not send. Before store release, persist the token natively (Android Keystore or `@capacitor/preferences` with encryption). This follow-up is shared with the iOS cookie/ITP item above. Even before this change, cookies on Android would have been third-party (`https://localhost` → `qesto.cc`), and Android WebView blocks those by default.
- **Magic-link and SSO login** are top-level navigations that end in a cookie. In the shell they need a deep-link handoff that returns a token. Until then, use password login in the shell.
- **Relative `/api` fetches** that bypass `API_BASE_URL`, and hard-coded `credentials: 'include'` calls, need to move onto `api()` to work in either shell. Examples: `src/lib/user-preferences.ts`, `src/components/SloDashboardPanel.tsx`, `src/hooks/useAdminMetrics.ts`.

### Pending emulator verification (not yet run)

Needs the Android SDK and an emulator:

1. `npm ci && npm run cap:sync && npx cap add android`, then run the app on an emulator.
2. In desktop Chrome, open `chrome://inspect`, inspect the Qesto WebView and run `location.origin`. Expect `https://localhost`.
3. Sign in with a password, then perform a write (for example, create a session). The request to `https://qesto.cc/api/...` must carry `Authorization: Bearer`, carry no `Cookie`, and must not fail CORS or return `403 forbidden_origin`.
4. Start a live session as presenter. The WS handshake must offer `qesto.bearer.*`, and the host must get the presenter role.

Record the observed result here and change the status line to "Verified on emulator".

## Toolchain update — Capacitor 9 (2026-12-17)

The shell moved from Capacitor 7 to 9 in one coordinated change: `@capacitor/core`, `cli`, `ios` and `android` are on `^9.2.0`, and `app`, `preferences` and `push-notifications` are on `^9.0.2`. Keep these majors matched; a CLI ahead of core is unsupported. `@capacitor/cli@9.2.0` is the first 9.x release that depends on `tar ^8.0.2`, which retired the `tar` audit acceptance (DD-02, `ops/ci/audit-allowlist.json`).

Developer minimums, from the official 8.0 and 9.0 migration guides:

| | Minimum |
|---|---|
| Node | 24 (`.nvmrc`, `engines`); CI already runs 24 |
| Xcode / iOS deployment target | 27 / 16.0 |
| Android Studio | 2026.1.4 |
| AGP / Gradle wrapper | 9.4.1 / 9.8.2 |
| minSdk / compileSdk / targetSdk | 26 / 37 / 37 |

`ios/` and `android/` are generated, not committed. If you have a local project from Capacitor 7, either delete it and run `npx cap add ios|android`, or run `npx cap migrate`. Then work through the manual steps the guide lists: the SwiftUI entry point on iOS, and the edge-to-edge and Gradle cleanups on Android. Re-run `npm run cap:sync` afterwards.

Config change: Capacitor 9 no longer supports the deprecated iOS `alert` push presentation option. `PushNotifications.presentationOptions` is now `['badge', 'sound', 'banner', 'list']`.

Keychain plugin: `@aparajita/capacitor-secure-storage` has no Capacitor 9 release, so the upgrade replaced it with the in-repo `QestoKeychain` plugin (`packages/capacitor-keychain`, installed as `file:packages/capacitor-keychain`). Its `Package.swift` follows the official Capacitor 9 plugins: `github.com/ionic-team/capacitor.git` from `9.0.0`, iOS 16. A CocoaPods podspec is included for CocoaPods projects. It is iOS-only, so Android skips it. `tests/unit/capacitor-keychain-plugin.test.ts` pins the SPM, podspec and JS names to what the CLI derives and the Swift package floor to the app's Capacitor major, so when you bump Capacitor, bump `from:` in `Package.swift` and the `peerDependencies` floor together. Checked with CLI 9.2.0 on Linux: `cap add ios` lists `@qesto/capacitor-keychain@1.0.0`, writes `.package(name: "QestoCapacitorKeychain", path: "../../../packages/capacitor-keychain")` into `CapApp-SPM/Package.swift` and `QestoKeychainPlugin` into `packageClassList`, and `cap add android` skips it.
