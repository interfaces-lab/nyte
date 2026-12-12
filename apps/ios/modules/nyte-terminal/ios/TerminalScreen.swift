import Foundation
import GhosttyVt

/// The phone's own libghostty emulator for one terminal. It is restored from the server's
/// snapshot and fed the same raw bytes the server's emulator read, so both hold the same screen.
/// It is only touched on the main thread, where it is drawn.
final class TerminalScreen {
  private(set) var terminal: GhosttyTerminal?
  private var state: GhosttyRenderState?
  private var rowIterator: GhosttyRenderStateRowIterator?
  private var rowCells: GhosttyRenderStateRowCells?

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

  /// Replaces the screen with a GHOSTSNP snapshot. An empty one, from a terminal an earlier server
  /// ran, leaves a blank screen of the same size.
  func restore(_ snapshot: Data) -> Bool {
    guard !snapshot.isEmpty else {
      ghostty_terminal_reset(terminal)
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

    ghostty_terminal_free(terminal)
    terminal = restored
    return true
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

  /// Scrolls the viewport through history; up is negative.
  func scroll(rows: Int) {
    var scroll = GhosttyTerminalScrollViewport()
    scroll.tag = GHOSTTY_TERMINAL_SCROLL_VIEWPORT_DELTA
    scroll.value.delta = rows
    ghostty_terminal_scroll_viewport(terminal, scroll)
  }

  func scrollToBottom() {
    var scroll = GhosttyTerminalScrollViewport()
    scroll.tag = GHOSTTY_TERMINAL_SCROLL_VIEWPORT_BOTTOM
    ghostty_terminal_scroll_viewport(terminal, scroll)
  }

  /// The screen and its history as plain text, wrapped lines joined, as Ghostty copies it.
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

  /// Brings the render state up to date and walks the viewport's rows. `prepare` sees the
  /// screen's colors and cursor before the first row.
  @discardableResult
  func visitRows(
    prepare: (GhosttyRenderStateColors, GhosttyRenderStateCursor) -> Void,
    visit: (Int, GhosttyRenderStateRowCells) -> Void
  ) -> Bool {
    guard let terminal, let state, var rowIterator, var rowCells,
      ghostty_render_state_update(state, terminal) == GHOSTTY_SUCCESS,
      ghostty_render_state_get(state, GHOSTTY_RENDER_STATE_DATA_ROW_ITERATOR, &rowIterator) == GHOSTTY_SUCCESS
    else {
      return false
    }

    var colors = GhosttyRenderStateColors()
    colors.size = MemoryLayout<GhosttyRenderStateColors>.size
    var cursor = GhosttyRenderStateCursor()
    cursor.size = MemoryLayout<GhosttyRenderStateCursor>.size
    ghostty_render_state_get(state, GHOSTTY_RENDER_STATE_DATA_COLORS, &colors)
    ghostty_render_state_get(state, GHOSTTY_RENDER_STATE_DATA_CURSOR, &cursor)
    prepare(colors, cursor)

    var row = 0
    while ghostty_render_state_row_iterator_next(rowIterator) {
      guard ghostty_render_state_row_get(rowIterator, GHOSTTY_RENDER_STATE_ROW_DATA_CELLS, &rowCells) == GHOSTTY_SUCCESS
      else {
        return false
      }
      visit(row, rowCells)
      row += 1
    }
    return true
  }

  private func read<Value>(_ data: GhosttyTerminalData, as _: Value.Type) -> Value? {
    let value = UnsafeMutablePointer<Value>.allocate(capacity: 1)
    defer { value.deallocate() }
    guard ghostty_terminal_get(terminal, data, value) == GHOSTTY_SUCCESS else { return nil }
    return value.pointee
  }
}
