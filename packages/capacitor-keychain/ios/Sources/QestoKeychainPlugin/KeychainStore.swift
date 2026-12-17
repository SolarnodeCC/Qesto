import Foundation
import Security

/// Generic-password Keychain items for the Qesto shell (ADR-0042, amendment
/// "Persistent native auth (iOS)").
///
/// Every item is written with `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`
/// and `kSecAttrSynchronizable = false`: readable only while the device is
/// unlocked, never synced to iCloud Keychain, and never restored onto another
/// device from a backup. There are no options to weaken this.
public final class KeychainStore {
    public enum Failure: Error {
        case status(OSStatus)
        case invalidData
    }

    private let service: String

    public init(service: String) {
        self.service = service
    }

    /// Identifies one item. Also the search query: `kSecAttrSynchronizable =
    /// false` restricts matches to local (non-iCloud) items.
    private func itemQuery(_ key: String) -> [String: Any] {
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecAttrSynchronizable as String: false
        ]
    }

    public func get(_ key: String) throws -> String? {
        var query = itemQuery(key)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else {
            throw Failure.status(status)
        }
        guard let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
            throw Failure.invalidData
        }
        return value
    }

    public func set(_ key: String, _ value: String) throws {
        let data = Data(value.utf8)

        var item = itemQuery(key)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        var status = SecItemAdd(item as CFDictionary, nil)

        if status == errSecDuplicateItem {
            // Overwrite in place, re-asserting the accessibility class so an
            // existing item can never keep a weaker one.
            let changes: [String: Any] = [
                kSecValueData as String: data,
                kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            ]
            status = SecItemUpdate(itemQuery(key) as CFDictionary, changes as CFDictionary)
        }
        guard status == errSecSuccess else {
            throw Failure.status(status)
        }
    }

    /// Removing an item that does not exist is not an error.
    public func remove(_ key: String) throws {
        let status = SecItemDelete(itemQuery(key) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw Failure.status(status)
        }
    }
}
