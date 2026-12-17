# @qesto/capacitor-keychain

An in-repo Capacitor 9 plugin for the Qesto iOS shell. It stores the session JWT in the iOS Keychain so sign-in survives an app relaunch. The design is in [ADR-0042](../../knowledge-base/adr/ADR-0042-capacitor-native-shell.md), amendment "Persistent native auth (iOS)".

- **JS name:** `QestoKeychain`. The TypeScript wrapper is [`src/lib/native-keychain.ts`](../../src/lib/native-keychain.ts). Only `src/lib/native-session-vault.ts` uses it, behind `vaultEnabled()`.
- **Methods:** `get({ key }) → { value: string | null }`, `set({ key, value })`, `remove({ key })`.
- **Policy, fixed in Swift:** generic-password items with `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` and `kSecAttrSynchronizable = false`, under the service `<bundle id>.session-vault`. No options weaken it.
- **Platforms:** iOS only, through Swift Package Manager (`Package.swift`, the Capacitor 9 default) or CocoaPods (`QestoCapacitorKeychain.podspec`). There is no Android or web implementation.
- **Install:** the root `package.json` lists it as `"@qesto/capacitor-keychain": "file:packages/capacitor-keychain"`, and `npx cap sync ios` wires it into the Xcode project.

When you bump Capacitor's major version, also bump `from:` in `Package.swift` and the `@capacitor/core` peer floor. `tests/unit/capacitor-keychain-plugin.test.ts` fails until you do.
