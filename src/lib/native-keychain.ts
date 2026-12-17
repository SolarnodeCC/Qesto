/**
 * JS side of the in-repo `QestoKeychain` Capacitor plugin
 * (packages/capacitor-keychain, ADR-0042 amendment "Persistent native auth
 * (iOS)").
 *
 * The native side stores generic-password items with
 * `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` and no iCloud sync. That
 * policy is fixed in Swift and is not a parameter here, so no caller can
 * weaken it.
 *
 * There is deliberately no web implementation: outside the iOS shell every
 * call rejects with "not implemented". Only `src/lib/native-session-vault.ts`
 * may use this, and only behind `vaultEnabled()`, through a dynamic import, so
 * browsers never load it.
 */
import { registerPlugin } from '@capacitor/core'

export interface QestoKeychainPlugin {
  /** `value` is null when no item exists for `key`. */
  get(options: { key: string }): Promise<{ value: string | null }>
  /** Creates or overwrites the item. `value` must be non-empty. */
  set(options: { key: string; value: string }): Promise<void>
  /** Removing a missing item resolves. */
  remove(options: { key: string }): Promise<void>
}

export const QestoKeychain = registerPlugin<QestoKeychainPlugin>('QestoKeychain')
