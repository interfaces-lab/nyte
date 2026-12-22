import UIKit

extension UIView {
  var enclosingDropZone: AttachDropZoneView? {
    var view = superview

    while let current = view {
      if let zone = current as? AttachDropZoneView { return zone }
      view = current.superview
    }

    return nil
  }
}
