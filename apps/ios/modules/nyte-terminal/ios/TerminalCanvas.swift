import CoreText
import GhosttyVt
import UIKit

final class TerminalCanvas: UIView {
  weak var screen: TerminalScreen?

  var origin = CGPoint.zero
  var zoom: CGFloat = 1
  var hasKeyboard = false {
    didSet { if hasKeyboard != oldValue { setNeedsDisplay() } }
  }

  private(set) var cell = CGSize(width: 7, height: 15)
  private(set) var font: UIFont
  private var fonts: [CTFont] = []
  private var drawnSize: CGFloat = 0
  private var drawnCell = CGSize.zero
  private var drawnOrigin = CGPoint.zero
  private var ascent: CGFloat = 0
  private var glyphCache: [[UInt32: CGGlyph]] = []
  private var colorCache: [UInt32: CGColor] = [:]
  private var codepoints = [UInt32](repeating: 0, count: 16)

  private var runGlyphs: [CGGlyph] = []
  private var runPositions: [CGPoint] = []
  private var runs: [GlyphRun] = []

  private struct GlyphRun {
    var font: Int
    var color: UInt32
    var start: Int
    var count: Int
  }

  private struct Fallback {
    var text: String
    var rect: CGRect
    var font: Int
    var color: UInt32
  }

  private static let leading: CGFloat = 1.1

  private static let bold: UInt16 = 1 << 0
  private static let italic: UInt16 = 1 << 1
  private static let faint: UInt16 = 1 << 2
  private static let inverse: UInt16 = 1 << 4
  private static let invisible: UInt16 = 1 << 5
  private static let strikethrough: UInt16 = 1 << 6
  private static let underline: UInt16 = 7 << 8

  init(fontSize: CGFloat) {
    font = .monospacedSystemFont(ofSize: fontSize, weight: .regular)
    super.init(frame: .zero)
    isOpaque = true
    isUserInteractionEnabled = false
    contentMode = .redraw
    setFont(size: fontSize)
  }

  required init?(coder: NSCoder) {
    nil
  }

  func setFont(size: CGFloat) {
    font = .monospacedSystemFont(ofSize: size, weight: .regular)
    let scale = max(traitCollection.displayScale, 1)
    cell = CGSize(
      width: ceil(("M" as NSString).size(withAttributes: [.font: font]).width * scale) / scale,
      height: ceil(font.lineHeight * Self.leading * scale) / scale)
  }

  func grid(fitting size: CGSize) -> (columns: Int, rows: Int) {
    (max(1, Int(size.width / cell.width)), max(1, Int(size.height / cell.height)))
  }

  func cellPosition(at point: CGPoint) -> (column: Int, row: Int) {
    let firstRow = (screen?.totalRows ?? 0) - (screen?.rows ?? 0)
    return (
      max(0, Int((point.x - origin.x) / (cell.width * zoom))),
      max(0, Int((point.y - origin.y) / (cell.height * zoom)) - firstRow)
    )
  }

  private func prepareFonts(size: CGFloat) {
    guard size != drawnSize else { return }
    drawnSize = size
    fonts = (0..<4).map { index in
      let base = UIFont.monospacedSystemFont(ofSize: size, weight: index & 1 != 0 ? .bold : .regular)
      guard index & 2 != 0, let slanted = base.fontDescriptor.withSymbolicTraits(.traitItalic) else { return base }
      return UIFont(descriptor: slanted, size: size)
    }
    glyphCache = Array(repeating: [:], count: 4)
  }

  override func draw(_ rect: CGRect) {
    guard let context = UIGraphicsGetCurrentContext(), let screen else { return }
    let scale = contentScaleFactor
    prepareFonts(size: font.pointSize * zoom * scale)
    drawnCell = CGSize(width: cell.width * zoom * scale, height: cell.height * zoom * scale)
    drawnOrigin = CGPoint(x: origin.x * scale, y: origin.y * scale)
    let regular = fonts[0]
    ascent = (drawnCell.height - CTFontGetAscent(regular) - CTFontGetDescent(regular)) / 2 + CTFontGetAscent(regular)
    context.scaleBy(x: 1 / scale, y: 1 / scale)

    let height = bounds.height * scale
    let first = max(0, Int((-drawnOrigin.y / drawnCell.height).rounded(.down)))
    let last = min(screen.totalRows, Int(((height - drawnOrigin.y) / drawnCell.height).rounded(.up)))
    var colors = GhosttyRenderStateColors()
    var cursor: TerminalCursor?
    screen.visitRows(
      in: first..<max(first + 1, last),
      prepare: { screenColors, screenCursor in
        colors = screenColors
        cursor = screenCursor
        context.setFillColor(color(Self.key(colors.background, faint: false)))
        context.fill(CGRect(x: 0, y: 0, width: bounds.width * scale, height: height))
      },
      visit: { row, cells in
        drawRow(row, cells: cells, colors: colors, cursor: cursor?.row == row ? cursor : nil, in: context)
      })
  }

  private func box(row: Int, columns: Range<Int>) -> CGRect {
    let left = (drawnOrigin.x + CGFloat(columns.lowerBound) * drawnCell.width).rounded()
    let right = (drawnOrigin.x + CGFloat(columns.upperBound) * drawnCell.width).rounded()
    let top = (drawnOrigin.y + CGFloat(row) * drawnCell.height).rounded()
    let bottom = (drawnOrigin.y + CGFloat(row + 1) * drawnCell.height).rounded()
    return CGRect(x: left, y: top, width: right - left, height: bottom - top)
  }

  private func drawRow(
    _ row: Int, cells: GhosttyRenderStateRowCells, colors: GhosttyRenderStateColors, cursor: TerminalCursor?,
    in context: CGContext
  ) {
    let line = box(row: row, columns: 0..<1)
    let baseline = (line.minY + ascent).rounded()
    let thickness = max(1, CTFontGetUnderlineThickness(fonts[0]).rounded())
    let defaultBackground = Self.key(colors.background, faint: false)
    let cursorColor = colors.cursor_has_value ? colors.cursor : colors.foreground
    var fallbacks: [Fallback] = []
    var boxes: [(code: UInt32, rect: CGRect, color: UInt32)] = []
    var rules: [(rect: CGRect, color: UInt32, flags: UInt16)] = []
    var fillStart = 0
    var fill = defaultBackground
    var column = 0

    func flush(to end: Int) {
      guard fill != defaultBackground, end > fillStart else { return }
      context.setFillColor(color(fill))
      context.fill(box(row: row, columns: fillStart..<end))
    }

    while ghostty_render_state_row_cells_next(cells) {
      defer { column += 1 }
      var foreground = colors.foreground
      var background = colors.background
      var style = GhosttyStyle()
      ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_FG_COLOR, &foreground)
      ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_BG_COLOR, &background)
      ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_STYLE, &style)
      let flags = style.flags
      if flags & Self.inverse != 0 { swap(&foreground, &background) }

      if hasKeyboard, let cursor, cursor.column == column, cursor.style == GHOSTTY_CURSOR_STYLE_BLOCK {
        foreground = background
        background = cursorColor
      }

      let backgroundKey = Self.key(background, faint: false)
      if backgroundKey != fill {
        flush(to: column)
        fillStart = column
        fill = backgroundKey
      }

      guard flags & Self.invisible == 0 else { continue }
      let fontIndex = (flags & Self.bold != 0 ? 1 : 0) | (flags & Self.italic != 0 ? 2 : 0)
      let colorKey = Self.key(foreground, faint: flags & Self.faint != 0)
      if flags & (Self.underline | Self.strikethrough) != 0 {
        rules.append((box(row: row, columns: column..<column + 1), colorKey, flags))
      }

      var length: UInt32 = 0
      ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_GRAPHEMES_LEN, &length)
      guard length > 0 else { continue }

      var raw = GhosttyCell()
      var wide = GHOSTTY_CELL_WIDE_NARROW
      ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_RAW, &raw)
      ghostty_cell_get(raw, GHOSTTY_CELL_DATA_WIDE, &wide)
      if length == 1, wide == GHOSTTY_CELL_WIDE_NARROW {
        var codepoint: UInt32 = 0
        ghostty_cell_get(raw, GHOSTTY_CELL_DATA_CODEPOINT, &codepoint)
        if BoxGlyphs.covers(codepoint) {
          boxes.append((codepoint, box(row: row, columns: column..<column + 1), colorKey))
          continue
        }
        if let glyph = glyph(codepoint, font: fontIndex) {
          if let last = runs.last, last.font == fontIndex, last.color == colorKey {
            runs[runs.count - 1].count += 1
          } else {
            runs.append(GlyphRun(font: fontIndex, color: colorKey, start: runGlyphs.count, count: 1))
          }
          runGlyphs.append(glyph)
          runPositions.append(
            CGPoint(x: (drawnOrigin.x + CGFloat(column) * drawnCell.width).rounded(), y: -baseline))
          continue
        }
      }

      let rect = box(row: row, columns: column..<column + (wide == GHOSTTY_CELL_WIDE_WIDE ? 2 : 1))
      fallbacks.append(Fallback(text: graphemes(cells, count: Int(length)), rect: rect, font: fontIndex, color: colorKey))
    }
    flush(to: column)
    drawRuns(in: context)

    for shape in boxes {
      context.setFillColor(color(shape.color))
      context.setStrokeColor(color(shape.color))
      BoxGlyphs.draw(shape.code, in: shape.rect, thickness: thickness, context: context)
    }

    for fallback in fallbacks where !fallback.text.isEmpty {
      let font = fonts[fallback.font] as UIFont
      context.saveGState()
      context.clip(to: fallback.rect)
      (fallback.text as NSString).draw(
        at: CGPoint(x: fallback.rect.minX, y: baseline - font.ascender),
        withAttributes: [.font: font, .foregroundColor: UIColor(cgColor: color(fallback.color))])
      context.restoreGState()
    }

    for rule in rules {
      context.setFillColor(color(rule.color))
      if rule.flags & Self.underline != 0 {
        let y = (baseline - CTFontGetUnderlinePosition(fonts[0])).rounded()
        context.fill(CGRect(x: rule.rect.minX, y: y, width: rule.rect.width, height: thickness))
      }
      if rule.flags & Self.strikethrough != 0 {
        let y = (baseline - CTFontGetXHeight(fonts[0]) / 2).rounded()
        context.fill(CGRect(x: rule.rect.minX, y: y, width: rule.rect.width, height: thickness))
      }
    }

    if let cursor {
      let rect = box(row: row, columns: cursor.column..<cursor.column + 1)
      drawCursor(cursor, in: rect, color: Self.key(cursorColor, faint: false), thickness: thickness, context: context)
    }
  }

  private func drawRuns(in context: CGContext) {
    context.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
    runGlyphs.withUnsafeBufferPointer { glyphs in
      runPositions.withUnsafeBufferPointer { positions in
        guard let glyphs = glyphs.baseAddress, let positions = positions.baseAddress else { return }
        for run in runs {
          context.setFillColor(color(run.color))
          CTFontDrawGlyphs(fonts[run.font], glyphs + run.start, positions + run.start, run.count, context)
        }
      }
    }
    runGlyphs.removeAll(keepingCapacity: true)
    runPositions.removeAll(keepingCapacity: true)
    runs.removeAll(keepingCapacity: true)
  }

  private func drawCursor(
    _ cursor: TerminalCursor, in rect: CGRect, color key: UInt32, thickness: CGFloat, context: CGContext
  ) {
    context.setFillColor(color(key))
    switch cursor.style {
    case GHOSTTY_CURSOR_STYLE_BAR where hasKeyboard:
      context.fill(CGRect(x: rect.minX, y: rect.minY, width: thickness * 1.5, height: rect.height))
    case GHOSTTY_CURSOR_STYLE_UNDERLINE where hasKeyboard:
      context.fill(CGRect(x: rect.minX, y: rect.maxY - thickness * 1.5, width: rect.width, height: thickness * 1.5))
    case GHOSTTY_CURSOR_STYLE_BLOCK where hasKeyboard:
      break
    default:
      context.setStrokeColor(color(key))
      context.stroke(rect.insetBy(dx: thickness / 2, dy: thickness / 2), width: thickness)
    }
  }

  private func graphemes(_ cells: GhosttyRenderStateRowCells, count: Int) -> String {
    if codepoints.count < count { codepoints = [UInt32](repeating: 0, count: count) }
    let written = codepoints.withUnsafeMutableBufferPointer { buffer -> Int in
      var graphemes = GhosttyCodepointBuffer(ptr: buffer.baseAddress, cap: buffer.count, len: 0)
      guard
        ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_GRAPHEMES_BUF, &graphemes)
          == GHOSTTY_SUCCESS
      else {
        return 0
      }
      return min(graphemes.len, buffer.count)
    }
    var text = String.UnicodeScalarView()
    for codepoint in codepoints.prefix(written) {
      if let scalar = Unicode.Scalar(codepoint) { text.append(scalar) }
    }
    return String(text)
  }

  private func glyph(_ codepoint: UInt32, font index: Int) -> CGGlyph? {
    if let cached = glyphCache[index][codepoint] { return cached == 0 ? nil : cached }
    var glyph: CGGlyph = 0
    if codepoint != 0x20, let scalar = Unicode.Scalar(codepoint) {
      var units = Array(String(Character(scalar)).utf16)
      var found: [CGGlyph] = [0, 0]
      if CTFontGetGlyphsForCharacters(fonts[index], &units, &found, units.count), units.count == 1 {
        glyph = found[0]
      }
    }
    glyphCache[index][codepoint] = glyph
    return glyph == 0 ? nil : glyph
  }

  private static func key(_ rgb: GhosttyColorRgb, faint: Bool) -> UInt32 {
    UInt32(rgb.r) << 16 | UInt32(rgb.g) << 8 | UInt32(rgb.b) | (faint ? 1 << 24 : 0)
  }

  private func color(_ key: UInt32) -> CGColor {
    if let cached = colorCache[key] { return cached }
    let made = UIColor(
      red: CGFloat((key >> 16) & 0xFF) / 255, green: CGFloat((key >> 8) & 0xFF) / 255,
      blue: CGFloat(key & 0xFF) / 255, alpha: key >> 24 != 0 ? 0.6 : 1
    ).cgColor
    if colorCache.count > 512 { colorCache.removeAll() }
    colorCache[key] = made
    return made
  }
}
