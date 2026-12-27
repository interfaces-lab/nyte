import Foundation

enum TerminalInput {
  case text(String)
  case paste(String)
  case key(name: String, mods: [String] = [])
  case wheel(lines: Int, column: Int, row: Int)

  var part: [String: Any] {
    switch self {
    case .text(let text):
      return ["text": text]
    case .paste(let text):
      return ["paste": text]
    case .key(let name, let mods):
      var key: [String: Any] = ["name": name]
      if !mods.isEmpty { key["mods"] = mods }
      return ["key": key]
    case .wheel(let lines, let column, let row):
      return ["wheel": ["lines": lines, "column": column, "row": row]]
    }
  }

  static func pressed(_ character: Character, with mods: Set<TerminalModifier>) -> TerminalInput {
    if mods.contains(.control), let name = keyName(character) {
      return .key(name: name, mods: mods.map(\.rawValue))
    }
    return .text(mods.contains(.option) ? "\u{1B}\(character)" : String(character))
  }

  private static func keyName(_ character: Character) -> String? {
    let lower = character.lowercased()
    guard lower.count == 1, let scalar = lower.unicodeScalars.first else { return nil }
    switch scalar {
    case "a"..."z": return "key_\(lower)"
    case "[": return "bracket_left"
    case "]": return "bracket_right"
    case "\\": return "backslash"
    case " ": return "space"
    default: return nil
    }
  }
}
