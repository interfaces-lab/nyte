import UIKit

final class TerminalInputField: UITextField {
  var onInput: (TerminalInput) -> Void = { _ in }
  var onLatch: (Set<TerminalModifier>) -> Void = { _ in }
  var onFocus: (Bool) -> Void = { _ in }

  private let returns = TerminalReturnDelegate()

  private var latched: Set<TerminalModifier> = [] {
    didSet { if latched != oldValue { onLatch(latched) } }
  }

  func toggle(_ modifier: TerminalModifier) {
    latched.formSymmetricDifference([modifier])
  }

  init() {
    super.init(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
    delegate = returns
    returns.onReturn = { [weak self] in self?.pressReturn() }
    autocorrectionType = .no
    autocapitalizationType = .none
    spellCheckingType = .no
    smartQuotesType = .no
    smartDashesType = .no
    smartInsertDeleteType = .no
    inlinePredictionType = .no
    textContentType = .none
    keyboardType = .default
    textColor = .clear
    tintColor = .clear
    backgroundColor = .clear
    accessibilityLabel = "Terminal input"
    addTarget(self, action: #selector(committed), for: .editingChanged)
  }

  required init?(coder: NSCoder) {
    nil
  }

  func send(_ input: TerminalInput) {
    let mods = latched
    latched = []
    switch input {
    case .text(let text) where !mods.isEmpty:
      guard let first = text.first else { return }
      onInput(TerminalInput.pressed(first, with: mods))
      let rest = String(text.dropFirst())
      if !rest.isEmpty { onInput(.text(rest)) }
    case .key(let name, let held) where !mods.isEmpty:
      onInput(.key(name: name, mods: held + mods.map(\.rawValue)))
    default:
      onInput(input)
    }
  }

  @discardableResult
  override func becomeFirstResponder() -> Bool {
    let focused = super.becomeFirstResponder()
    if focused { onFocus(true) }
    return focused
  }

  @discardableResult
  override func resignFirstResponder() -> Bool {
    let resigned = super.resignFirstResponder()
    if resigned {
      latched = []
      onFocus(false)
    }
    return resigned
  }

  @objc private func committed() {
    guard markedTextRange == nil, let typed = text, !typed.isEmpty else { return }
    text = ""
    send(.text(typed))
  }

  private func pressReturn() {
    if markedTextRange == nil { send(.key(name: "enter")) }
  }

  override func deleteBackward() {
    guard markedTextRange == nil, text?.isEmpty ?? true else {
      super.deleteBackward()
      return
    }
    send(.key(name: "backspace"))
  }

  override func paste(_ sender: Any?) {
    guard markedTextRange == nil else {
      super.paste(sender)
      return
    }
    if let pasted = UIPasteboard.general.string, !pasted.isEmpty { send(.paste(pasted)) }
  }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    guard markedTextRange == nil else {
      super.pressesBegan(presses, with: event)
      return
    }
    var unhandled = Set<UIPress>()
    for press in presses {
      if let input = press.key?.terminalInput {
        send(input)
      } else {
        unhandled.insert(press)
      }
    }
    if !unhandled.isEmpty { super.pressesBegan(unhandled, with: event) }
  }

  override func caretRect(for position: UITextPosition) -> CGRect {
    .zero
  }
}

// WARNING: keep this apart from the field. react-native-keyboard-controller stands in for the delegate of the focused field, and forwards nothing to a field that is its own.
private final class TerminalReturnDelegate: NSObject, UITextFieldDelegate {
  var onReturn: () -> Void = {}

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    onReturn()
    return false
  }
}
