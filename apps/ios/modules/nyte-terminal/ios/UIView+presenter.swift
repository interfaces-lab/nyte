import UIKit

extension UIView {
  /// The view controller a sheet opened from this view is presented by.
  var presenter: UIViewController? {
    var controller = window?.rootViewController
    while let presented = controller?.presentedViewController, !presented.isBeingDismissed {
      controller = presented
    }
    return controller
  }
}
