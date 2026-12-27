import UIKit

final class TerminalKeyBar: UIView {
  var onInput: (TerminalInput) -> Void = { _ in }
  var onModifier: (TerminalModifier) -> Void = { _ in }
  var onPaste: () -> Void = {}
  var onHide: () -> Void = {}

  private static let height: CGFloat = 48
  private static let gap: CGFloat = 8
  private static let widest: CGFloat = 480

  private let glass = UIVisualEffectView(effect: UIGlassEffect(style: .regular))
  private var modifiers: [TerminalModifier: UIButton] = [:]

  init() {
    super.init(frame: CGRect(x: 0, y: 0, width: 0, height: Self.height + Self.gap))
    autoresizingMask = .flexibleHeight

    let stick = TerminalStick()
    stick.onArrow = { [weak self] arrow in self?.onInput(.key(name: arrow.key)) }
    let keys = [
      key("esc", label: "Escape") { [weak self] in self?.onInput(.key(name: "escape")) },
      key("tab", label: "Tab") { [weak self] in self?.onInput(.key(name: "tab")) },
      modifierKey(.control),
      modifierKey(.option),
      key("^C", label: "Control C") { [weak self] in self?.onInput(.key(name: "key_c", mods: ["ctrl"])) },
      key(symbol: "document.on.clipboard", label: "Paste") { [weak self] in self?.onPaste() },
      key(symbol: "keyboard.chevron.compact.down", label: "Hide keyboard") { [weak self] in self?.onHide() },
    ]
    var arranged: [UIView] = keys
    arranged.insert(stick, at: 4)
    let row = UIStackView(arrangedSubviews: arranged)
    row.alignment = .center
    row.translatesAutoresizingMaskIntoConstraints = false

    glass.translatesAutoresizingMaskIntoConstraints = false
    glass.cornerConfiguration = .capsule()
    glass.contentView.addSubview(row)
    addSubview(glass)

    let wide = glass.widthAnchor.constraint(equalTo: safeAreaLayoutGuide.widthAnchor, constant: -2 * Self.gap)
    wide.priority = .defaultHigh
    NSLayoutConstraint.activate(
      [
        glass.topAnchor.constraint(equalTo: topAnchor),
        glass.heightAnchor.constraint(equalToConstant: Self.height),
        glass.centerXAnchor.constraint(equalTo: safeAreaLayoutGuide.centerXAnchor),
        glass.widthAnchor.constraint(lessThanOrEqualToConstant: Self.widest),
        wide,
        row.leadingAnchor.constraint(equalTo: glass.contentView.leadingAnchor, constant: 4),
        row.trailingAnchor.constraint(equalTo: glass.contentView.trailingAnchor, constant: -4),
        row.topAnchor.constraint(equalTo: glass.contentView.topAnchor),
        row.bottomAnchor.constraint(equalTo: glass.contentView.bottomAnchor),
        stick.widthAnchor.constraint(equalToConstant: 60),
        stick.heightAnchor.constraint(equalToConstant: 40),
      ] + keys.map { $0.heightAnchor.constraint(equalToConstant: 44) }
        + keys.dropFirst().map { $0.widthAnchor.constraint(equalTo: keys[0].widthAnchor) })
  }

  required init?(coder: NSCoder) {
    nil
  }

  override var intrinsicContentSize: CGSize {
    CGSize(width: UIView.noIntrinsicMetric, height: Self.height + max(Self.gap, safeAreaInsets.bottom))
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    invalidateIntrinsicContentSize()
  }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    glass.frame.contains(point)
  }

  func show(latched: Set<TerminalModifier>) {
    for (modifier, button) in modifiers {
      button.isSelected = latched.contains(modifier)
      button.accessibilityValue = button.isSelected ? "On" : "Off"
    }
  }

  private func modifierKey(_ modifier: TerminalModifier) -> UIButton {
    let button = key(modifier.rawValue, label: modifier.label) { [weak self] in self?.onModifier(modifier) }
    button.accessibilityValue = "Off"
    modifiers[modifier] = button
    return button
  }

  private func key(
    _ title: String? = nil, symbol: String? = nil, label: String, action: @escaping () -> Void
  ) -> UIButton {
    var configuration = UIButton.Configuration.plain()
    configuration.contentInsets = .zero
    configuration.background.cornerRadius = 20
    configuration.background.backgroundInsets = NSDirectionalEdgeInsets(top: 2, leading: 1, bottom: 2, trailing: 1)
    if let title {
      configuration.attributedTitle = AttributedString(
        title, attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 15, weight: .medium)]))
    }
    if let symbol {
      configuration.image = UIImage(
        systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 16, weight: .medium))
    }
    let button = UIButton(
      configuration: configuration,
      primaryAction: UIAction { _ in action() })
    button.configurationUpdateHandler = { button in
      let on = button.isSelected
      button.configuration?.baseForegroundColor = on ? .white : .label
      button.configuration?.background.backgroundColor =
        on ? TerminalPalette.accent : button.isHighlighted ? .tertiarySystemFill : .clear
    }
    button.accessibilityLabel = label
    return button
  }
}

enum TerminalModifier: String {
  case control = "ctrl"
  case option = "alt"

  var label: String { self == .control ? "Control" : "Option" }
}

enum TerminalPalette {
  static let accent = UIColor(red: 56 / 255, green: 132 / 255, blue: 210 / 255, alpha: 1)
  static let page = UIColor { traits in
    traits.userInterfaceStyle == .dark
      ? UIColor(red: 20 / 255, green: 20 / 255, blue: 20 / 255, alpha: 1)
      : UIColor(red: 241 / 255, green: 241 / 255, blue: 239 / 255, alpha: 1)
  }
  static let card = UIColor { traits in
    traits.userInterfaceStyle == .dark
      ? UIColor(red: 32 / 255, green: 32 / 255, blue: 32 / 255, alpha: 1)
      : .white
  }
}
