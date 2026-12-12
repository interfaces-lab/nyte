import UIKit

/// The row above the keyboard: esc, tab, a sticky ctrl, the arrows, Paste from this phone's
/// clipboard, and a button that puts the keyboard away.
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

  /// Lights ctrl while it is held for the next key.
  func showControl(latched: Bool) {
    control.configuration = latched ? .filled() : .gray()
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
    var configuration = UIButton.Configuration.gray()
    configuration.title = title
    let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in action() })
    button.accessibilityLabel = label
    return sized(button)
  }

  private func key(symbol: String, label: String, action: @escaping () -> Void) -> UIButton {
    var configuration = UIButton.Configuration.gray()
    configuration.image = UIImage(systemName: symbol)
    let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in action() })
    button.accessibilityLabel = label
    return sized(button)
  }

  private func sized(_ button: UIButton) -> UIButton {
    button.configuration?.cornerStyle = .medium
    button.configuration?.buttonSize = .medium
    button.widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    return button
  }
}
