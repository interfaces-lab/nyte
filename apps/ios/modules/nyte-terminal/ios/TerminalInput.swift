import Foundation

/// One part of a `terminals.input` call, as the server encodes it for the program's modes.
enum TerminalInput {
  case text(String)
  case paste(String)
  case key(name: String, mods: [String] = [], text: String = "")
  case wheel(lines: Int, column: Int, row: Int)

  /// The part as `terminals.input` takes it.
  var part: [String: Any] {
    switch self {
    case .text(let text):
      return ["text": text]
    case .paste(let text):
      return ["paste": text]
    case .key(let name, let mods, let text):
      var key: [String: Any] = ["name": name]
      if !mods.isEmpty { key["mods"] = mods }
      if !text.isEmpty { key["text"] = text }
      return ["key": key]
    case .wheel(let lines, let column, let row):
      return ["wheel": ["lines": lines, "column": column, "row": row]]
    }
  }

  /// A letter or a few punctuation keys pressed with ctrl, as the key bar's sticky ctrl sends them.
  static func control(_ character: Character) -> TerminalInput? {
    let lower = character.lowercased()
    guard lower.count == 1, let scalar = lower.unicodeScalars.first else { return nil }
    switch scalar {
    case "a"..."z":
      return .key(name: "key_\(lower)", mods: ["ctrl"])
    case "[":
      return .key(name: "bracket_left", mods: ["ctrl"])
    case "]":
      return .key(name: "bracket_right", mods: ["ctrl"])
    case "\\":
      return .key(name: "backslash", mods: ["ctrl"])
    case " ":
      return .key(name: "space", mods: ["ctrl"])
    default:
      return nil
    }
  }
}
