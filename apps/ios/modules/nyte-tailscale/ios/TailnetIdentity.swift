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
    var found: CFTypeRef?
    let status = SecItemCopyMatching(item.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found)

    if let data = found as? Data {
      return String(decoding: data, as: UTF8.self)
    }
    // WARNING: a locked Keychain isn't an empty one. Starting without the keys would make this another device.
    guard status == errSecItemNotFound else {
      throw failure(status)
    }

    // The file that held the keys before the Keychain did.
    let file = directory.appendingPathComponent("tailscaled.state")
    guard FileManager.default.fileExists(atPath: file.path) else {
      return nil
    }
    let state = try String(contentsOf: file, encoding: .utf8)
    try save(state)
    try? FileManager.default.removeItem(at: file)

    return state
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

  private static func failure(_ status: OSStatus) -> TailnetError {
    TailnetError("The Keychain didn\u{2019}t answer (\(status)). Unlock this device and try again.")
  }
}
