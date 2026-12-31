// From apps/ios, point PRODUCTS at the simulator build's Products/Release-iphonesimulator directory.
// F="$PRODUCTS/XCFrameworkIntermediates" && T=$(mktemp -d)
// xcrun --sdk iphonesimulator swiftc -target arm64-apple-ios26.0-simulator -F "$F/ExpoModulesCore" -F "$F/ExpoModulesJSI" -F "$F/React-Core-prebuilt" -F "$F/ReactNativeDependencies" -F "$F/hermes-engine/Pre-built" -Xcc -fmodule-map-file="$PWD/ios/Pods/React-Core-prebuilt/Headers/module.modulemap" -framework ExpoModulesCore -Xlinker -rpath -Xlinker "$PRODUCTS/NytePreview.app/Frameworks" modules/nyte-native/ios/HostFileCache.swift test/host-file-cache.swift -o "$T/test"
// SIMCTL_CHILD_CFFIXED_USER_HOME="$T" xcrun simctl spawn "$SIMULATOR_ID" "$T/test"
import Foundation
import UIKit

@main
struct HostFileCacheTest {
  static func main() throws {
    let manager = FileManager.default
    let home = ProcessInfo.processInfo.environment["CFFIXED_USER_HOME"]!
    let folder = manager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("NyteAttachments", isDirectory: true)
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    precondition(folder.path.hasPrefix(home + "/") && HostFileCache.root.path.hasPrefix(home + "/"))
    try manager.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? manager.removeItem(at: folder) }

    let input = folder.appendingPathComponent("Photo.png")
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let size = CGSize(width: 124, height: 36)
    let bytes = UIGraphicsImageRenderer(size: size, format: format).pngData { renderer in
      renderer.fill(CGRect(origin: .zero, size: size))
    }
    try bytes.write(to: input)
    let name = "photo-1.png"
    let key = UUID().uuidString
    HostFileCache.rememberUpload(input, key: key, name: name, size: bytes.count)
    HostFileCache.rememberUpload(input, key: key, name: name, size: bytes.count)
    let saved = HostFileCache.kept(key: key, name: name)!
    defer { try? manager.removeItem(at: saved.deletingLastPathComponent()) }
    let sourceAttributes = try manager.attributesOfItem(atPath: input.path)
    let savedAttributes = try manager.attributesOfItem(atPath: saved.path)
    precondition(sourceAttributes[.systemFileNumber] as! UInt64 == savedAttributes[.systemFileNumber] as! UInt64)

    try verifyPreview(input, size: bytes.count + 1)
    try manager.removeItem(at: input)
    let cached = try Data(contentsOf: saved)
    precondition(cached == bytes)
    let image = try HostFileCache.image(saved, maxPixels: 1600)
    precondition(image["width"] as? Int == 124 && image["height"] as? Int == 36)

    let large = Data(repeating: 0, count: 3456 * 1024 + 1)
    try large.write(to: input)
    try verifyPreview(input, size: large.count)
    let foreign = UUID().uuidString
    HostFileCache.rememberUpload(saved, key: foreign, name: name, size: bytes.count)
    precondition(HostFileCache.kept(key: foreign, name: name) == nil)
  }

  private static func verifyPreview(_ input: URL, size: Int) throws {
    let key = UUID().uuidString
    let name = "photo-1.png"
    HostFileCache.rememberUpload(input, key: key, name: name, size: size)
    precondition(HostFileCache.kept(key: key, name: name) == nil)
    let preview = HostFileCache.kept(key: key, name: name + ".preview")!
    try FileManager.default.removeItem(at: preview.deletingLastPathComponent())
  }
}
