/**
 * Requirement: ADR-0001 (DO per session) + CSRF origin model (middleware/csrf.ts DD-24/25) — presenter role via cookie only from a trusted Origin.
 */
import { describe, expect, it } from 'vitest'
import { isTrustedBrowserOrigin } from '../../functions/api/lib/origin'

const PROD = { PAGES_URL: 'https://qesto.cc', API_URL: 'https://qesto.cc', ENV: 'production' as const }
const URL_PROD = 'https://qesto.cc/api/sessions/s1/ws'

describe('isTrustedBrowserOrigin', () => {
  it('trusts the configured frontend origin', () => {
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'https://qesto.cc')).toBe(true)
  })

  it('rejects a foreign site (cross-site WebSocket hijack)', () => {
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'https://evil.example')).toBe(false)
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, null)).toBe(false)
  })

  it('rejects loopback against a deployed API, allows it for a local API', () => {
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'http://localhost:5173')).toBe(false)
    expect(isTrustedBrowserOrigin(PROD, 'http://localhost:8787/api/sessions/s1/ws', 'http://localhost:5173')).toBe(true)
  })

  it('trusts a Pages preview calling its own co-located Functions only', () => {
    const preview = 'https://abc123.qesto.pages.dev/api/sessions/s1/ws'
    expect(isTrustedBrowserOrigin(PROD, preview, 'https://abc123.qesto.pages.dev')).toBe(true)
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'https://abc123.qesto.pages.dev')).toBe(false)
  })

  it('trusts the Capacitor iOS shell, not other capacitor:// hosts or Android https://localhost', () => {
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'capacitor://localhost')).toBe(true)
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'capacitor://evil')).toBe(false)
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'https://localhost')).toBe(false)
  })

  it('trusts the Capacitor Android shell host, never the default https://localhost', () => {
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'https://android-shell.qesto.cc')).toBe(true)
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'https://evil.android-shell.qesto.cc')).toBe(false)
    expect(isTrustedBrowserOrigin(PROD, URL_PROD, 'http://android-shell.qesto.cc')).toBe(false)
    // Default Capacitor Android origin stays untrusted even where loopback is allowed (https, no port).
    const STAGING = { ...PROD, ENV: 'staging' as const }
    expect(isTrustedBrowserOrigin(STAGING, URL_PROD, 'https://localhost')).toBe(false)
  })
})
