import Foundation
import UniformTypeIdentifiers

/// Where the composer keeps its attachments until they are sent: one folder each under
/// Application Support, so a draft survives a relaunch and removing an attachment removes its
/// folder. nyte-quick-look's Files picker keeps its copies in the same place, and its
/// `removePickedFile` removes anything kept here.
enum AttachmentFolder {
  static let root = (FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    ?? FileManager.default.temporaryDirectory)
    .appendingPathComponent("NyteAttachments", isDirectory: true)

  /// Makes an empty folder for one attachment, left out of backups.
  static func make() throws -> URL {
    var folder = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? folder.setResourceValues(values)
    return folder
  }

  /// Copies `source` into a new folder as `name`.
  static func keep(_ source: URL, name: String, type: UTType?) throws -> ReceivedFile {
    let folder = try make()
    let file = folder.appendingPathComponent(safeName(name), isDirectory: false)

    do {
      try FileManager.default.copyItem(at: source, to: file)
    } catch {
      remove(folder)
      throw error
    }

    return ReceivedFile(file: file, type: type)
  }

  /// Moves `source`, such as a photo another module wrote to the caches, into a new folder as `name`.
  static func move(_ source: URL, name: String) throws -> ReceivedFile {
    let folder = try make()
    let file = folder.appendingPathComponent(safeName(name), isDirectory: false)

    do {
      try FileManager.default.moveItem(at: source, to: file)
    } catch {
      remove(folder)
      throw error
    }

    return ReceivedFile(file: file, type: nil)
  }

  /// Removes a folder `make` made, and nothing outside the root.
  static func remove(_ folder: URL) {
    guard contains(folder) else { return }
    try? FileManager.default.removeItem(at: folder)
  }

  static func contains(_ url: URL) -> Bool {
    url.standardizedFileURL.path.hasPrefix(root.standardizedFileURL.path + "/")
  }

  static func safeName(_ name: String) -> String {
    let safe = name.replacingOccurrences(of: "/", with: "-").trimmingCharacters(in: .whitespaces)

    return safe.isEmpty || safe == "." || safe == ".." ? "Attachment" : safe
  }
}
