import Foundation

/// Where the node keeps its identity: Application Support/Tailscale.
///
/// The keys there are this device's membership of the tailnet. They stay out of iCloud and Finder
/// backups, so a restore onto another phone can't carry the identity over, and iOS encrypts them
/// until the phone is first unlocked after a restart. Deleting the app deletes them.
enum TailnetStateDirectory {
  static func prepare() throws -> URL {
    let files = FileManager.default
    let support = try files.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
    )
    var directory = support.appendingPathComponent("Tailscale", isDirectory: true)

    try files.createDirectory(
      at: directory,
      withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
    )

    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try directory.setResourceValues(values)

    return directory
  }
}
