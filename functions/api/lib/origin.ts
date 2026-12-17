import type { Env } from '../types'

export function normaliseOrigin(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

export function resolveExpectedOrigin(env: Pick<Env, 'PAGES_URL' | 'API_URL'>, requestUrl: string): string | null {
  return normaliseOrigin(env.PAGES_URL) ?? normaliseOrigin(env.API_URL) ?? normaliseOrigin(requestUrl)
}

/**
 * Loopback hosts used by `wrangler dev --local` and Playwright.
 *
 * Route middleware already skips rate limits here. In-route auth IP gates
 * must do the same: wrangler stamps every request with
 * `cf-connecting-ip: 127.0.0.1`, so a full E2E suite otherwise shares one
 * 20/15min signup bucket and later tests 429.
 */
export function isLocalDevHost(requestUrl: string): boolean {
  try {
    const host = new URL(requestUrl).hostname
    return host === 'localhost' || host === '127.0.0.1'
  } catch {
    return false
  }
}


/**
 * Origins of Qesto's own Capacitor native shell (ADR-0042, amendment 2026-12-17).
 *
 * iOS: Capacitor serves the bundle from `capacitor://localhost` (WKWebView
 * cannot take a custom handler for http/https, so `iosScheme` is `capacitor`).
 *
 * Why trusting it is safe for credentialed requests: no regular browser can
 * load a page from the `capacitor:` scheme, and each iOS app has its own
 * WKWebView cookie store — another vendor's Capacitor app shares the origin
 * string but holds no Qesto cookie. Bearer tokens are never attached
 * automatically. Non-browser clients can forge any Origin anyway; CSRF is a
 * browser threat.
 *
 * Android (`https://localhost`) is deliberately NOT listed: that origin is also
 * produced by local HTTPS dev servers in real browsers holding the qesto.cc
 * SameSite=None cookie, so allowing it would reopen the CSRF hole csrf.ts
 * closes for loopback.
 */
export const NATIVE_SHELL_ORIGINS: readonly string[] = ['capacitor://localhost']

/**
 * Exact match against NATIVE_SHELL_ORIGINS on the raw Origin header.
 *
 * Must NOT go through `normaliseOrigin`: WHATWG URL gives non-special schemes
 * an opaque origin, so `new URL('capacitor://localhost').origin === 'null'`.
 */
export function isNativeShellOrigin(raw: string | null | undefined): boolean {
  if (!raw) return false
  return NATIVE_SHELL_ORIGINS.includes(raw.trim().toLowerCase())
}

/**
 * Origins of Qesto's Android Capacitor shell (ADR-0042, amendment 2026-12-17 —
 * "Android shell origin: Bearer-only").
 *
 * Android serves the bundle from `https://localhost` (`androidScheme: 'https'`,
 * default hostname). Real browsers produce that SAME origin for a local HTTPS
 * dev server on port 443, and those browsers hold the qesto.cc SameSite=None
 * session cookie. So this origin gets NO cookie authority anywhere:
 *   • CORS echoes it WITHOUT `Access-Control-Allow-Credentials` (app.ts), so a
 *     page on it cannot read cookie-authenticated responses;
 *   • CSRF lets an unsafe request from it through only when it carries no
 *     Cookie header at all (middleware/csrf.ts);
 *   • `isTrustedBrowserOrigin` stays false, so the WS presenter cookie is
 *     refused — the shell authenticates with the `qesto.bearer.` subprotocol.
 * The shell itself sends `credentials: 'omit'` and a Bearer token
 * (src/api/client.ts). A Bearer token is never ambient, so there is nothing
 * for a forged request to ride on.
 *
 * Do NOT add this to NATIVE_SHELL_ORIGINS (which is cookie-trusted).
 */
export const BEARER_ONLY_SHELL_ORIGINS: readonly string[] = ['https://localhost']

/** Exact match (after URL normalisation) against BEARER_ONLY_SHELL_ORIGINS. */
export function isBearerOnlyShellOrigin(raw: string | null | undefined): boolean {
  const origin = normaliseOrigin(raw?.trim())
  return origin !== null && BEARER_ONLY_SHELL_ORIGINS.includes(origin)
}

/**
 * Same trust rule the CSRF middleware applies to credentialed browser requests:
 * the configured frontend origin, this API's own origin (Pages previews call
 * their co-located Functions), the native shell (NATIVE_SHELL_ORIGINS), or
 * loopback only when this API is itself local or in dev/staging. Used where CSRF middleware cannot run (WebSocket upgrade).
 * The Android shell origin (BEARER_ONLY_SHELL_ORIGINS, `https://localhost`) is
 * deliberately NOT trusted here: it presents via the bearer subprotocol.
 */
export function isTrustedBrowserOrigin(
  env: Pick<Env, 'PAGES_URL' | 'API_URL' | 'ENV'>,
  requestUrl: string,
  originHeader: string | null | undefined,
): boolean {
  if (isNativeShellOrigin(originHeader)) return true
  const candidate = normaliseOrigin(originHeader)
  if (!candidate) return false
  const expected = resolveExpectedOrigin(env, requestUrl)
  const selfOrigin = normaliseOrigin(requestUrl)
  if (candidate === expected || candidate === selfOrigin) return true
  const isLoopbackOrigin = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(candidate)
  const apiIsLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(selfOrigin ?? '')
  return isLoopbackOrigin && (env.ENV === 'dev' || env.ENV === 'staging' || apiIsLocal)
}
