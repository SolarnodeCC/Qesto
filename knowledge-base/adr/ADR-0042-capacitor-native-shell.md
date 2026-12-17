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

### Android gap (follow-up)

`androidScheme: 'https'` gives the origin `https://localhost`, which the API still rejects. It is deliberately not allowlisted: real browsers also produce that origin for local HTTPS dev servers, and those hold the `qesto.cc` `SameSite=None` cookie, so allowing it would reopen the loopback CSRF hole that `csrf.ts` closes. Candidate fixes: a dedicated `server.hostname` for the Android shell, or a Bearer-only shell that does not depend on cookies.

### Pending Mac verification (not yet run)

Needs Xcode 27 on macOS:

1. `npm ci && npm run cap:sync && npx cap add ios`, then run the app on an iOS simulator.
2. In Safari, open Develop → Simulator → Qesto and run `window.location.origin`. Expect `capacitor://localhost`.
3. Sign in, then perform a write (for example, create a session). The request to `https://qesto.cc/api/...` must not fail CORS or return `403 forbidden_origin`.
4. Check whether `qesto_session` persists across an app relaunch. This tells us whether the cookie follow-up above is needed before store release.

Record the observed result here and change the status line to "Verified on simulator".
