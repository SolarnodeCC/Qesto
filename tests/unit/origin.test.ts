/**
 * Requirement: ADR-0050 §Origin validation — local-dev host detection and expected origin resolution for CSRF.
 */
import { describe, expect, it } from 'vitest'
import {
  isBearerOnlyShellOrigin,
  isLocalDevHost,
  isNativeShellOrigin,
  isTrustedBrowserOrigin,
  resolveExpectedOrigin,
} from '../../functions/api/lib/origin'

describe('isLocalDevHost', () => {
  it('treats wrangler --local and Playwright origins as local', () => {
    expect(isLocalDevHost('http://localhost:8788/api/auth/password/signup')).toBe(true)
    expect(isLocalDevHost('http://127.0.0.1:8788/api/auth/password/signup')).toBe(true)
  })

  it('does not treat production or synthetic integration hosts as local', () => {
    expect(isLocalDevHost('https://qesto.cc/api/auth/password/signup')).toBe(false)
    expect(isLocalDevHost('http://local/api/auth/password/signup')).toBe(false)
    expect(isLocalDevHost('not a url')).toBe(false)
  })
})

describe('resolveExpectedOrigin', () => {
  it('prefers PAGES_URL, then API_URL, then the request URL', () => {
    expect(resolveExpectedOrigin({ PAGES_URL: 'https://qesto.cc', API_URL: 'https://api.qesto.cc' }, 'http://localhost:8788/x')).toBe(
      'https://qesto.cc',
    )
    expect(resolveExpectedOrigin({ PAGES_URL: '', API_URL: 'https://api.qesto.cc' }, 'http://localhost:8788/x')).toBe(
      'https://api.qesto.cc',
    )
    expect(resolveExpectedOrigin({ PAGES_URL: '', API_URL: '' }, 'http://localhost:8788/x')).toBe('http://localhost:8788')
  })
})

// ADR-0042 amendment 2026-12-17: the Capacitor iOS shell origin.
describe('isNativeShellOrigin', () => {
  it('accepts the Capacitor iOS shell origin exactly (case-insensitive)', () => {
    expect(isNativeShellOrigin('capacitor://localhost')).toBe(true)
    expect(isNativeShellOrigin('Capacitor://LocalHost')).toBe(true)
  })

  it('rejects look-alikes, the Android https://localhost origin and empty values', () => {
    expect(isNativeShellOrigin('capacitor://evil')).toBe(false)
    expect(isNativeShellOrigin('capacitor://localhost.evil.com')).toBe(false)
    expect(isNativeShellOrigin('capacitor://localhost:8080')).toBe(false)
    expect(isNativeShellOrigin('https://localhost')).toBe(false)
    expect(isNativeShellOrigin('null')).toBe(false)
    expect(isNativeShellOrigin('')).toBe(false)
    expect(isNativeShellOrigin(null)).toBe(false)
    expect(isNativeShellOrigin(undefined)).toBe(false)
  })

  it('needs a raw-string check: WHATWG URL gives capacitor:// an opaque origin', () => {
    expect(new URL('capacitor://localhost').origin).toBe('null')
  })

  it('is trusted by isTrustedBrowserOrigin against a production API', () => {
    const prod = { PAGES_URL: 'https://qesto.cc', API_URL: 'https://qesto.cc', ENV: 'production' as const }
    expect(isTrustedBrowserOrigin(prod, 'https://qesto.cc/api/sessions/s1/ws', 'capacitor://localhost')).toBe(true)
  })
})

// ADR-0042 amendment 2026-12-17 ("Android shell origin: Bearer-only").
describe('isBearerOnlyShellOrigin', () => {
  it('matches the Capacitor Android shell origin exactly', () => {
    expect(isBearerOnlyShellOrigin('https://localhost')).toBe(true)
    expect(isBearerOnlyShellOrigin('https://localhost:443')).toBe(true)
    expect(isBearerOnlyShellOrigin('HTTPS://LOCALHOST')).toBe(true)
  })

  it('rejects other ports, schemes and look-alikes', () => {
    expect(isBearerOnlyShellOrigin('https://localhost:8443')).toBe(false)
    expect(isBearerOnlyShellOrigin('http://localhost')).toBe(false)
    expect(isBearerOnlyShellOrigin('https://localhost.evil.com')).toBe(false)
    expect(isBearerOnlyShellOrigin('https://127.0.0.1')).toBe(false)
    expect(isBearerOnlyShellOrigin('capacitor://localhost')).toBe(false)
    expect(isBearerOnlyShellOrigin('null')).toBe(false)
    expect(isBearerOnlyShellOrigin('')).toBe(false)
    expect(isBearerOnlyShellOrigin(null)).toBe(false)
    expect(isBearerOnlyShellOrigin(undefined)).toBe(false)
  })

  it('is NOT cookie-trusted: not a native-shell origin, not trusted for the WS cookie', () => {
    const prod = { PAGES_URL: 'https://qesto.cc', API_URL: 'https://qesto.cc', ENV: 'production' as const }
    expect(isNativeShellOrigin('https://localhost')).toBe(false)
    expect(isTrustedBrowserOrigin(prod, 'https://qesto.cc/api/sessions/s1/ws', 'https://localhost')).toBe(false)
  })
})
