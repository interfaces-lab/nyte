import ExpoModulesCore
import UIKit

final class ScrollEdgeView: ExpoView {
  private var edge: UIRectEdge = .bottom
  private var effect = true
  /// The `UIScrollEdgeElementContainerInteraction`, typed as `AnyObject` because that class
  /// exists only on iOS 26.
  private var interactionBox: AnyObject?
  private weak var boundScrollView: UIScrollView?
  private let anchor = UIImageView()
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

  func setEdge(_ value: String) {
    let next: UIRectEdge = value == "top" ? .top : .bottom
    guard edge != next else { return }
    edge = next
    applyBinding()
  }

  func setEffect(_ value: Bool) {
    guard effect != value else { return }
    effect = value
    if value {
      bindIfNeeded()
    } else {
      unbind()
    }
  }

  private func bindIfNeeded() {
    guard effect, window != nil else { return }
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

  private func scheduleRebind() {
    guard !rebindScheduled, window != nil else { return }
    rebindScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.rebindScheduled = false
      guard self.effect, self.window != nil, self.boundScrollView == nil else { return }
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
