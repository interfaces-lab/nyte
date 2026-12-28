import Foundation
import GhosttyVt

final class TerminalScreen {
  private var terminal: GhosttyTerminal?
  private var state: GhosttyRenderState?
  private var rowIterator: GhosttyRenderStateRowIterator?
  private var rowCells: GhosttyRenderStateRowCells?
  private var overscan: UInt16 = 0
  private var filling: SnapshotBackfill?

  init?() {
    guard ghostty_render_state_new(nil, &state) == GHOSTTY_SUCCESS,
      ghostty_render_state_row_iterator_new(nil, &rowIterator) == GHOSTTY_SUCCESS,
      ghostty_render_state_row_cells_new(nil, &rowCells) == GHOSTTY_SUCCESS,
      ghostty_terminal_new(nil, &terminal, 80, 24) == GHOSTTY_SUCCESS
    else {
      return nil
    }
  }

  deinit {
    filling = nil
    if let rowCells { ghostty_render_state_row_cells_free(rowCells) }
    if let rowIterator { ghostty_render_state_row_iterator_free(rowIterator) }
    if let state { ghostty_render_state_free(state) }
    if let terminal { ghostty_terminal_free(terminal) }
  }

  var columns: Int { Int(read(GHOSTTY_TERMINAL_DATA_COLS, as: UInt16.self) ?? 0) }
  var rows: Int { Int(read(GHOSTTY_TERMINAL_DATA_ROWS, as: UInt16.self) ?? 0) }

  var isAlternateScreen: Bool {
    read(GHOSTTY_TERMINAL_DATA_ACTIVE_SCREEN, as: GhosttyTerminalScreen.self) == GHOSTTY_TERMINAL_SCREEN_ALTERNATE
  }

  var tracksMouse: Bool { read(GHOSTTY_TERMINAL_DATA_MOUSE_TRACKING, as: Bool.self) ?? false }

  func restore(_ snapshot: Data, size: Int) -> Bool {
    guard !snapshot.isEmpty else {
      filling = nil
      ghostty_terminal_reset(terminal)
      return true
    }

    if size > snapshot.count {
      guard let restored = SnapshotBackfill.restore(snapshot, size: size) else { return false }
      filling = nil
      ghostty_terminal_free(terminal)
      terminal = restored.1
      filling = restored.0
      return true
    }

    var restored: GhosttyTerminal?
    let decoded = snapshot.withUnsafeBytes { bytes -> Bool in
      var decoder: GhosttySnapshotDecoder?
      guard
        ghostty_snapshot_decoder_new_buf(
          nil, &decoder, bytes.bindMemory(to: UInt8.self).baseAddress, bytes.count) == GHOSTTY_SUCCESS
      else {
        return false
      }
      defer { ghostty_snapshot_decoder_free(decoder) }
      return ghostty_snapshot_decoder_decode(decoder, &restored) == GHOSTTY_SUCCESS
    }
    guard decoded, let restored else { return false }

    filling = nil
    ghostty_terminal_free(terminal)
    terminal = restored
    return true
  }

  func backfill(_ bytes: Data) {
    filling?.add(bytes)
  }

  func write(_ bytes: Data) {
    bytes.withUnsafeBytes { raw in
      ghostty_terminal_vt_write(terminal, raw.bindMemory(to: UInt8.self).baseAddress, raw.count)
    }
  }

  func resize(columns: Int, rows: Int, cell: CGSize, scale: CGFloat) {
    ghostty_terminal_resize(
      terminal, UInt16(clamping: columns), UInt16(clamping: rows),
      UInt32((cell.width * scale).rounded()), UInt32((cell.height * scale).rounded()))
  }

  var totalRows: Int {
    max(rows, Int(read(GHOSTTY_TERMINAL_DATA_SCROLLBAR, as: GhosttyTerminalScrollbar.self)?.total ?? 0))
  }

  var title: String {
    guard let title = read(GHOSTTY_TERMINAL_DATA_TITLE, as: GhosttyString.self), let bytes = title.ptr else { return "" }
    return String(decoding: UnsafeBufferPointer(start: bytes, count: title.len), as: UTF8.self)
  }

  func apply(_ palette: TerminalColors) {
    var foreground = palette.foreground
    var background = palette.background
    ghostty_terminal_set(terminal, GHOSTTY_TERMINAL_OPT_COLOR_FOREGROUND, &foreground)
    ghostty_terminal_set(terminal, GHOSTTY_TERMINAL_OPT_COLOR_BACKGROUND, &background)
    var colors = [GhosttyColorRgb](repeating: GhosttyColorRgb(), count: 256)
    ghostty_color_palette_default(&colors)
    colors.replaceSubrange(0..<palette.ansi.count, with: palette.ansi)
    ghostty_terminal_set(terminal, GHOSTTY_TERMINAL_OPT_COLOR_PALETTE, &colors)
  }

  func usedRows() -> Int {
    let first = totalRows - rows
    var used = first
    visitRows(
      in: first..<totalRows,
      prepare: { _, cursor in used = max(used, (cursor?.row ?? first - 1) + 1) },
      visit: { row, cells in
        guard row >= used else { return }
        while ghostty_render_state_row_cells_next(cells) {
          var length: UInt32 = 0
          ghostty_render_state_row_cells_get(cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_GRAPHEMES_LEN, &length)
          if length > 0 {
            used = row + 1
            return
          }
        }
      })
    return used
  }

  func text() -> String {
    var formatter: GhosttyFormatter?
    guard ghostty_formatter_terminal_new(nil, &formatter, terminal) == GHOSTTY_SUCCESS else { return "" }
    defer { ghostty_formatter_free(formatter) }

    var unwrap = true
    ghostty_formatter_set(formatter, GHOSTTY_FORMATTER_OPT_UNWRAP, &unwrap)

    var bytes: UnsafeMutablePointer<UInt8>?
    var length = 0
    guard ghostty_formatter_format_alloc(formatter, nil, &bytes, &length) == GHOSTTY_SUCCESS, let bytes else {
      return ""
    }
    defer { ghostty_free(nil, bytes, length) }
    return String(decoding: UnsafeBufferPointer(start: bytes, count: length), as: UTF8.self)
  }

  func visitRows(
    in range: Range<Int>,
    prepare: (GhosttyRenderStateColors, TerminalCursor?) -> Void,
    visit: (Int, GhosttyRenderStateRowCells) -> Void
  ) {
    guard let terminal, let state, var rowIterator, var rowCells else { return }
    let top = max(0, min(range.upperBound, totalRows) - rows)
    let above = UInt16(clamping: max(0, top - range.lowerBound))
    if above != overscan {
      overscan = above
      var request = GhosttyRenderStateOverscan(above: above, below: 0)
      ghostty_render_state_set(state, GHOSTTY_RENDER_STATE_OPT_OVERSCAN, &request)
    }
    var scroll = GhosttyTerminalScrollViewport()
    scroll.tag = GHOSTTY_TERMINAL_SCROLL_VIEWPORT_ROW
    scroll.value.row = top
    ghostty_terminal_scroll_viewport(terminal, scroll)
    guard ghostty_render_state_update(state, terminal) == GHOSTTY_SUCCESS,
      ghostty_render_state_get(state, GHOSTTY_RENDER_STATE_DATA_ROW_ITERATOR, &rowIterator) == GHOSTTY_SUCCESS
    else {
      return
    }

    var colors = GhosttyRenderStateColors()
    colors.size = MemoryLayout<GhosttyRenderStateColors>.size
    var cursor = GhosttyRenderStateCursor()
    cursor.size = MemoryLayout<GhosttyRenderStateCursor>.size
    ghostty_render_state_get(state, GHOSTTY_RENDER_STATE_DATA_COLORS, &colors)
    ghostty_render_state_get(state, GHOSTTY_RENDER_STATE_DATA_CURSOR, &cursor)
    prepare(colors, TerminalCursor(cursor, viewportTop: top))

    while ghostty_render_state_row_iterator_next(rowIterator) {
      var y: Int32 = 0
      ghostty_render_state_row_get(rowIterator, GHOSTTY_RENDER_STATE_ROW_DATA_VIEWPORT_Y, &y)
      let row = top + Int(y)
      guard range.contains(row) else { continue }
      guard ghostty_render_state_row_get(rowIterator, GHOSTTY_RENDER_STATE_ROW_DATA_CELLS, &rowCells) == GHOSTTY_SUCCESS
      else {
        return
      }
      visit(row, rowCells)
    }
  }

  private func read<Value>(_ data: GhosttyTerminalData, as _: Value.Type) -> Value? {
    let value = UnsafeMutablePointer<Value>.allocate(capacity: 1)
    defer { value.deallocate() }
    guard ghostty_terminal_get(terminal, data, value) == GHOSTTY_SUCCESS else { return nil }
    return value.pointee
  }
}

struct TerminalCursor {
  let row: Int
  let column: Int
  let style: GhosttyCursorStyle

  init?(_ cursor: GhosttyRenderStateCursor, viewportTop: Int) {
    guard cursor.visible, cursor.viewport_has_value else { return nil }
    row = viewportTop + Int(cursor.viewport_y)
    column = Int(cursor.viewport_x)
    style = cursor.visual_style
  }
}
