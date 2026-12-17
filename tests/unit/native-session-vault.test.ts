/**
 * Requirement: ADR-0042 amendment "Persistent native auth (iOS)".
 *
 * The iOS shell mirrors the session JWT into the Keychain and rotates it on
 * launch. In a browser every vault call is a no-op: the web build keeps the
 * in-memory token + HttpOnly cookie model and never persists a token.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAuthToken, onAuthTokenChange, setAuthToken } from '../../src/api/client'
import {
  __setVaultStoreForTests,
  clearPersistedToken,
  installNativeSessionVault,
  loadPersistedToken,
  persistToken,
  restoreNativeSession,
  vaultEnabled,
  type VaultStore,
} from '../../src/lib/native-session-vault'

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  const store: VaultStore & { data: Map<string, string> } = {
    data,
    get: vi.fn(async (k: string) => data.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      data.set(k, v)
    }),
    remove: vi.fn(async (k: string) => {
      data.delete(k)
    }),
  }
  return store
}

const KEY = 'qesto_session_jwt'

function asPlatform(platform: 'ios' | 'android' | 'web') {
  if (platform === 'web') {
    delete window.Capacitor
    return
  }
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => platform }
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

beforeEach(() => {
  setAuthToken(null)
  __setVaultStoreForTests(null)
  localStorage.clear()
})

afterEach(() => {
  delete window.Capacitor
  vi.unstubAllGlobals()
  setAuthToken(null)
  __setVaultStoreForTests(null)
})

describe('api client token listeners', () => {
  it('notifies on change only, and stops after unsubscribe', () => {
    const seen: (string | null)[] = []
    const off = onAuthTokenChange((t) => seen.push(t))
    setAuthToken('a')
    setAuthToken('a')
    setAuthToken('b')
    setAuthToken(null)
    off()
    setAuthToken('c')
    expect(seen).toEqual(['a', 'b', null])
  })

  it('a throwing listener does not break setAuthToken', () => {
    const off = onAuthTokenChange(() => {
      throw new Error('boom')
    })
    expect(() => setAuthToken('x')).not.toThrow()
    expect(getAuthToken()).toBe('x')
    off()
  })
})

describe('native session vault — web and Android are no-ops', () => {
  for (const platform of ['web', 'android'] as const) {
    it(`never touches storage on ${platform}`, async () => {
      asPlatform(platform)
      const store = memoryStore({ [KEY]: 'stored' })
      __setVaultStoreForTests(store)
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)

      expect(vaultEnabled()).toBe(false)
      installNativeSessionVault()
      setAuthToken('t1')
      await persistToken('t2')
      await clearPersistedToken()
      expect(await loadPersistedToken()).toBeNull()
      await restoreNativeSession()

      expect(store.get).not.toHaveBeenCalled()
      expect(store.set).not.toHaveBeenCalled()
      expect(store.remove).not.toHaveBeenCalled()
      expect(fetchSpy).not.toHaveBeenCalled()
      // Nothing leaks into web storage either.
      expect(localStorage.length).toBe(0)
    })
  }
})

describe('native session vault — iOS', () => {
  beforeEach(() => asPlatform('ios'))

  it('mirrors token changes into the store, in order', async () => {
    const store = memoryStore()
    __setVaultStoreForTests(store)
    installNativeSessionVault()

    setAuthToken('login-token')
    setAuthToken('rotated-token')
    await persistToken('rotated-token') // drain the queue
    expect(store.data.get(KEY)).toBe('rotated-token')

    setAuthToken(null)
    await clearPersistedToken()
    expect(store.data.has(KEY)).toBe(false)
    expect(localStorage.length).toBe(0)
  })

  it('swallows store errors (falls back to an in-memory session)', async () => {
    __setVaultStoreForTests({
      get: async () => {
        throw new Error('keychain locked')
      },
      set: async () => {
        throw new Error('keychain locked')
      },
      remove: async () => {
        throw new Error('keychain locked')
      },
    })
    await expect(persistToken('x')).resolves.toBeUndefined()
    await expect(clearPersistedToken()).resolves.toBeUndefined()
    await expect(loadPersistedToken()).resolves.toBeNull()
  })

  it('restore: rotates the stored token and keeps the new one', async () => {
    const store = memoryStore({ [KEY]: 'stored' })
    __setVaultStoreForTests(store)
    const fetchSpy = vi.fn(async () => jsonResponse(200, { ok: true, data: { refreshed: true, token: 'fresh' } }))
    vi.stubGlobal('fetch', fetchSpy)

    await restoreNativeSession()
    await persistToken('fresh') // drain the queue

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toMatch(/\/api\/auth\/refresh$/)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer stored')
    expect(getAuthToken()).toBe('fresh')
    expect(store.data.get(KEY)).toBe('fresh')
  })

  it('restore: runs once per launch even if called twice (StrictMode)', async () => {
    __setVaultStoreForTests(memoryStore({ [KEY]: 'stored' }))
    const fetchSpy = vi.fn(async () => jsonResponse(200, { ok: true, data: { refreshed: true, token: 'fresh' } }))
    vi.stubGlobal('fetch', fetchSpy)

    await Promise.all([restoreNativeSession(), restoreNativeSession()])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(getAuthToken()).toBe('fresh')
  })

  it('restore: a 401 (revoked / expired / superseded) clears the stored token', async () => {
    const store = memoryStore({ [KEY]: 'stored' })
    __setVaultStoreForTests(store)
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(401, { ok: false, error: { code: 'unauthenticated', message: 'revoked' } })))

    await restoreNativeSession()
    expect(getAuthToken()).toBeNull()
    expect(store.data.has(KEY)).toBe(false)
  })

  it('restore: offline keeps the stored token so the user is not signed out', async () => {
    const store = memoryStore({ [KEY]: 'stored' })
    __setVaultStoreForTests(store)
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Load failed')
    }))

    await restoreNativeSession()
    expect(getAuthToken()).toBe('stored')
    expect(store.data.get(KEY)).toBe('stored')
  })

  it('restore: a success without a token clears the store (old one was revoked)', async () => {
    const store = memoryStore({ [KEY]: 'stored' })
    __setVaultStoreForTests(store)
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { ok: true, data: { refreshed: true } })))

    await restoreNativeSession()
    expect(getAuthToken()).toBeNull()
    expect(store.data.has(KEY)).toBe(false)
  })

  it('restore: a fresh install discards a Keychain token left by a previous install', async () => {
    let marker = false
    const store = {
      ...memoryStore({ [KEY]: 'from-previous-install' }),
      hasInstallMarker: async () => marker,
      setInstallMarker: async () => {
        marker = true
      },
    }
    __setVaultStoreForTests(store)
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    await restoreNativeSession()
    expect(store.data.has(KEY)).toBe(false)
    expect(marker).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(getAuthToken()).toBeNull()
  })

  it('restore: an existing install marker keeps the stored token', async () => {
    const store = {
      ...memoryStore({ [KEY]: 'stored' }),
      hasInstallMarker: async () => true,
      setInstallMarker: vi.fn(async () => {}),
    }
    __setVaultStoreForTests(store)
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { ok: true, data: { refreshed: true, token: 'fresh' } })))

    await restoreNativeSession()
    expect(getAuthToken()).toBe('fresh')
    expect(store.setInstallMarker).not.toHaveBeenCalled()
  })

  it('restore: nothing stored means no network call', async () => {
    __setVaultStoreForTests(memoryStore())
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    await restoreNativeSession()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(getAuthToken()).toBeNull()
  })
})
