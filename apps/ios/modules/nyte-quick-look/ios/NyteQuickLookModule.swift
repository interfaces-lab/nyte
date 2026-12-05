import ExpoModulesCore
import QuickLook
import UIKit
import UniformTypeIdentifiers

public final class NyteQuickLookModule: Module {
  private var preview: PreviewSession?
  private var picker: PickerSession?

  public func definition() -> ModuleDefinition {
    Name("NyteQuickLook")

    Function("createFile") { (name: String) throws -> String in
      let manager = FileManager.default
      try? manager.removeItem(at: previewRoot)
      let folder = previewRoot.appendingPathComponent(UUID().uuidString, isDirectory: true)
      try manager.createDirectory(at: folder, withIntermediateDirectories: true)
      let file = folder.appendingPathComponent(fileName(name), isDirectory: false)

      guard manager.createFile(atPath: file.path, contents: nil) else {
        throw Exception(name: "ERR_QUICK_LOOK_FILE", description: "Couldn't create a file to preview.")
      }

      return file.path
    }

    AsyncFunction("appendFile") { (path: String, bytes: Data) throws in
      let handle = try FileHandle(forWritingTo: try previewFile(path))
      defer { try? handle.close() }
      try handle.seekToEnd()
      try handle.write(contentsOf: bytes)
    }

    AsyncFunction("preview") { (path: String, promise: Promise) in
      guard let file = try? previewFile(path) else {
        promise.reject("ERR_QUICK_LOOK_FILE", "Only a file made with createFile can be previewed.")
        return
      }
      guard let presenter = appContext?.utilities?.currentViewController() else {
        promise.reject("ERR_QUICK_LOOK_PRESENTER", "Quick Look has no presenting view controller.")
        return
      }
      let session = PreviewSession(file: file) { [weak self] in
        self?.preview = nil
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        promise.resolve()
      }
      preview = session
      let controller = QLPreviewController()
      controller.dataSource = session
      controller.delegate = session
      presenter.present(controller, animated: true)
    }.runOnQueue(.main)

    AsyncFunction("pickFiles") { (limit: Int, promise: Promise) in
      guard let presenter = appContext?.utilities?.currentViewController() else {
        promise.reject("ERR_FILES_PRESENTER", "The Files picker has no presenting view controller.")
        return
      }
      let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
      controller.allowsMultipleSelection = limit > 1
      let session = PickerSession { [weak self] urls in
        self?.picker = nil
        promise.resolve(urls.prefix(max(limit, 0)).compactMap(keepPickedFile))
      }
      picker = session
      controller.delegate = session
      presenter.present(controller, animated: true)
    }.runOnQueue(.main)

    AsyncFunction("readPickedFile") { (uri: String) throws -> Data in
      try Data(contentsOf: try pickedFile(uri), options: .mappedIfSafe)
    }

    Function("removePickedFile") { (uri: String) in
      guard let file = try? pickedFile(uri) else { return }
      try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }
  }
}

private let previewRoot = FileManager.default.temporaryDirectory
  .appendingPathComponent("NyteQuickLook", isDirectory: true)

private func fileName(_ name: String) -> String {
  let safe = name.replacingOccurrences(of: "/", with: "-").trimmingCharacters(in: .whitespaces)

  return safe.isEmpty || safe == "." || safe == ".." ? "File" : safe
}

private func previewFile(_ path: String) throws -> URL {
  let file = URL(fileURLWithPath: path).standardizedFileURL

  guard file.path.hasPrefix(previewRoot.standardizedFileURL.path + "/") else {
    throw Exception(name: "ERR_QUICK_LOOK_FILE", description: "Only a file made with createFile can be written.")
  }

  return file
}

private let pickedRoot = (FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
  ?? FileManager.default.temporaryDirectory)
  .appendingPathComponent("NyteAttachments", isDirectory: true)

/// Moves a picked file's temporary copy into a folder of its own under `pickedRoot`, so a draft
/// that holds it survives a relaunch, and describes it. A file that can't be moved is left out.
private func keepPickedFile(_ source: URL) -> [String: Any]? {
  let manager = FileManager.default
  let folder = pickedRoot.appendingPathComponent(UUID().uuidString, isDirectory: true)
  let name = fileName(source.lastPathComponent)
  let file = folder.appendingPathComponent(name, isDirectory: false)

  do {
    try manager.createDirectory(at: folder, withIntermediateDirectories: true)
    try manager.moveItem(at: source, to: file)
    var kept = folder
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? kept.setResourceValues(values)
  } catch {
    try? manager.removeItem(at: folder)
    return nil
  }

  let size = (try? file.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0

  return ["uri": file.absoluteString, "name": name, "mime": mimeType(file), "size": size]
}

/// The file's MIME type from its extension. A file whose extension has no registered type, or a
/// video one it doesn't hold (`.ts` is MPEG transport stream to iOS), is `text/plain` when it reads
/// as text; anything else unknown is `application/octet-stream`.
private func mimeType(_ file: URL) -> String {
  let type = UTType(filenameExtension: file.pathExtension)
  let mime = type?.preferredMIMEType

  if let mime, !mime.hasPrefix("video/") { return mime }

  if type?.conforms(to: .text) == true || readsAsText(file) { return "text/plain" }

  return mime ?? "application/octet-stream"
}

private func readsAsText(_ file: URL) -> Bool {
  guard let handle = try? FileHandle(forReadingFrom: file) else { return false }
  defer { try? handle.close() }

  guard let head = try? handle.read(upToCount: 4096), !head.isEmpty, !head.contains(0) else {
    return false
  }

  // A multi-byte character may be cut at the end of the sample, so allow up to three stray bytes.
  return (0...3).contains { String(data: head.dropLast($0), encoding: .utf8) != nil }
}

private func pickedFile(_ uri: String) throws -> URL {
  guard let file = URL(string: uri)?.standardizedFileURL, file.isFileURL,
    file.path.hasPrefix(pickedRoot.standardizedFileURL.path + "/")
  else {
    throw Exception(name: "ERR_PICKED_FILE", description: "Only a file from the Files picker can be read.")
  }

  return file
}

private final class PreviewSession: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
  private let file: URL
  private var done: (() -> Void)?

  init(file: URL, done: @escaping () -> Void) {
    self.file = file
    self.done = done
  }

  func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
    1
  }

  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
    file as NSURL
  }

  func previewControllerDidDismiss(_ controller: QLPreviewController) {
    done?()
    done = nil
  }
}

private final class PickerSession: NSObject, UIDocumentPickerDelegate {
  private var done: (([URL]) -> Void)?

  init(done: @escaping ([URL]) -> Void) {
    self.done = done
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(urls)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish([])
  }

  private func finish(_ urls: [URL]) {
    done?(urls)
    done = nil
  }
}
