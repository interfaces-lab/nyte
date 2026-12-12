import UIKit

extension UIKey {
  /// The key as a structured terminal key, for keys a text field can't type: arrows, escape,
  /// function keys, and letters held with control or option. nil leaves it to text input.
  var terminalInput: TerminalInput? {
    var mods: [String] = []
    if modifierFlags.contains(.shift) { mods.append("shift") }
    if modifierFlags.contains(.control) { mods.append("ctrl") }
    if modifierFlags.contains(.alternate) { mods.append("alt") }

    if let name = Self.names[keyCode] {
      return .key(name: name, mods: mods)
    }

    let letter = charactersIgnoringModifiers.lowercased()
    guard modifierFlags.contains(.control) || modifierFlags.contains(.alternate), letter.count == 1,
      let scalar = letter.unicodeScalars.first, ("a"..."z").contains(scalar)
    else {
      return nil
    }
    return .key(name: "key_\(letter)", mods: mods)
  }

  private static let names: [UIKeyboardHIDUsage: String] = [
    .keyboardUpArrow: "arrow_up",
    .keyboardDownArrow: "arrow_down",
    .keyboardLeftArrow: "arrow_left",
    .keyboardRightArrow: "arrow_right",
    .keyboardEscape: "escape",
    .keyboardTab: "tab",
    .keyboardReturnOrEnter: "enter",
    .keyboardDeleteOrBackspace: "backspace",
    .keyboardDeleteForward: "delete",
    .keyboardHome: "home",
    .keyboardEnd: "end",
    .keyboardPageUp: "page_up",
    .keyboardPageDown: "page_down",
    .keyboardF1: "f1",
    .keyboardF2: "f2",
    .keyboardF3: "f3",
    .keyboardF4: "f4",
    .keyboardF5: "f5",
    .keyboardF6: "f6",
    .keyboardF7: "f7",
    .keyboardF8: "f8",
    .keyboardF9: "f9",
    .keyboardF10: "f10",
    .keyboardF11: "f11",
    .keyboardF12: "f12",
  ]
}
