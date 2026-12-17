# ADR-0042: Native shell strategy (Capacitor + push only)

**Status:** Accepted (S73)  
**Date:** 2026-05-27

## Decision

Capacitor wraps the existing PWA for store-ready shells in S81+; S73–S80 ship push + offline only (no store submission).

## Consequences

- Developer portal v2 and push SLA are web-first.
- App Store assets deferred.

## Amendment 2026-12-17 — native shell WebView origins (iOS, Android)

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
| CORS `Access-Control-Allow-Origin` + credentials | Now echoes `capacitor://localhost` (and the Android origin, below) |
| CSRF Origin check on POST/PATCH/PUT/DELETE | Now accepts `capacitor://localhost` |
| WS presenter-role cookie trust (`routes/sessions/public.ts`) | Now trusts `capacitor://localhost` |
| localStorage partition: offline vote queue `qesto:offline-votes` (`src/lib/offline-vote-queue.ts`), preferences | Bound to `capacitor://localhost`; unchanged |
| `API_BASE_URL` | Shell builds must set an absolute `VITE_API_BASE_URL=https://qesto.cc` (CI already does). A relative `/api` would resolve against `capacitor://localhost`, which is the bundle. |

### localStorage carry-over

The effective origin does not change, so nothing is lost. If the scheme or hostname changes later, everything stored under the old origin is orphaned: the offline vote queue (at most 50 short-lived live-session votes, so low impact) and the user's preferences. No store build has shipped yet (there is no `ios/` project; see DD-29), so this has **no impact before the first store release**. After a release, any origin change needs a migration through `@capacitor/preferences`.

### Cookies / SameSite

The session cookie is `HttpOnly; Secure; SameSite=None` on `qesto.cc`. From `capacitor://localhost` it is a **third-party** cookie, and WKWebView's Intelligent Tracking Prevention is expected to block it. In that case login lasts only as long as the in-memory Bearer token (`src/api/client.ts`) and the WS bearer subprotocol, and does not survive an app restart. Follow-up (not in this change): persistent native auth, either a Keychain/Preferences-backed token or app-bound domains / `CapacitorCookies`.

### Android origin (added 2026-12-17, stacked on the iOS change)

**Finding.** With `androidScheme: 'https'` and no `server.hostname`, the Android WebView origin is `https://localhost`. The API rejected it in CORS, CSRF and WS cookie trust, so the Android shell could not make credentialed calls. Allowlisting `https://localhost` is unsafe: real browsers produce that origin for local HTTPS dev servers, and those browsers hold the `qesto.cc` `SameSite=None` cookie, so it would reopen the loopback CSRF hole that `csrf.ts` closes.

**How Capacitor forms the origin** (checked in `@capacitor/android` 7.6.11 and 9.2.0, identical): `Bridge.initWebView()` builds `localUrl = androidScheme + "://" + server.hostname` (default hostname `localhost`) and registers that authority with `WebViewLocalServer`, which intercepts every request to it and answers from the bundle. The host is never resolved through DNS from the app. `androidScheme` stays `https`, so the page is a secure context.

**Options considered.**

| Option | Verdict |
|---|---|
| Allowlist `https://localhost` | Rejected: reopens loopback CSRF (above). |
| Dedicated `server.hostname` under `qesto.cc`, allowlist that exact origin | **Chosen.** No auth-flow change, only one more exact origin in `NATIVE_SHELL_ORIGINS`. |
| Bearer-only Android shell (no cookies) | Not chosen now: changes the auth flow (login, refresh, WS auth) and needs its own security review. Still a valid hardening step later. |

**Decision.**

- Android shell origin: **`https://android-shell.qesto.cc`**. `capacitor.config.ts` exports `ANDROID_SHELL_HOSTNAME`, and `NATIVE_SHELL_ORIGINS` in `functions/api/lib/origin.ts` now lists `['capacitor://localhost', 'https://android-shell.qesto.cc']`. CORS, CSRF and WS cookie trust pick it up through the same `isNativeShellOrigin()` check, again an exact, case-insensitive match (no port, no path, no subdomains).
- **Reserved name, must never be served.** `android-shell.qesto.cc` must never get a DNS record, a Pages custom domain, a Worker route or a wildcard (`*.qesto.cc`) that covers it. As long as nothing serves it, no browser page can carry this origin. At the time of writing the name returns NXDOMAIN and the zone has no wildcard. Anyone adding DNS or a wildcard in the `qesto.cc` zone must check this ADR first.
- **Other apps.** Another Android app could configure the same hostname, but Android WebView cookies are per-app (per data directory), so it holds no Qesto cookie. Same argument as for iOS.
- **Per-platform hostname.** `server.hostname` is one key that both platforms read (iOS builds `capacitor://<hostname>` from it in `CAPInstanceDescriptor.swift`), and the Capacitor CLI writes the same `capacitor.config.json` to every platform it syncs. So `capacitor.config.ts` sets the hostname only when the Capacitor CLI targets Android alone; iOS keeps `capacitor://localhost`. A config-writing command (`sync`, `copy`, `update`, `run`) without exactly one platform throws with a clear message, and `npm run cap:sync` now runs `cap sync ios` and `cap sync android` separately (`cap:sync:ios` / `cap:sync:android` for one platform). Checked with the real CLI: `cap add android` / `cap sync android` write `"hostname": "android-shell.qesto.cc"`; bare `cap sync` refuses.
- **Cookies.** From `https://android-shell.qesto.cc`, calls to `https://qesto.cc` are **same-site**, so the `qesto_session` cookie should not be treated as third-party by Android WebView's third-party cookie blocking. Not yet observed on a device.
- **localStorage.** The Android origin changes from `https://localhost` to `https://android-shell.qesto.cc`, which would orphan the offline vote queue (`qesto:offline-votes`) and preferences stored under the old origin. No Android store build has shipped (there is no `android/` project), so there is **no impact**. After a store release, any change to this hostname needs a migration through `@capacitor/preferences`.
- `@capacitor/android` 9 (#1035) builds the origin the same way, so this holds across the upgrade.

### Pending Android device verification (not yet run)

1. `npm run build && npx cap add android` (later: `npm run cap:sync:android`), then run on an emulator.
2. In `chrome://inspect`, run `window.location.origin` in the WebView. Expect `https://android-shell.qesto.cc`.
3. Sign in and perform a write. No CORS failure and no `403 forbidden_origin`.
4. Check that `qesto_session` survives an app relaunch.

### Pending Mac verification (not yet run)

Needs Xcode 27 on macOS:

1. `npm ci && npm run build && npx cap add ios` (later: `npm run cap:sync:ios`), then run the app on an iOS simulator.
2. In Safari, open Develop → Simulator → Qesto and run `window.location.origin`. Expect `capacitor://localhost`.
3. Sign in, then perform a write (for example, create a session). The request to `https://qesto.cc/api/...` must not fail CORS or return `403 forbidden_origin`.
4. Check whether `qesto_session` persists across an app relaunch. This tells us whether the cookie follow-up above is needed before store release.

Record the observed result here and change the status line to "Verified on simulator".
