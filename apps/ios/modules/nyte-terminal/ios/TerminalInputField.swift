import UIKit

/// The text input the keyboard types into. It is a `UITextField`, so input methods compose in
/// it as anywhere else in iOS; each committed piece of text leaves it as one `.text` input, and
/// the keys a field can't type (return, delete on an empty field, arrows and control keys on a
/// hardware keyboard) leave as structured keys for the server to encode.
final class TerminalInputField: UITextField, UITextFieldDelegate {
  var onInput: (TerminalInput) -> Void = { _ in }
  var onLatch: (Bool) -> Void = { _ in }

  /// Control held for the next key, from the key bar.
  var controlLatched = false {
    didSet { onLatch(controlLatched) }
  }

  init() {
    super.init(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
    delegate = self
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
    if controlLatched, case .text(let text) = input, let first = text.first {
      controlLatched = false
      onInput(TerminalInput.control(first) ?? .text(String(first)))
      let rest = String(text.dropFirst())
      if !rest.isEmpty { onInput(.text(rest)) }
      return
    }
    if controlLatched, case .key(let name, let mods, let text) = input {
      controlLatched = false
      onInput(.key(name: name, mods: mods.contains("ctrl") ? mods : mods + ["ctrl"], text: text))
      return
    }
    onInput(input)
  }

  @objc private func committed() {
    guard markedTextRange == nil, let typed = text, !typed.isEmpty else { return }
    text = ""
    send(.text(typed))
  }

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    if markedTextRange == nil { send(.key(name: "enter")) }
    return false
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
