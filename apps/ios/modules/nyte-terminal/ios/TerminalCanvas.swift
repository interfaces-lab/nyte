import CoreText
import GhosttyVt
import UIKit

/// Draws a `TerminalScreen` from libghostty's render state with CoreText: backgrounds first, then
/// glyphs batched by font and color, then text the primary font can't fit in one cell, then the
/// cursor. Its size is the grid's, in points; the view around it scales it.
final class TerminalCanvas: UIView {
  weak var screen: TerminalScreen?

  private(set) var cell = CGSize(width: 7, height: 14)
  private var fonts: [UIFont] = []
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

  private static let bold: UInt16 = 1 << 0
  private static let italic: UInt16 = 1 << 1
  private static let faint: UInt16 = 1 << 2
  private static let inverse: UInt16 = 1 << 4
  private static let invisible: UInt16 = 1 << 5
  private static let strikethrough: UInt16 = 1 << 6
  private static let underline: UInt16 = 7 << 8

  init(fontSize: CGFloat) {
    super.init(frame: .zero)
    isOpaque = true
    contentMode = .redraw
    setFont(size: fontSize)
  }

  required init?(coder: NSCoder) {
    nil
  }

  var font: UIFont { fonts[0] }

  func setFont(size: CGFloat) {
    let regular = UIFont.monospacedSystemFont(ofSize: size, weight: .regular)
    fonts = (0..<4).map { index in
      let weight: UIFont.Weight = index & 1 != 0 ? .bold : .regular
      let base = UIFont.monospacedSystemFont(ofSize: size, weight: weight)
      guard index & 2 != 0, let slanted = base.fontDescriptor.withSymbolicTraits(.traitItalic) else { return base }
      return UIFont(descriptor: slanted, size: size)
    }
    glyphCache = Array(repeating: [:], count: 4)
    let scale = max(traitCollection.displayScale, 1)
    cell = CGSize(
      width: ceil(("M" as NSString).size(withAttributes: [.font: regular]).width * scale) / scale,
      height: ceil(regular.lineHeight * scale) / scale)
  }

  /// How many columns and rows fit in size at this font.
  func grid(fitting size: CGSize) -> (columns: Int, rows: Int) {
    (max(1, Int(size.width / cell.width)), max(1, Int(size.height / cell.height)))
  }

  /// The cell under a point in this view.
  func cellPosition(at point: CGPoint) -> (column: Int, row: Int) {
    (max(0, Int(point.x / cell.width)), max(0, Int(point.y / cell.height)))
  }

  override func draw(_ rect: CGRect) {
    guard let context = UIGraphicsGetCurrentContext(), let screen else { return }

    var colors = GhosttyRenderStateColors()
    var cursor = GhosttyRenderStateCursor()
    screen.visitRows(
      prepare: { screenColors, screenCursor in
        colors = screenColors
        cursor = screenCursor
        context.setFillColor(color(Self.key(colors.background, faint: false)))
        context.fill(bounds)
      },
      visit: { row, cells in
        let top = CGFloat(row) * cell.height
        guard top < rect.maxY, top + cell.height > rect.minY else {
          while ghostty_render_state_row_cells_next(cells) {}
          return
        }
        drawRow(row, cells: cells, colors: colors, cursor: cursor, in: context)
      })
  }

  private func drawRow(
    _ row: Int, cells: GhosttyRenderStateRowCells, colors: GhosttyRenderStateColors,
    cursor: GhosttyRenderStateCursor, in context: CGContext
  ) {
    let top = CGFloat(row) * cell.height
    let baseline = top + fonts[0].ascender
    let defaultBackground = Self.key(colors.background, faint: false)
    let cursorColor = colors.cursor_has_value ? colors.cursor : colors.foreground
    var fallbacks: [Fallback] = []
    var lines: [(x: CGFloat, color: UInt32, flags: UInt16)] = []
    var fillStart = 0
    var fill = defaultBackground
    var column = 0

    func flush(to end: Int) {
      guard fill != defaultBackground, end > fillStart else { return }
      context.setFillColor(color(fill))
      context.fill(
        CGRect(
          x: CGFloat(fillStart) * cell.width, y: top, width: CGFloat(end - fillStart) * cell.width,
          height: cell.height))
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

      let isCursor =
        cursor.visible && cursor.viewport_has_value && column == Int(cursor.viewport_x)
        && row == Int(cursor.viewport_y) && cursor.visual_style == GHOSTTY_CURSOR_STYLE_BLOCK
      if isCursor {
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
      let x = CGFloat(column) * cell.width
      let fontIndex = (flags & Self.bold != 0 ? 1 : 0) | (flags & Self.italic != 0 ? 2 : 0)
      let colorKey = Self.key(foreground, faint: flags & Self.faint != 0)
      if flags & (Self.underline | Self.strikethrough) != 0 {
        lines.append((x, colorKey, flags))
      }

      var length: UInt32 = 0
      ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_GRAPHEMES_LEN, &length)
      guard length > 0 else { continue }

      let wide = cellWidth(cells)
      if length == 1, wide == GHOSTTY_CELL_WIDE_NARROW, let glyph = glyph(firstCodepoint(cells), font: fontIndex) {
        if let last = runs.last, last.font == fontIndex, last.color == colorKey {
          runs[runs.count - 1].count += 1
        } else {
          runs.append(GlyphRun(font: fontIndex, color: colorKey, start: runGlyphs.count, count: 1))
        }
        runGlyphs.append(glyph)
        runPositions.append(CGPoint(x: x, y: -baseline))
        continue
      }

      var rect = CGRect(x: x, y: top, width: cell.width, height: cell.height)
      if wide == GHOSTTY_CELL_WIDE_WIDE { rect.size.width *= 2 }
      fallbacks.append(Fallback(text: graphemes(cells, count: Int(length)), rect: rect, font: fontIndex, color: colorKey))
    }
    flush(to: column)
    drawRuns(in: context)

    for fallback in fallbacks where !fallback.text.isEmpty {
      context.saveGState()
      context.clip(to: fallback.rect)
      (fallback.text as NSString).draw(
        at: fallback.rect.origin,
        withAttributes: [.font: fonts[fallback.font], .foregroundColor: UIColor(cgColor: color(fallback.color))])
      context.restoreGState()
    }

    let thickness = max(CTFontGetUnderlineThickness(fonts[0] as CTFont), 1 / max(contentScaleFactor, 1))
    for line in lines {
      context.setFillColor(color(line.color))
      if line.flags & Self.underline != 0 {
        context.fill(
          CGRect(
            x: line.x, y: baseline - CTFontGetUnderlinePosition(fonts[0] as CTFont), width: cell.width,
            height: thickness))
      }
      if line.flags & Self.strikethrough != 0 {
        context.fill(
          CGRect(
            x: line.x, y: baseline - CTFontGetXHeight(fonts[0] as CTFont) / 2, width: cell.width, height: thickness)
        )
      }
    }

    drawCursor(cursor, row: row, color: Self.key(cursorColor, faint: false), in: context)
  }

  private func drawRuns(in context: CGContext) {
    context.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
    runGlyphs.withUnsafeBufferPointer { glyphs in
      runPositions.withUnsafeBufferPointer { positions in
        guard let glyphs = glyphs.baseAddress, let positions = positions.baseAddress else { return }
        for run in runs {
          context.setFillColor(color(run.color))
          CTFontDrawGlyphs(fonts[run.font] as CTFont, glyphs + run.start, positions + run.start, run.count, context)
        }
      }
    }
    runGlyphs.removeAll(keepingCapacity: true)
    runPositions.removeAll(keepingCapacity: true)
    runs.removeAll(keepingCapacity: true)
  }

  private func drawCursor(_ cursor: GhosttyRenderStateCursor, row: Int, color key: UInt32, in context: CGContext) {
    guard cursor.visible, cursor.viewport_has_value, Int(cursor.viewport_y) == row,
      cursor.visual_style != GHOSTTY_CURSOR_STYLE_BLOCK
    else {
      return
    }
    let rect = CGRect(
      x: CGFloat(cursor.viewport_x) * cell.width, y: CGFloat(row) * cell.height, width: cell.width,
      height: cell.height)
    context.setFillColor(color(key))
    context.setStrokeColor(color(key))
    switch cursor.visual_style {
    case GHOSTTY_CURSOR_STYLE_BAR:
      context.fill(CGRect(x: rect.minX, y: rect.minY, width: max(1, cell.width / 8), height: rect.height))
    case GHOSTTY_CURSOR_STYLE_UNDERLINE:
      context.fill(CGRect(x: rect.minX, y: rect.maxY - 1.5, width: rect.width, height: 1.5))
    default:
      context.stroke(rect.insetBy(dx: 0.5, dy: 0.5))
    }
  }

  private func cellWidth(_ cells: GhosttyRenderStateRowCells) -> GhosttyCellWide {
    var raw = GhosttyCell()
    var wide = GHOSTTY_CELL_WIDE_NARROW
    if ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_RAW, &raw) == GHOSTTY_SUCCESS {
      ghostty_cell_get(raw, GHOSTTY_CELL_DATA_WIDE, &wide)
    }
    return wide
  }

  private func firstCodepoint(_ cells: GhosttyRenderStateRowCells) -> UInt32 {
    var raw = GhosttyCell()
    var codepoint: UInt32 = 0
    if ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_RAW, &raw) == GHOSTTY_SUCCESS {
      ghostty_cell_get(raw, GHOSTTY_CELL_DATA_CODEPOINT, &codepoint)
    }
    return codepoint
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

  /// The primary font's glyph for a codepoint, or nil when the font has none and the system
  /// has to find one.
  private func glyph(_ codepoint: UInt32, font index: Int) -> CGGlyph? {
    if let cached = glyphCache[index][codepoint] { return cached == 0 ? nil : cached }
    var glyph: CGGlyph = 0
    if codepoint != 0x20, let scalar = Unicode.Scalar(codepoint) {
      var units = Array(String(Character(scalar)).utf16)
      var found: [CGGlyph] = [0, 0]
      if CTFontGetGlyphsForCharacters(fonts[index] as CTFont, &units, &found, units.count), units.count == 1 {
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
