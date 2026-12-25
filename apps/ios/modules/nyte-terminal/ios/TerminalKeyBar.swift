import UIKit

final class TerminalKeyBar: UIInputView {
  var onInput: (TerminalInput) -> Void = { _ in }
  var onControl: () -> Void = {}
  var onPaste: () -> Void = {}
  var onHide: () -> Void = {}

  private let control = UIButton(configuration: .gray())

  init() {
    super.init(frame: CGRect(x: 0, y: 0, width: 0, height: 52), inputViewStyle: .keyboard)
    allowsSelfSizing = true

    let keys = UIStackView(arrangedSubviews: [
      key("esc", label: "Escape") { [weak self] in self?.onInput(.key(name: "escape")) },
      key("tab", label: "Tab") { [weak self] in self?.onInput(.key(name: "tab")) },
      controlKey(),
      key(symbol: "arrow.left", label: "Left") { [weak self] in self?.onInput(.key(name: "arrow_left")) },
      key(symbol: "arrow.up", label: "Up") { [weak self] in self?.onInput(.key(name: "arrow_up")) },
      key(symbol: "arrow.down", label: "Down") { [weak self] in self?.onInput(.key(name: "arrow_down")) },
      key(symbol: "arrow.right", label: "Right") { [weak self] in self?.onInput(.key(name: "arrow_right")) },
      key("Paste", label: "Paste") { [weak self] in self?.onPaste() },
      key(symbol: "keyboard.chevron.compact.down", label: "Hide keyboard") { [weak self] in self?.onHide() },
    ])
    keys.axis = .horizontal
    keys.spacing = 6
    keys.distribution = .fillProportionally

    let scroller = UIScrollView()
    scroller.showsHorizontalScrollIndicator = false
    scroller.translatesAutoresizingMaskIntoConstraints = false
    keys.translatesAutoresizingMaskIntoConstraints = false
    scroller.addSubview(keys)
    addSubview(scroller)

    NSLayoutConstraint.activate([
      scroller.leadingAnchor.constraint(equalTo: safeAreaLayoutGuide.leadingAnchor, constant: 8),
      scroller.trailingAnchor.constraint(equalTo: safeAreaLayoutGuide.trailingAnchor, constant: -8),
      scroller.topAnchor.constraint(equalTo: topAnchor, constant: 4),
      scroller.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -4),
      keys.leadingAnchor.constraint(equalTo: scroller.contentLayoutGuide.leadingAnchor),
      keys.trailingAnchor.constraint(equalTo: scroller.contentLayoutGuide.trailingAnchor),
      keys.topAnchor.constraint(equalTo: scroller.contentLayoutGuide.topAnchor),
      keys.bottomAnchor.constraint(equalTo: scroller.contentLayoutGuide.bottomAnchor),
      keys.heightAnchor.constraint(equalTo: scroller.frameLayoutGuide.heightAnchor),
      keys.widthAnchor.constraint(greaterThanOrEqualTo: scroller.frameLayoutGuide.widthAnchor),
    ])
  }

  required init?(coder: NSCoder) {
    nil
  }

  func showControl(latched: Bool) {
    control.configuration = cap(latched: latched)
    control.configuration?.title = "ctrl"
    control.accessibilityValue = latched ? "On" : "Off"
  }

  private func controlKey() -> UIButton {
    showControl(latched: false)
    control.accessibilityLabel = "Control"
    control.addAction(UIAction { [weak self] _ in self?.onControl() }, for: .primaryActionTriggered)
    return sized(control)
  }

  private func key(_ title: String, label: String, action: @escaping () -> Void) -> UIButton {
    var configuration = cap(latched: false)
    configuration.title = title
    let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in action() })
    button.accessibilityLabel = label
    return sized(button)
  }

  private func key(symbol: String, label: String, action: @escaping () -> Void) -> UIButton {
    var configuration = cap(latched: false)
    configuration.image = UIImage(systemName: symbol)
    let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in action() })
    button.accessibilityLabel = label
    return sized(button)
  }

  private func cap(latched: Bool) -> UIButton.Configuration {
    var configuration = UIButton.Configuration.filled()
    configuration.baseBackgroundColor = latched ? TerminalPalette.accent : TerminalPalette.keyCap
    configuration.baseForegroundColor = latched ? .white : .label
    configuration.cornerStyle = .fixed
    configuration.background.cornerRadius = 8
    configuration.buttonSize = .medium
    return configuration
  }

  private func sized(_ button: UIButton) -> UIButton {
    button.layer.shadowColor = UIColor.black.cgColor
    button.layer.shadowOpacity = 0.3
    button.layer.shadowOffset = CGSize(width: 0, height: 1)
    button.layer.shadowRadius = 0
    button.widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    return button
  }
}

enum TerminalPalette {
  static let accent = UIColor(red: 56 / 255, green: 132 / 255, blue: 210 / 255, alpha: 1)
  static let keyCap = UIColor { traits in
    traits.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.3) : .white
  }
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
