import ExpoModulesCore
import UIKit

/// A view that sits over the top or bottom edge of a scroll view and blurs the content that
/// scrolls under it.
///
/// It finds the largest scroll view on its screen and attaches UIKit's
/// `UIScrollEdgeElementContainerInteraction`, so iOS 26 draws its own soft edge effect behind
/// the floating controls placed inside this view. On earlier systems it draws nothing.
final class ScrollEdgeView: ExpoView {
  private var edge: UIRectEdge = .bottom
  /// The `UIScrollEdgeElementContainerInteraction`, typed as `AnyObject` because that class
  /// exists only on iOS 26.
  private var interactionBox: AnyObject?
  private weak var boundScrollView: UIScrollView?
  /// A transparent image that fills the view and sits behind its children.
  private let anchor = UIImageView()
  /// Whether a retry to find the scroll view is waiting on the main queue.
  private var rebindScheduled = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .clear
    clipsToBounds = false
    anchor.isUserInteractionEnabled = false
    anchor.accessibilityElementsHidden = true
    anchor.image = Self.clearPixel
    addSubview(anchor)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    anchor.frame = bounds
    sendSubviewToBack(anchor)
    bindIfNeeded()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      unbind()
    } else {
      bindIfNeeded()
    }
  }

  /// Sets which edge of the scroll view gets the effect. `"top"` picks the top edge, and any
  /// other value picks the bottom.
  func setEdge(_ value: String) {
    let next: UIRectEdge = value == "top" ? .top : .bottom
    guard edge != next else { return }
    edge = next
    applyBinding()
  }

  private func bindIfNeeded() {
    guard window != nil else { return }
    if let existing = boundScrollView, existing.window != nil {
      applyBinding()
      return
    }
    guard let found = findTargetScrollView() else {
      scheduleRebind()
      return
    }
    boundScrollView = found
    applyBinding()
  }

  /// Tries once more on the next main-queue turn, for when the scroll view mounts after this view.
  private func scheduleRebind() {
    guard !rebindScheduled, window != nil else { return }
    rebindScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.rebindScheduled = false
      guard self.window != nil, self.boundScrollView == nil else { return }
      self.boundScrollView = self.findTargetScrollView()
      self.applyBinding()
    }
  }

  private func unbind() {
    #if compiler(>=6.2)
    if #available(iOS 26.0, *) {
      if let interaction = interactionBox as? UIScrollEdgeElementContainerInteraction {
        interaction.scrollView = nil
        removeInteraction(interaction)
      }
    }
    #endif
    interactionBox = nil
    boundScrollView = nil
  }

  private func applyBinding() {
    #if compiler(>=6.2)
    if #available(iOS 26.0, *) {
      guard let scrollView = boundScrollView else { return }
      let target = edge == .top ? scrollView.topEdgeEffect : scrollView.bottomEdgeEffect
      target.isHidden = false
      target.style = .soft

      let interaction: UIScrollEdgeElementContainerInteraction
      if let existing = interactionBox as? UIScrollEdgeElementContainerInteraction {
        interaction = existing
      } else {
        interaction = UIScrollEdgeElementContainerInteraction()
        interactionBox = interaction
        addInteraction(interaction)
      }
      interaction.edge = edge
      interaction.scrollView = scrollView
    }
    #endif
  }

  /// Walks up to the enclosing screen, the first `RNSScreen` or view controller's view, and
  /// returns the largest visible scroll view inside it. Text views don't count.
  private func findTargetScrollView() -> UIScrollView? {
    var cursor = superview
    var container: UIView?
    while let view = cursor {
      container = view
      let className = NSStringFromClass(type(of: view))
      if className.contains("RNSScreen") || view.next is UIViewController {
        break
      }
      cursor = view.superview
    }
    guard let root = container else { return nil }

    var best: UIScrollView?
    var bestArea: CGFloat = 0
    collectScrollViews(in: root, excluding: self, best: &best, bestArea: &bestArea)
    return best
  }

  private func collectScrollViews(
    in view: UIView,
    excluding excluded: UIView,
    best: inout UIScrollView?,
    bestArea: inout CGFloat
  ) {
    if view === excluded || view.isHidden { return }
    if let scrollView = view as? UIScrollView, !(view is UITextView) {
      let area = scrollView.bounds.width * scrollView.bounds.height
      if best == nil || area > bestArea {
        best = scrollView
        bestArea = area
      }
      return
    }
    for subview in view.subviews {
      collectScrollViews(in: subview, excluding: excluded, best: &best, bestArea: &bestArea)
    }
  }

  private static let clearPixel: UIImage = {
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1))
    return renderer.image { _ in }
  }()
}
