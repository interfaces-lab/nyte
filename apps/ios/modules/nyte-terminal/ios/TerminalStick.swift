import UIKit

final class TerminalStick: UIControl {
  var onArrow: (Arrow) -> Void = { _ in }

  enum Arrow: String, CaseIterable {
    case left, right, up, down

    var key: String { "arrow_\(rawValue)" }
    var label: String { rawValue.capitalized }
  }

  private static let dead: CGFloat = 9
  private static let travel = CGSize(width: 14, height: 7)
  private static let farthest: CGFloat = 70

  private let nub = UIView()
  private let feedback = UISelectionFeedbackGenerator()
  private var start = CGPoint.zero
  private var reach: CGFloat = 0
  private var arrow: Arrow?
  private var pressed = false
  private var timer: Timer?

  init() {
    super.init(frame: .zero)
    backgroundColor = .tertiarySystemFill
    layer.cornerCurve = .continuous
    nub.backgroundColor = .label
    nub.isUserInteractionEnabled = false
    addSubview(nub)
    for symbol in ["chevron.compact.left", "chevron.compact.right"] {
      let mark = UIImageView(
        image: UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)))
      mark.tintColor = .secondaryLabel
      mark.translatesAutoresizingMaskIntoConstraints = false
      addSubview(mark)
      let edge =
        symbol.hasSuffix("left")
        ? mark.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 7)
        : mark.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -7)
      NSLayoutConstraint.activate([edge, mark.centerYAnchor.constraint(equalTo: centerYAnchor)])
    }

    isAccessibilityElement = true
    accessibilityLabel = "Arrow keys"
    accessibilityHint = "Drag to move the cursor"
    accessibilityCustomActions = Arrow.allCases.map { arrow in
      UIAccessibilityCustomAction(name: arrow.label) { [weak self] _ in
        self?.onArrow(arrow)
        return true
      }
    }
  }

  required init?(coder: NSCoder) {
    nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    layer.cornerRadius = bounds.height / 2
    let side = bounds.height * 0.52
    nub.bounds = CGRect(x: 0, y: 0, width: side, height: side)
    nub.center = CGPoint(x: bounds.midX, y: bounds.midY)
    nub.layer.cornerRadius = side / 2
  }

  override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    start = touch.location(in: self)
    pressed = false
    feedback.prepare()
    return true
  }

  override func continueTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    let point = touch.location(in: self)
    let (dx, dy) = (point.x - start.x, point.y - start.y)
    reach = hypot(dx, dy)
    let pull = reach == 0 ? 0 : min(1, reach / (Self.dead * 1.5)) / reach
    nub.transform = CGAffineTransform(translationX: dx * pull * Self.travel.width, y: dy * pull * Self.travel.height)
    hold(reach < Self.dead ? nil : abs(dx) > abs(dy) ? (dx < 0 ? .left : .right) : dy < 0 ? .up : .down)
    return true
  }

  override func endTracking(_ touch: UITouch?, with event: UIEvent?) {
    if !pressed, start.x < bounds.width / 3 { press(.left) }
    if !pressed, start.x > bounds.width * 2 / 3 { press(.right) }
    rest()
  }

  override func cancelTracking(with event: UIEvent?) {
    rest()
  }

  private func hold(_ next: Arrow?) {
    guard next != arrow else { return }
    timer?.invalidate()
    arrow = next
    guard let next else { return }
    press(next)
    schedule(after: 0.3)
  }

  private func schedule(after delay: TimeInterval) {
    timer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
      guard let self, let arrow = self.arrow else { return }
      self.onArrow(arrow)
      let far = min(1, max(0, (self.reach - Self.dead) / (Self.farthest - Self.dead)))
      self.schedule(after: 0.13 - 0.095 * far)
    }
  }

  private func press(_ arrow: Arrow) {
    pressed = true
    feedback.selectionChanged()
    onArrow(arrow)
  }

  private func rest() {
    timer?.invalidate()
    arrow = nil
    UIView.animate(withDuration: 0.25, delay: 0, usingSpringWithDamping: 0.7, initialSpringVelocity: 0) {
      self.nub.transform = .identity
    }
  }
}
