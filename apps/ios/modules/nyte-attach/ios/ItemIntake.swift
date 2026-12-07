import Foundation
import UniformTypeIdentifiers

/// Copies the attachments among some item providers into `AttachmentFolder`. Every load starts in
/// the call, as a drop requires, and each copy is made inside its load's callback, before the
/// system deletes the file it handed over. The results gather on one serial queue and `done` gets
/// them on the main queue, in the items' order.
enum ItemIntake {
  private static let queue = DispatchQueue(label: "sh.nyte.attach.intake")

  static func receive(_ providers: [NSItemProvider], room: Int, done: @escaping (Intake) -> Void) {
    let candidates = providers.compactMap { provider in
      provider.attachmentType.map { (provider: provider, type: $0) }
    }
    let taken = Array(candidates.prefix(max(room, 0)))
    let group = DispatchGroup()
    var kept = [ReceivedFile?](repeating: nil, count: taken.count)

    for (index, candidate) in taken.enumerated() {
      group.enter()
      var finished = false
      keep(candidate.provider, as: candidate.type) { file in
        queue.async {
          guard !finished else { return }
          finished = true
          kept[index] = file
          group.leave()
        }
      }
    }

    group.notify(queue: queue) {
      let files = kept.compactMap { $0 }
      let intake = Intake(files: files, skipped: candidates.count - taken.count, failed: taken.count - files.count)
      DispatchQueue.main.async { done(intake) }
    }
  }

  private static func keep(_ provider: NSItemProvider, as type: UTType, done: @escaping (ReceivedFile?) -> Void) {
    _ = provider.loadFileRepresentation(for: type, openInPlace: false) { url, _, _ in
      guard let url else {
        done(nil)
        return
      }
      done(try? AttachmentFolder.keep(url, name: name(of: provider, type: type, loaded: url), type: type))
    }
  }

  /// The name the item offers, with its type's extension when it has none, else the loaded file's.
  private static func name(of provider: NSItemProvider, type: UTType, loaded: URL) -> String {
    guard let suggested = provider.suggestedName, !suggested.isEmpty else { return loaded.lastPathComponent }

    if !(suggested as NSString).pathExtension.isEmpty { return suggested }

    guard let ext = type.preferredFilenameExtension else { return suggested }

    return "\(suggested).\(ext)"
  }
}
