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
 * Same trust rule the CSRF middleware applies to credentialed browser requests:
 * the configured frontend origin, this API's own origin (Pages previews call
 * their co-located Functions), the native shell (NATIVE_SHELL_ORIGINS), or
 * loopback only when this API is itself local or in dev/staging. Used where CSRF middleware cannot run (WebSocket upgrade).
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
