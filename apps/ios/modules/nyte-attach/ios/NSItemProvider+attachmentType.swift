import Foundation
import UniformTypeIdentifiers

extension NSItemProvider {
  var attachmentType: UTType? {
    let named = suggestedName.map { !($0 as NSString).pathExtension.isEmpty } ?? false

    return AttachmentType.choose(from: registeredContentTypes, namesFile: named)
  }
}
