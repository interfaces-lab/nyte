import ExpoModulesCore
import ImageIO
import UIKit
import UniformTypeIdentifiers

enum HostFileCache {
  static let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("NyteHostFiles", isDirectory: true)

  static func kept(key: String, name: String) -> URL? {
    guard let file = try? entry(key: key, name: name) else { return nil }

    return FileManager.default.fileExists(atPath: file.path) ? file : nil
  }

  /// Keep the outbox image after its source folder is removed, without copying its bytes.
  static func rememberUpload(_ source: URL, key: String, name: String, size: Int) {
    let manager = FileManager.default
    let folder = manager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("NyteAttachments", isDirectory: true)
    guard source.isFileURL,
      source.standardizedFileURL.path.hasPrefix(folder.standardizedFileURL.path + "/"),
      let bytes = try? source.resourceValues(forKeys: [.fileSizeKey]).fileSize
    else { return }

    // Only our 1568px preparations under the server's FitImage limit can bypass a download.
    let prepared = source.lastPathComponent == "Photo.jpg" || source.lastPathComponent == "Photo.png"
    let unchanged = prepared && bytes == size && bytes <= 3456 * 1024
    guard let destination = try? entry(key: key, name: unchanged ? name : name + ".preview") else { return }
    try? manager.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? manager.linkItem(at: source, to: destination)
  }

  static func start(key: String, name: String) throws -> URL {
    let folder = try entry(key: key, name: name).deletingLastPathComponent()
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let partial = folder.appendingPathComponent(".partial-\(UUID().uuidString)", isDirectory: false)

    guard FileManager.default.createFile(atPath: partial.path, contents: nil) else {
      throw Exception(name: "ERR_HOST_FILE_CACHE", description: "Couldn't start a cached file.")
    }

    return partial
  }

  static func append(_ partial: URL, _ bytes: Data) throws {
    let handle = try FileHandle(forWritingTo: try inside(partial))
    defer { try? handle.close() }
    try handle.seekToEnd()
    try handle.write(contentsOf: bytes)
  }

  static func commit(_ partial: URL, name: String) throws -> URL {
    let partial = try inside(partial)
    let file = partial.deletingLastPathComponent().appendingPathComponent(safeName(name))
    try? FileManager.default.removeItem(at: file)
    try FileManager.default.moveItem(at: partial, to: file)

    return file
  }

  static func discard(_ partial: URL) {
    guard let partial = try? inside(partial) else { return }
    try? FileManager.default.removeItem(at: partial)
  }

  static func image(_ file: URL, maxPixels: Int) throws -> [String: Any] {
    let file = try inside(file)

    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
      CGImageSourceGetCount(source) > 0,
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? Int,
      let height = properties[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0
    else {
      throw Exception(name: "ERR_NOT_AN_IMAGE", description: "The file isn't an image.")
    }

    let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
    let turned = (5...8).contains(orientation)
    let size = turned ? (width: height, height: width) : (width: width, height: height)
    var display = file

    if max(width, height) > maxPixels {
      display = file.deletingLastPathComponent()
        .appendingPathComponent("display-\(maxPixels).png", isDirectory: false)

      if !FileManager.default.fileExists(atPath: display.path) {
        try writeThumbnail(source, maxPixels: maxPixels, to: display)
      }
    }

    return ["width": size.width, "height": size.height, "display": display.absoluteString]
  }

  private static func writeThumbnail(_ source: CGImageSource, maxPixels: Int, to file: URL) throws {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixels,
    ]

    guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
      let destination = CGImageDestinationCreateWithURL(
        file as CFURL, UTType.png.identifier as CFString, 1, nil)
    else {
      throw Exception(name: "ERR_NOT_AN_IMAGE", description: "The image couldn't be drawn.")
    }

    CGImageDestinationAddImage(destination, thumbnail, nil)

    guard CGImageDestinationFinalize(destination) else {
      throw Exception(name: "ERR_HOST_FILE_CACHE", description: "Couldn't keep the image.")
    }
  }

  private static func entry(key: String, name: String) throws -> URL {
    guard !key.isEmpty, key.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }) else {
      throw Exception(name: "ERR_HOST_FILE_CACHE", description: "A cache key is letters, digits and dashes.")
    }

    return root.appendingPathComponent(key, isDirectory: true)
      .appendingPathComponent(safeName(name), isDirectory: false)
  }

  private static func inside(_ file: URL) throws -> URL {
    let file = file.standardizedFileURL

    guard file.isFileURL, file.path.hasPrefix(root.standardizedFileURL.path + "/") else {
      throw Exception(name: "ERR_HOST_FILE_CACHE", description: "Only a cached file can be used here.")
    }

    return file
  }

  private static func safeName(_ name: String) -> String {
    let safe = name.replacingOccurrences(of: "/", with: "-").trimmingCharacters(in: .whitespaces)

    return safe.isEmpty || safe.hasPrefix(".") ? "file" : safe
  }
}
