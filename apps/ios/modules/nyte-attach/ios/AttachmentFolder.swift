import Foundation
import ImageIO
import UniformTypeIdentifiers

enum AttachmentFolder {
  static let root = (FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    ?? FileManager.default.temporaryDirectory)
    .appendingPathComponent("NyteAttachments", isDirectory: true)

  static func make() throws -> URL {
    var folder = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? folder.setResourceValues(values)
    return folder
  }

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

  /// Write the oriented upload directly into its draft folder, or defer unsupported input to Expo.
  static func prepareImage(_ file: URL, maxPixels: Int, quality: Double) throws -> URL? {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixels,
    ]
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
      CGImageSourceGetCount(source) > 0,
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { return nil }

    let alpha = ![CGImageAlphaInfo.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
    let type = alpha ? UTType.png : .jpeg
    let folder = try make()
    let output = folder.appendingPathComponent(alpha ? "Photo.png" : "Photo.jpg")
    guard let destination = CGImageDestinationCreateWithURL(
      output as CFURL, type.identifier as CFString, 1, nil)
    else {
      remove(folder)
      throw CocoaError(.fileWriteUnknown)
    }
    let properties: [CFString: Any] = alpha ? [:] : [kCGImageDestinationLossyCompressionQuality: quality]
    CGImageDestinationAddImage(destination, image, properties as CFDictionary)
    guard CGImageDestinationFinalize(destination) else {
      remove(folder)
      throw CocoaError(.fileWriteUnknown)
    }
    return output
  }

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
