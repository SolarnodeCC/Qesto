/**
 * Requirement: ADR-0042 amendment 2026-12-17 ("Android shell origin: Bearer-only") —
 * the Android Capacitor shell (origin https://localhost) sends no cookies and
 * authenticates with the Bearer token; iOS and the web keep credentials: 'include'.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, requestCredentials, setAuthToken } from '../../src/api/client'

function ok() {
  return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200, headers: { 'content-type': 'application/json' } })
}

function setPlatform(platform: 'android' | 'ios' | null) {
  if (platform === null) {
    delete window.Capacitor
    return
  }
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => platform }
}

afterEach(() => {
  delete window.Capacitor
  setAuthToken(null)
  vi.unstubAllGlobals()
})

describe('api() credentials mode per shell', () => {
  it('Android shell: omits cookies and sends the Bearer token', async () => {
    setPlatform('android')
    setAuthToken('tok-123')
    const fetchMock = vi.fn().mockResolvedValue(ok())
    vi.stubGlobal('fetch', fetchMock)
    await api('/api/sessions', { method: 'POST', body: { title: 't' } })
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(init.credentials).toBe('omit')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok-123')
    expect(requestCredentials()).toBe('omit')
  })

  it('iOS shell and the web keep credentials: include', async () => {
    for (const platform of ['ios', null] as const) {
      setPlatform(platform)
      const fetchMock = vi.fn().mockResolvedValue(ok())
      vi.stubGlobal('fetch', fetchMock)
      await api('/api/auth/me')
      expect((fetchMock.mock.calls[0]?.[1] as RequestInit).credentials).toBe('include')
      expect(requestCredentials()).toBe('include')
    }
  })
})
