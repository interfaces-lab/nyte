import ObjectiveC
import UIKit

/// React Native's multiline text view, `RCTUITextView`, pastes only text and has no paste event.
enum TextViewPasteHook {
  private static let installation: Void = {
    guard let textView = NSClassFromString("RCTUITextView") else { return }
    replacePaste(in: textView)
    replaceCanPerformAction(in: textView)
  }()

  static func install() {
    installation
  }

  private static func replacePaste(in textView: AnyClass) {
    let selector = #selector(UIResponderStandardEditActions.paste(_:))
    guard let method = class_getInstanceMethod(textView, selector) else { return }
    typealias Paste = @convention(c) (AnyObject, Selector, Any?) -> Void
    let original = unsafeBitCast(method_getImplementation(method), to: Paste.self)

    let paste: @convention(block) (UIView, Any?) -> Void = { view, sender in
      if let zone = view.enclosingDropZone, zone.takesPaste, UIPasteboard.general.holdsAttachments {
        zone.receivePaste(UIPasteboard.general.itemProviders)
        return
      }
      original(view, selector, sender)
    }

    class_replaceMethod(textView, selector, imp_implementationWithBlock(paste), method_getTypeEncoding(method))
  }

  private static func replaceCanPerformAction(in textView: AnyClass) {
    let selector = #selector(UIResponder.canPerformAction(_:withSender:))
    guard let method = class_getInstanceMethod(textView, selector) else { return }
    typealias CanPerform = @convention(c) (AnyObject, Selector, Selector, Any?) -> Bool
    let original = unsafeBitCast(method_getImplementation(method), to: CanPerform.self)
    let paste = #selector(UIResponderStandardEditActions.paste(_:))

    let canPerform: @convention(block) (UIView, Selector, Any?) -> Bool = { view, action, sender in
      if action == paste,
        (view as? UITextView)?.isEditable ?? true,
        let zone = view.enclosingDropZone,
        zone.takesPaste,
        UIPasteboard.general.holdsAttachments
      {
        return true
      }
      return original(view, selector, action, sender)
    }

    class_replaceMethod(textView, selector, imp_implementationWithBlock(canPerform), method_getTypeEncoding(method))
  }
}
