import GhosttyVt

struct TerminalColors {
  static let count = 18

  let foreground: GhosttyColorRgb
  let background: GhosttyColorRgb
  let ansi: [GhosttyColorRgb]

  init?(_ hex: [String]) {
    let colors = hex.compactMap(Self.parse)
    guard colors.count == Self.count, hex.count == Self.count else { return nil }
    foreground = colors[0]
    background = colors[1]
    ansi = Array(colors[2...])
  }

  private static func parse(_ hex: String) -> GhosttyColorRgb? {
    guard hex.count == 7, hex.first == "#", let value = UInt32(hex.dropFirst(), radix: 16) else { return nil }
    return GhosttyColorRgb(r: UInt8(value >> 16 & 0xFF), g: UInt8(value >> 8 & 0xFF), b: UInt8(value & 0xFF))
  }
}
