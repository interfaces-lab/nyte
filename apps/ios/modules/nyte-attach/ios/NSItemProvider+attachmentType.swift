import Foundation
import UniformTypeIdentifiers

extension NSItemProvider {
  /// The type to load this item as when it is an attachment, or nil for text and links.
  var attachmentType: UTType? {
    let named = suggestedName.map { !($0 as NSString).pathExtension.isEmpty } ?? false

    return AttachmentType.choose(from: registeredContentTypes, namesFile: named)
  }
}
