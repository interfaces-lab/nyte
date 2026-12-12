import ExpoModulesCore
import UIKit

/// Attachments the composer takes without a picker: what its field pastes, what a drop brings, and
/// videos made small enough to send.
public final class NyteAttachModule: Module {
  private let exports = VideoExports()

  public func definition() -> ModuleDefinition {
    Name("NyteAttach")

    Events("onVideoProgress")

    OnCreate {
      TextViewPasteHook.install()
    }

    Function("holdsAttachments") { () -> Bool in
      UIPasteboard.general.holdsAttachments
    }

    AsyncFunction("pasteAttachments") { (room: Int, promise: Promise) in
      ItemIntake.receive(UIPasteboard.general.itemProviders, room: room) { intake in
        promise.resolve(intake.record)
      }
    }.runOnQueue(.main)

    AsyncFunction("exportVideo") { (job: String, uri: String, limit: Int) async throws -> [String: Any] in
      let export = VideoExport(uri: uri, limit: limit) { [weak self] progress in
        self?.sendEvent("onVideoProgress", ["job": job, "progress": progress])
      }

      do {
        return try await self.exports.run(job, export).record
      } catch let error as VideoExportError {
        throw error.exception
      }
    }

    Function("cancelVideoExport") { (job: String) in
      Task { await self.exports.cancel(job) }
    }

    Function("keepFile") { (uri: String, name: String) throws -> [String: Any] in
      guard let source = URL(string: uri), source.isFileURL else {
        throw Exception(name: "ERR_KEEP_FILE", description: "\(uri) isn't a file to keep.")
      }

      return try AttachmentFolder.move(source, name: name).record
    }

    View(AttachDropZoneView.self) {
      Events("onDropHover", "onReceiving", "onReceive")

      Prop("room") { (view: AttachDropZoneView, room: Int) in
        view.room = room
      }

      Prop("accepting") { (view: AttachDropZoneView, accepting: Bool) in
        view.accepting = accepting
      }
    }
  }
}
