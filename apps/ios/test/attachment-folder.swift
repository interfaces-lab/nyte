// From apps/ios, build with swiftc modules/nyte-attach/ios/{AttachmentFolder,ReceivedFile}.swift test/attachment-folder.swift -o /tmp/nyte-photo-test
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

@main
struct AttachmentFolderTest {
  static func main() throws {
    let home = "/tmp/nyte-photo-test-\(UUID().uuidString)"
    setenv("CFFIXED_USER_HOME", home, 1)
    precondition(AttachmentFolder.root.path.hasPrefix(home + "/"))
    let manager = FileManager.default
    try manager.createDirectory(atPath: home, withIntermediateDirectories: false)
    defer { try? manager.removeItem(atPath: home) }

    let input = URL(fileURLWithPath: home).appendingPathComponent("photo")
    try writeImage(input, width: 3200, height: 1600, orientation: 6, opacity: 1)
    try verify(input, width: 784, height: 1568, type: .jpeg)
    try writeImage(input, width: 96, height: 64, orientation: 1, opacity: 1)
    try verify(input, width: 96, height: 64, type: .jpeg)
    try writeImage(input, width: 2000, height: 1000, orientation: 1, opacity: 0.5)
    try verify(input, width: 1568, height: 784, type: .png)

    let remaining = try manager.contentsOfDirectory(atPath: AttachmentFolder.root.path)
    precondition(remaining.isEmpty)
    try manager.removeItem(at: AttachmentFolder.root)
    try Data().write(to: AttachmentFolder.root)
    do {
      _ = try AttachmentFolder.prepareImage(input, maxPixels: 1568, quality: 0.8)
      preconditionFailure("A blocked destination must report a write failure.")
    } catch is CocoaError {}

    try Data([1, 2, 3]).write(to: input)
    let unsupported = try AttachmentFolder.prepareImage(input, maxPixels: 1568, quality: 0.8)
    precondition(unsupported == nil, "Unsupported images must fall back to Expo.")
  }

  private static func writeImage(
    _ file: URL, width: Int, height: Int, orientation: Int, opacity: CGFloat
  ) throws {
    let alpha: CGImageAlphaInfo = opacity < 1 ? .premultipliedLast : .noneSkipLast
    let type: UTType = opacity < 1 ? .png : .jpeg
    let context = CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: alpha.rawValue)!
    context.setFillColor(red: 1, green: 0, blue: 0, alpha: opacity)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    let destination = CGImageDestinationCreateWithURL(file as CFURL, type.identifier as CFString, 1, nil)!
    let properties: [CFString: Any] = [kCGImagePropertyOrientation: orientation]
    CGImageDestinationAddImage(destination, context.makeImage()!, properties as CFDictionary)
    precondition(CGImageDestinationFinalize(destination))
  }

  private static func verify(_ input: URL, width: Int, height: Int, type: UTType) throws {
    let result = try AttachmentFolder.prepareImage(input, maxPixels: 1568, quality: 0.8)!
    let output = CGImageSourceCreateWithURL(result as CFURL, nil)!
    let image = CGImageSourceCreateImageAtIndex(output, 0, nil)!
    precondition(image.width == width && image.height == height)
    precondition(result.pathExtension == (type == .png ? "png" : "jpg"))
    precondition(CGImageSourceGetType(output) == type.identifier as CFString)
    if type == .png {
      let context = CGContext(
        data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      context.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))
      let alpha = context.data!.load(fromByteOffset: 3, as: UInt8.self)
      precondition((126...129).contains(alpha))
    }
    AttachmentFolder.remove(result.deletingLastPathComponent())
    precondition(!FileManager.default.fileExists(atPath: result.path))
    precondition(FileManager.default.fileExists(atPath: input.path))
  }
}
