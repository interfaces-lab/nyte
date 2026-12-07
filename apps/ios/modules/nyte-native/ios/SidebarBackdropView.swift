import ExpoModulesCore
import UIKit

final class SidebarBackdropView: ExpoView {
  private let backdrop = UIVisualEffectView(effect: nil)
  private var effectAnimator: UIViewPropertyAnimator?
  private var progress = 0.0

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .clear
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    backdrop.isUserInteractionEnabled = false
    addSubview(backdrop)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    backdrop.frame = bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    resetEffect()
    updateEffect()
  }

  func setProgress(_ value: Double) {
    progress = value.isFinite ? min(1, max(0, value)) : 0
    updateEffect()
  }

  func setAppearance(_ value: String) {
    let appearance: UIUserInterfaceStyle
    switch value {
    case "light": appearance = .light
    case "dark": appearance = .dark
    default: appearance = .unspecified
    }
    guard overrideUserInterfaceStyle != appearance else { return }
    overrideUserInterfaceStyle = appearance
    resetEffect()
    updateEffect()
  }

  private func updateEffect() {
    guard window != nil, progress > 0 else {
      resetEffect()
      return
    }
    if effectAnimator == nil {
      // Keep the view and its ancestors at alpha 1; scrub the UIKit effect itself.
      let animator = UIViewPropertyAnimator(duration: 1, curve: .linear) { [weak self] in
        self?.backdrop.effect = UIBlurEffect(style: .systemMaterial)
      }
      animator.pausesOnCompletion = true
      animator.startAnimation()
      animator.pauseAnimation()
      effectAnimator = animator
    }
    effectAnimator?.fractionComplete = progress
  }

  private func resetEffect() {
    effectAnimator?.stopAnimation(true)
    effectAnimator = nil
    backdrop.effect = nil
  }
}
