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

    AsyncFunction("pickFiles") { (limit: Int, types: [String], promise: Promise) in
      guard let presenter = appContext?.utilities?.currentViewController() else {
        promise.reject("ERR_FILES_PRESENTER", "The Files picker has no presenting view controller.")
        return
      }
      let contentTypes = types.compactMap { UTType($0) }
      let controller = UIDocumentPickerViewController(
        forOpeningContentTypes: contentTypes.isEmpty ? [.item] : contentTypes,
        asCopy: true
      )
      controller.allowsMultipleSelection = limit > 1
      let session = PickerSession { [weak self] urls in
        self?.picker = nil
        promise.resolve(urls.prefix(max(limit, 0)).map(pickedFile))
      }
      picker = session
      controller.delegate = session
      presenter.present(controller, animated: true)
    }.runOnQueue(.main)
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

private func pickedFile(_ url: URL) -> [String: Any] {
  let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])

  var mime: Any = NSNull()
  if let type = values?.contentType?.preferredMIMEType {
    mime = type
  }

  return [
    "uri": url.absoluteString,
    "name": url.lastPathComponent,
    "size": values?.fileSize ?? 0,
    "mime": mime,
  ]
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
