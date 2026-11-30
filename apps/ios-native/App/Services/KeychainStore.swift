import Foundation
import NyteKit
import Security

struct SavedHostRegistry: Codable, Equatable, Sendable {
    var hosts: [HostConnection]
    var activeHostID: String?
}

enum KeychainStore {
    private static let service = "dev.nyte.ios.native"
    private static let registryAccount = "saved-host-registry"
    private static let legacyAccount = "saved-host"

    static func loadRegistry() -> SavedHostRegistry {
        if let data = readData(account: registryAccount),
           let decoded = try? JSONDecoder().decode(SavedHostRegistry.self, from: data) {
            return decoded
        }
        if let legacyData = readData(account: legacyAccount),
           let legacyHost = try? JSONDecoder().decode(HostConnection.self, from: legacyData) {
            return SavedHostRegistry(hosts: [legacyHost], activeHostID: legacyHost.id)
        }
        return SavedHostRegistry(hosts: [], activeHostID: nil)
    }

    static func saveRegistry(_ registry: SavedHostRegistry) throws {
        let data = try JSONEncoder().encode(registry)
        delete(account: registryAccount)
        let item: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: registryAccount,
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
        ]
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
        }
    }

    static func deleteAll() {
        delete(account: registryAccount)
        delete(account: legacyAccount)
    }

    private static func readData(account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data
        else {
            return nil
        }
        return data
    }

    private static func delete(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }
}
