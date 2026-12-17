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

The session cookie is `HttpOnly; Secure; SameSite=None` on `qesto.cc`. From `capacitor://localhost` it is a **third-party** cookie, and WKWebView's Intelligent Tracking Prevention is expected to block it. In that case login lasts only as long as the in-memory Bearer token (`src/api/client.ts`) and the WS bearer subprotocol, and does not survive an app restart. Follow-up (not in this change): persistent native auth, either a Keychain/Preferences-backed token or app-bound domains / `CapacitorCookies`.

Android is handled in its own amendment below.

### Pending Mac verification (not yet run)

Needs Xcode 27 on macOS:

1. `npm ci && npm run cap:sync && npx cap add ios`, then run the app on an iOS simulator.
2. In Safari, open Develop → Simulator → Qesto and run `window.location.origin`. Expect `capacitor://localhost`.
3. Sign in, then perform a write (for example, create a session). The request to `https://qesto.cc/api/...` must not fail CORS or return `403 forbidden_origin`.
4. Check whether `qesto_session` persists across an app relaunch. This tells us whether the cookie follow-up above is needed before store release.

Record the observed result here and change the status line to "Verified on simulator".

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

