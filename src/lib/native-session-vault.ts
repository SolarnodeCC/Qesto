/**
 * Persistent native auth for the iOS Capacitor shell (ADR-0042, amendment
 * "Persistent native auth (iOS)").
 *
 * Why this exists: the shell runs at `capacitor://localhost` and calls
 * `https://qesto.cc`, so the `qesto_session` cookie is third-party and
 * WKWebView blocks it. Without this module the only credential is the
 * in-memory Bearer token in `src/api/client.ts`, and login is lost on every
 * app relaunch.
 *
 * What it does, on the iOS shell only:
 *  - mirrors every `setAuthToken()` change into the iOS Keychain
 *    (`whenUnlockedThisDeviceOnly`, never iCloud-synced, never in backups that
 *    restore to another device);
 *  - on launch, reads the stored token and rotates it through
 *    `POST /api/auth/refresh`, which revokes the old token and returns a fresh
 *    one only to the native-shell origin.
 *
 * In a browser every export is a no-op and the Keychain plugin is never
 * loaded: the web build keeps the in-memory token + HttpOnly cookie model.
 * Never put the token in localStorage/sessionStorage/@capacitor/preferences —
 * none of them is encrypted. (Preferences holds only the non-secret install
 * marker used to drop a Keychain token left over from a previous install.)
 */
import { api, getAuthToken, onAuthTokenChange, setAuthToken } from '../api/client'
import { isNativeShell, nativePlatform } from './native-shell'

const TOKEN_KEY = 'qesto_session_jwt'

/** Minimal storage contract; the Keychain adapter below implements it. */
export type VaultStore = {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
  /**
   * Install marker kept in app storage (UserDefaults), which iOS deletes on
   * uninstall, while Keychain items survive it. A missing marker means a fresh
   * install: any Keychain token left behind belongs to a previous install
   * (or a previous owner of the device) and is discarded.
   */
  hasInstallMarker?(): Promise<boolean>
  setInstallMarker?(): Promise<void>
}

const INSTALL_MARKER_KEY = 'qesto_vault_installed'

let storeOverride: VaultStore | null = null
let storePromise: Promise<VaultStore> | null = null

/** Test hook: replace the Keychain adapter. Pass null to restore the default. */
export function __setVaultStoreForTests(store: VaultStore | null): void {
  storeOverride = store
  storePromise = null
  installed = false
  unsubscribe?.()
  unsubscribe = null
  restorePromise = null
  writeQueue = Promise.resolve()
}

function keychainStore(): Promise<VaultStore> {
  storePromise ??= import('@aparajita/capacitor-secure-storage')
    .then(({ SecureStorage, KeychainAccess }) => ({
      async get(key: string) {
        const value = await SecureStorage.get(key, false, false)
        return typeof value === 'string' && value.length > 0 ? value : null
      },
      async set(key: string, value: string) {
        // sync=false: local keychain only. ThisDeviceOnly: not migrated to a
        // new device through backups.
        await SecureStorage.set(key, value, false, false, KeychainAccess.whenUnlockedThisDeviceOnly)
      },
      async remove(key: string) {
        await SecureStorage.remove(key, false)
      },
      // Not a secret, so plain (unencrypted) Preferences is the right place.
      async hasInstallMarker() {
        const { Preferences } = await import('@capacitor/preferences')
        return (await Preferences.get({ key: INSTALL_MARKER_KEY })).value === '1'
      },
      async setInstallMarker() {
        const { Preferences } = await import('@capacitor/preferences')
        await Preferences.set({ key: INSTALL_MARKER_KEY, value: '1' })
      },
    }))
    .catch((err) => {
      storePromise = null
      throw err
    })
  return storePromise
}

function store(): Promise<VaultStore> {
  return storeOverride ? Promise.resolve(storeOverride) : keychainStore()
}

/**
 * True only in Qesto's iOS shell. Android is excluded until the API accepts
 * its origin (ADR-0042 "Android gap").
 */
export function vaultEnabled(): boolean {
  return isNativeShell() && nativePlatform() === 'ios'
}

// Keychain writes are serialised so a set followed by a rotation (or a clear)
// can never land out of order.
let writeQueue: Promise<void> = Promise.resolve()

function enqueue(op: (s: VaultStore) => Promise<void>): Promise<void> {
  writeQueue = writeQueue.then(async () => {
    try {
      await op(await store())
    } catch {
      /* Keychain unavailable: fall back to an in-memory-only session */
    }
  })
  return writeQueue
}

export async function loadPersistedToken(): Promise<string | null> {
  if (!vaultEnabled()) return null
  await writeQueue
  try {
    return await (await store()).get(TOKEN_KEY)
  } catch {
    return null
  }
}

export function persistToken(token: string): Promise<void> {
  if (!vaultEnabled()) return Promise.resolve()
  return enqueue((s) => s.set(TOKEN_KEY, token))
}

export function clearPersistedToken(): Promise<void> {
  if (!vaultEnabled()) return Promise.resolve()
  return enqueue((s) => s.remove(TOKEN_KEY))
}

let installed = false
let unsubscribe: (() => void) | null = null

/**
 * Mirror every token change into the Keychain. Every existing
 * `setAuthToken()` call site (login, MFA, signup, password reset, step-up,
 * revoke-others, logout, the 401 handler) then keeps the vault in sync.
 */
export function installNativeSessionVault(): void {
  if (installed || !vaultEnabled()) return
  installed = true
  unsubscribe = onAuthTokenChange((token) => {
    void (token ? persistToken(token) : clearPersistedToken())
  })
}

let restorePromise: Promise<void> | null = null

/**
 * Restore the session from the Keychain on app launch, rotating the stored
 * token. Idempotent per launch (React StrictMode mounts effects twice; a second
 * concurrent rotation would present the already-revoked token and sign the
 * user out).
 */
export function restoreNativeSession(): Promise<void> {
  if (!vaultEnabled()) return Promise.resolve()
  installNativeSessionVault()
  restorePromise ??= doRestore()
  return restorePromise
}

async function discardTokenFromPreviousInstall(): Promise<void> {
  await enqueue(async (s) => {
    if (!s.hasInstallMarker || !s.setInstallMarker) return
    if (await s.hasInstallMarker()) return
    await s.remove(TOKEN_KEY)
    await s.setInstallMarker()
  })
}

async function doRestore(): Promise<void> {
  await discardTokenFromPreviousInstall()
  if (getAuthToken()) return
  const stored = await loadPersistedToken()
  if (!stored) return

  const res = await api<{ refreshed: boolean; token?: string }>('/api/auth/refresh', {
    method: 'POST',
    authToken: stored,
  })
  if (res.ok) {
    if (res.data.token) {
      setAuthToken(res.data.token)
    } else {
      // The server rotated (and revoked) the stored token but did not hand the
      // new one to this origin: nothing valid is left to keep.
      await clearPersistedToken()
    }
    return
  }
  if (res.status === 401) {
    // Expired, revoked (logout elsewhere), or superseded (password reset /
    // "sign out other devices").
    await clearPersistedToken()
    return
  }
  // Offline or a server error: keep using the stored token so a launch without
  // network does not sign the user out. /api/auth/me decides what happens next.
  setAuthToken(stored)
}
