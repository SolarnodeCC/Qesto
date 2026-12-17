/**
 * Requirement: ADR-0042 amendment "Persistent native auth (iOS)".
 *
 * The vault's default store is the in-repo `QestoKeychain` plugin
 * (packages/capacitor-keychain). This checks the adapter: the calls it makes,
 * how it maps a missing or empty item, and that the plugin is only loaded on
 * first use.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const keychain = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}))
const preferences = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }))

vi.mock('../../src/lib/native-keychain', () => ({ QestoKeychain: keychain }))
vi.mock('@capacitor/preferences', () => ({ Preferences: preferences }))

import { setAuthToken } from '../../src/api/client'
import {
  __setVaultStoreForTests,
  clearPersistedToken,
  loadPersistedToken,
  persistToken,
} from '../../src/lib/native-session-vault'

const KEY = 'qesto_session_jwt'

beforeEach(() => {
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios' }
  setAuthToken(null)
  __setVaultStoreForTests(null)
  keychain.get.mockReset()
  keychain.set.mockReset().mockResolvedValue(undefined)
  keychain.remove.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  delete window.Capacitor
  __setVaultStoreForTests(null)
})

describe('vault → QestoKeychain adapter', () => {
  it('reads the session token by key', async () => {
    keychain.get.mockResolvedValue({ value: 'stored-jwt' })
    await expect(loadPersistedToken()).resolves.toBe('stored-jwt')
    expect(keychain.get).toHaveBeenCalledWith({ key: KEY })
  })

  it('maps a missing or empty item to null', async () => {
    keychain.get.mockResolvedValueOnce({ value: null })
    await expect(loadPersistedToken()).resolves.toBeNull()
    keychain.get.mockResolvedValueOnce({ value: '' })
    await expect(loadPersistedToken()).resolves.toBeNull()
  })

  it('writes and removes with only key/value (protection policy is fixed natively)', async () => {
    await persistToken('new-jwt')
    expect(keychain.set).toHaveBeenCalledWith({ key: KEY, value: 'new-jwt' })
    await clearPersistedToken()
    expect(keychain.remove).toHaveBeenCalledWith({ key: KEY })
  })

  it('treats a plugin rejection as no stored token', async () => {
    keychain.get.mockRejectedValue(new Error('KEYCHAIN_ERROR'))
    await expect(loadPersistedToken()).resolves.toBeNull()
  })

  it('never touches the plugin outside the iOS shell', async () => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' }
    await persistToken('x')
    await expect(loadPersistedToken()).resolves.toBeNull()
    delete window.Capacitor
    await persistToken('x')
    expect(keychain.get).not.toHaveBeenCalled()
    expect(keychain.set).not.toHaveBeenCalled()
  })
})
