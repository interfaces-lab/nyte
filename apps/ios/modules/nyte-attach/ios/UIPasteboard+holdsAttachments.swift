import UIKit
import UniformTypeIdentifiers

extension UIPasteboard {
  /// Whether an item on the pasteboard is an image, a video or a file. It reads only the items'
  /// types, which iOS lets an app check without asking the person to allow pasting.
  var holdsAttachments: Bool {
    guard numberOfItems > 0, let items = types(forItemSet: nil) else { return false }

    return items.contains { types in
      AttachmentType.choose(from: types.compactMap { UTType($0) }, namesFile: false) != nil
    }
  }
}
