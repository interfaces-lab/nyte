import Foundation
import Security

/// The node's keys, which are what a paired Mac knows this device by.
///
/// They are in the Keychain because iOS deletes the app's files with the app: an install after that
/// would join the tailnet as another device, and only someone at the Mac can pair it. The item never
/// leaves this device, in a backup or otherwise, so no other device can join as this one.
enum TailnetIdentity {
  private static let item: [CFString: Any] = [
    kSecClass: kSecClassGenericPassword,
    kSecAttrService: "nyte.tailscale",
    kSecAttrAccount: "node",
  ]

  static func load(from directory: URL) throws -> String? {
    if let state = try read() {
      return state
    }

    return try adopt(directory.appendingPathComponent("tailscaled.state"))
  }

  static func save(_ state: String) throws {
    let kept: [CFString: Any] = [
      kSecValueData: Data(state.utf8),
      kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    var status = SecItemUpdate(item as CFDictionary, kept as CFDictionary)

    if status == errSecItemNotFound {
      status = SecItemAdd(item.merging(kept) { $1 } as CFDictionary, nil)
    }
    guard status == errSecSuccess else {
      throw failure(status)
    }
  }

  private static func read() throws -> String? {
    var found: CFTypeRef?
    let query = item.merging([kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]) { $1 }
    let status = SecItemCopyMatching(query as CFDictionary, &found)

    if status == errSecItemNotFound {
      return nil
    }
    // WARNING: a locked Keychain isn't an empty one. Starting without the keys would make this another device.
    guard status == errSecSuccess, let data = found as? Data else {
      throw failure(status)
    }

    return String(decoding: data, as: UTF8.self)
  }

  /// Takes over the file that held the keys before the Keychain did.
  private static func adopt(_ file: URL) throws -> String? {
    guard FileManager.default.fileExists(atPath: file.path) else {
      return nil
    }
    let state = try String(contentsOf: file, encoding: .utf8)
    try save(state)
    try? FileManager.default.removeItem(at: file)

    return state
  }

  private static func failure(_ status: OSStatus) -> TailnetError {
    TailnetError("The Keychain didn\u{2019}t answer (\(status)). Unlock this device and try again.")
  }
}
