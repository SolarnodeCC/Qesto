import Foundation
import Capacitor

/// JS name `QestoKeychain`; the TypeScript side is `src/lib/native-keychain.ts`.
/// Methods: get({ key }) → { value: string | null }, set({ key, value }),
/// remove({ key }). Errors reject with code `KEYCHAIN_ERROR` (OSStatus in the
/// message) or `INVALID_ARGUMENT`.
@objc(QestoKeychainPlugin)
public class QestoKeychainPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "QestoKeychainPlugin"
    public let jsName = "QestoKeychain"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]

    private static let maxKeyLength = 128

    // Scoped to this app's bundle: one service per app, items keyed by `key`.
    private let store = KeychainStore(service: (Bundle.main.bundleIdentifier ?? "cc.qesto.app") + ".session-vault")

    @objc func get(_ call: CAPPluginCall) {
        guard let key = validKey(call) else { return }
        do {
            let value = try store.get(key)
            call.resolve(["value": value as Any])
        } catch {
            reject(call, error)
        }
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let key = validKey(call) else { return }
        guard let value = call.getString("value"), !value.isEmpty else {
            call.reject("value must be a non-empty string", "INVALID_ARGUMENT")
            return
        }
        do {
            try store.set(key, value)
            call.resolve()
        } catch {
            reject(call, error)
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let key = validKey(call) else { return }
        do {
            try store.remove(key)
            call.resolve()
        } catch {
            reject(call, error)
        }
    }

    private func validKey(_ call: CAPPluginCall) -> String? {
        guard let key = call.getString("key"), !key.isEmpty, key.count <= Self.maxKeyLength else {
            call.reject("key must be a non-empty string of at most \(Self.maxKeyLength) characters", "INVALID_ARGUMENT")
            return nil
        }
        return key
    }

    // Never include the stored value in an error.
    private func reject(_ call: CAPPluginCall, _ error: Error) {
        guard let failure = error as? KeychainStore.Failure else {
            call.reject("Keychain operation failed", "KEYCHAIN_ERROR")
            return
        }
        switch failure {
        case .status(let status):
            call.reject("Keychain operation failed (OSStatus \(status))", "KEYCHAIN_ERROR")
        case .invalidData:
            call.reject("Keychain item is not valid UTF-8", "KEYCHAIN_ERROR")
        }
    }
}
