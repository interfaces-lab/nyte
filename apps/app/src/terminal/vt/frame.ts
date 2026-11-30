import {
  CellContentTag,
  CellWide,
  CursorStyle,
  PointTag,
  RenderStateData,
  RenderStateDirty,
  Result,
  ScreenRowData,
  RowCellsData,
  RowData,
  SgrUnderline,
  StyleColorTag,
} from "./constants.ts";
import { check } from "./memory.ts";
import { CellFlag, NO_COLOR, UnderlineStyle, createGrid } from "./screen.ts";

import type { Context } from "./context.ts";
import type { Cursor, CursorStyle as CursorKind, Frame, Rgb, Screen } from "./index.ts";
import type { Bits } from "./manifest.ts";

interface Style {
  readonly fg: Rgb;
  readonly bg: Rgb;
  readonly underlineColor: Rgb;
  readonly flags: number;
  readonly underline: number;
}

const defaultStyle: Style = {
  fg: NO_COLOR,
  bg: NO_COLOR,
  underlineColor: NO_COLOR,
  flags: 0,
  underline: UnderlineStyle.NONE,
};

const hashPrime = 16_777_619;

const cursorStyles = new Map<number, CursorKind>([
  [CursorStyle.BAR, "bar"],
  [CursorStyle.BLOCK, "block"],
  [CursorStyle.UNDERLINE, "underline"],
  [CursorStyle.BLOCK_HOLLOW, "block-hollow"],
]);

const underlineTable = new Uint8Array(8).fill(UnderlineStyle.SINGLE);

underlineTable[SgrUnderline.NONE] = UnderlineStyle.NONE;
underlineTable[SgrUnderline.SINGLE] = UnderlineStyle.SINGLE;
underlineTable[SgrUnderline.DOUBLE] = UnderlineStyle.DOUBLE;
underlineTable[SgrUnderline.CURLY] = UnderlineStyle.CURLY;
underlineTable[SgrUnderline.DOTTED] = UnderlineStyle.DOTTED;
underlineTable[SgrUnderline.DASHED] = UnderlineStyle.DASHED;

interface Frames {
  readonly frame: (full: boolean, live: boolean) => Frame;
  readonly screen: () => Screen;
  readonly capture: () => void;
  readonly hyperlink: (x: number, y: number) => string | null;
  readonly dispose: () => void;
}

export function createFrames(context: Context): Frames {
  const native = context.native;
  const layout = context.layout;
  const memory = context.memory;
  const state = memory.handle((slot) => native.ghostty_render_state_new(0, slot), "render state");

  const iterator = memory.handle(
    (slot) => native.ghostty_render_state_row_iterator_new(0, slot),
    "row iterator",
  );

  const cells = memory.handle(
    (slot) => native.ghostty_render_state_row_cells_new(0, slot),
    "row cells",
  );

  const out = memory.allocate(16);
  const cursor = memory.allocate(layout.cursor.size);
  const colors = memory.allocate(layout.colors.size);
  const rowSelection = memory.allocate(layout.rowSelection.size);
  const cellsView = memory.allocate(layout.cellsView.size);
  const style = memory.allocate(layout.style.size);
  const point = memory.allocate(layout.point.size);
  const gridRef = memory.allocate(layout.gridRef.size);
  const graphemes = memory.growable(64);
  const graphemeBuffer = memory.allocate(layout.buffer.size);
  const rowValue = memory.allocate(8);
  const uri = memory.growable(256);
  const decoder = new TextDecoder();
  const initial = context.geometry();
  let grid = createGrid(initial.cols, initial.rows);

  const palette = new Int32Array(256);
  let paletteReady = false;
  const styles = new Map<number, Style>();

  const rgbSize = layout.rgb.size;
  const rgbR = layout.rgb.r;
  const rgbG = layout.rgb.g;
  const rgbB = layout.rgb.b;
  const colorTagOffset = layout.styleColor.tag;
  const colorPaletteOffset = layout.styleColor.palette;
  const colorRgbOffset = layout.styleColor.rgb;
  const styleFgOffset = style + layout.style.foreground;
  const styleBgOffset = style + layout.style.background;
  const styleUlOffset = style + layout.style.underlineColor;
  const styleFlagsOffset = style + layout.style.flags;

  const boldMask = 1 << layout.style.bold.lsb;
  const italicMask = 1 << layout.style.italic.lsb;
  const faintMask = 1 << layout.style.faint.lsb;
  const inverseMask = 1 << layout.style.inverse.lsb;
  const invisibleMask = 1 << layout.style.invisible.lsb;
  const strikeMask = 1 << layout.style.strikethrough.lsb;
  const overlineMask = 1 << layout.style.overline.lsb;
  const underlineShift = layout.style.underline.lsb;
  const underlineMask = (1 << layout.style.underline.width) - 1;

  const cellSize = layout.cell.size;
  const readContentTag = fieldReader(layout.cell.contentTag);
  const readWide = fieldReader(layout.cell.wide);
  const readStyleId = fieldReader(layout.cell.styleId);
  const readCodepoint = fieldReader(layout.cell.codepoint);
  const readPaletteIndex = fieldReader(layout.cell.paletteIndex);
  const readCellRed = fieldReader(layout.cell.red);
  const readCellGreen = fieldReader(layout.cell.green);
  const readCellBlue = fieldReader(layout.cell.blue);

  const readRgbBytes = (bytes: Uint8Array, pointer: number): Rgb =>
    ((bytes[pointer + rgbR] ?? 0) << 16) |
    ((bytes[pointer + rgbG] ?? 0) << 8) |
    (bytes[pointer + rgbB] ?? 0);

  const ensurePalette = (): Int32Array => {
    if (paletteReady) return palette;
    paletteReady = true;
    const bytes = memory.bytes();
    let offset = colors + layout.colors.palette;

    for (let index = 0; index < 256; index += 1) {
      palette[index] =
        ((bytes[offset + rgbR] ?? 0) << 16) |
        ((bytes[offset + rgbG] ?? 0) << 8) |
        (bytes[offset + rgbB] ?? 0);
      offset += rgbSize;
    }

    return palette;
  };

  const readColor = (bytes: Uint8Array, pointer: number, currentPalette: Int32Array): Rgb => {
    const tag = bytes[pointer + colorTagOffset];

    if (tag === StyleColorTag.PALETTE) {
      return currentPalette[bytes[pointer + colorPaletteOffset] ?? 0] ?? NO_COLOR;
    }

    if (tag === StyleColorTag.RGB) return readRgbBytes(bytes, pointer + colorRgbOffset);

    return NO_COLOR;
  };

  const readStyle = (x: number, currentPalette: Int32Array): Style => {
    check(native.ghostty_render_state_row_cells_select(cells, x), "cell select");
    check(
      native.ghostty_render_state_row_cells_get(cells, RowCellsData.STYLE, style),
      "cell style",
    );
    const view = memory.view();
    const bytes = memory.bytes();
    const rawFlags = view.getUint16(styleFlagsOffset, true);

    const flags =
      ((rawFlags & boldMask) !== 0 ? CellFlag.BOLD : 0) |
      ((rawFlags & italicMask) !== 0 ? CellFlag.ITALIC : 0) |
      ((rawFlags & faintMask) !== 0 ? CellFlag.FAINT : 0) |
      ((rawFlags & inverseMask) !== 0 ? CellFlag.INVERSE : 0) |
      ((rawFlags & invisibleMask) !== 0 ? CellFlag.INVISIBLE : 0) |
      ((rawFlags & strikeMask) !== 0 ? CellFlag.STRIKETHROUGH : 0) |
      ((rawFlags & overlineMask) !== 0 ? CellFlag.OVERLINE : 0);

    const underlineBits = (rawFlags >>> underlineShift) & underlineMask;

    return {
      fg: readColor(bytes, styleFgOffset, currentPalette),
      bg: readColor(bytes, styleBgOffset, currentPalette),
      underlineColor: readColor(bytes, styleUlOffset, currentPalette),
      flags,
      underline: underlineTable[underlineBits] ?? UnderlineStyle.SINGLE,
    };
  };

  const readGrapheme = (x: number) => {
    check(native.ghostty_render_state_row_cells_select(cells, x), "cell select");

    const run = () => {
      const view = memory.view();

      view.setUint32(graphemeBuffer + layout.buffer.pointer, graphemes.pointer(), true);
      view.setUint32(graphemeBuffer + layout.buffer.capacity, graphemes.capacity(), true);

      return native.ghostty_render_state_row_cells_get(
        cells,
        RowCellsData.GRAPHEMES_UTF8,
        graphemeBuffer,
      );
    };

    const first = run();
    const length = () => memory.view().getUint32(graphemeBuffer + layout.buffer.length, true);

    if (first === Result.OUT_OF_SPACE) graphemes.reserve(length());
    check(first === Result.OUT_OF_SPACE ? run() : first, "graphemes");

    return memory.text(graphemes.pointer(), length());
  };

  const writeRow = (y: number) => {
    const currentPalette = ensurePalette();
    memory.view().setUint32(out, cells, true);
    check(native.ghostty_render_state_row_get(iterator, RowData.CELLS, out), "row cells");
    check(native.ghostty_render_state_row_get(iterator, RowData.CELLS_RAW, cellsView), "raw cells");

    const selected = native.ghostty_render_state_row_get(
      iterator,
      RowData.SELECTION,
      memory.sized(rowSelection, layout.rowSelection),
    );

    if (selected !== Result.SUCCESS && selected !== Result.NO_VALUE) {
      check(selected, "row selection");
    }
    check(native.ghostty_render_state_row_get(iterator, RowData.RAW, rowValue), "raw row");
    check(
      native.ghostty_row_get(memory.view().getBigUint64(rowValue, true), ScreenRowData.WRAP, out),
      "row wrap",
    );
    let view = memory.view();
    let u32 = memory.u32();
    const screen = grid.screen;
    const cols = screen.cols;
    const clusters = grid.clusters;
    const pointer = view.getUint32(cellsView + layout.cellsView.pointer, true);
    const count = Math.min(cols, view.getUint32(cellsView + layout.cellsView.length, true));
    const aligned = (pointer & 3) === 0 && cellSize === 8;
    const u32Base = pointer >>> 2;

    const start =
      selected === Result.SUCCESS
        ? view.getUint16(rowSelection + layout.rowSelection.start, true)
        : -1;

    const end =
      selected === Result.SUCCESS
        ? view.getUint16(rowSelection + layout.rowSelection.end, true)
        : -1;

    screen.wrapped[y] = view.getUint8(out) === 0 ? 0 : 1;
    screen.selectionStart[y] = start;
    screen.selectionEnd[y] = end;

    if (styles.size > 0) styles.clear();
    let lastStyleId = 0;
    let lastStyle = defaultStyle;

    const glyphArr = screen.glyph;
    const widthArr = screen.width;
    const fgArr = screen.fg;
    const bgArr = screen.bg;
    const ulColorArr = screen.underlineColor;
    const flagsArr = screen.flags;
    const ulArr = screen.underline;

    const base = y * cols;
    let hash = 2_166_136_261;

    for (let x = 0; x < cols; x += 1) {
      const index = base + x;
      let low = 0;
      let high = 0;

      if (x < count) {
        if (aligned) {
          const word = u32Base + (x << 1);
          low = u32[word] ?? 0;
          high = u32[word + 1] ?? 0;
        } else {
          const byte = pointer + x * cellSize;
          low = view.getUint32(byte, true);
          high = view.getUint32(byte + 4, true);
        }
      }

      const tag = readContentTag(low, high);
      const wide = readWide(low, high);
      const styleId = readStyleId(low, high);

      let resolved = lastStyle;

      if (styleId !== lastStyleId) {
        if (styleId === 0) {
          resolved = defaultStyle;
        } else {
          const cached = styles.get(styleId);

          if (cached !== undefined) {
            resolved = cached;
          } else {
            resolved = readStyle(x, currentPalette);
            styles.set(styleId, resolved);
            u32 = memory.u32();
            view = memory.view();
          }
        }

        lastStyleId = styleId;
        lastStyle = resolved;
      }

      let glyph = 0;
      let fill = resolved.bg;

      if (tag === CellContentTag.BG_COLOR_PALETTE) {
        fill = currentPalette[readPaletteIndex(low, high)] ?? NO_COLOR;
      } else if (tag === CellContentTag.BG_COLOR_RGB) {
        fill =
          (readCellRed(low, high) << 16) |
          (readCellGreen(low, high) << 8) |
          readCellBlue(low, high);
      } else {
        glyph = readCodepoint(low, high);
      }

      const width = wide === CellWide.WIDE ? 2 : wide === CellWide.SPACER_TAIL ? 0 : 1;
      const grapheme = tag === CellContentTag.CODEPOINT_GRAPHEME;
      const flags = resolved.flags | (grapheme ? CellFlag.CLUSTER : 0);

      glyphArr[index] = glyph;
      widthArr[index] = width;
      fgArr[index] = resolved.fg;
      bgArr[index] = fill;
      ulColorArr[index] = resolved.underlineColor;
      flagsArr[index] = flags;
      ulArr[index] = resolved.underline;
      hash = Math.imul(hash ^ glyph, hashPrime);
      hash = Math.imul(hash ^ (width | (flags << 2) | (resolved.underline << 10)), hashPrime);
      hash = Math.imul(hash ^ resolved.fg, hashPrime);
      hash = Math.imul(hash ^ fill, hashPrime);
      hash = Math.imul(hash ^ resolved.underlineColor, hashPrime);

      if (!grapheme) {
        if (clusters.size > 0) clusters.delete(index);
        continue;
      }

      const cluster = readGrapheme(x);
      u32 = memory.u32();
      view = memory.view();
      clusters.set(index, cluster);

      for (let unit = 0; unit < cluster.length; unit += 1) {
        hash = Math.imul(hash ^ cluster.charCodeAt(unit), hashPrime);
      }
    }

    hash = Math.imul(hash ^ start, hashPrime);
    screen.hash[y] = Math.imul(hash ^ end, hashPrime) >>> 0;
  };

  const readCursor = (): Cursor | null => {
    const view = memory.view();
    const visible = view.getUint8(cursor + layout.cursor.visible) !== 0;
    const inViewport = view.getUint8(cursor + layout.cursor.inViewport) !== 0;

    if (!visible || !inViewport) return null;
    const wideTail = view.getUint8(cursor + layout.cursor.wideTail) !== 0;
    const x = view.getUint16(cursor + layout.cursor.x, true) - (wideTail ? 1 : 0);
    const y = view.getUint16(cursor + layout.cursor.y, true);

    return {
      x,
      y,
      style: cursorStyles.get(view.getInt32(cursor + layout.cursor.style, true)) ?? "block",
      blinking: view.getUint8(cursor + layout.cursor.blinking) !== 0,
      wide: wideTail || viewportCellWide(x, y),
    };
  };

  const selectViewportCell = (x: number, y: number) => {
    const view = memory.view();

    view.setInt32(point + layout.point.tag, PointTag.VIEWPORT, true);
    view.setUint16(point + layout.point.x, x, true);
    view.setUint32(point + layout.point.y, y, true);

    return native.ghostty_terminal_grid_ref(context.terminal, point, gridRef) === Result.SUCCESS;
  };

  const viewportCellWide = (x: number, y: number) => {
    if (!selectViewportCell(x, y)) return false;
    check(native.ghostty_grid_ref_cell(gridRef, out), "cursor cell");
    const after = memory.view();

    return readWide(after.getUint32(out, true), after.getUint32(out + 4, true)) === CellWide.WIDE;
  };

  const hyperlink = (x: number, y: number): string | null => {
    if (!selectViewportCell(x, y)) return null;
    const sized = native.ghostty_grid_ref_hyperlink_uri(gridRef, 0, 0, out);

    if (sized !== Result.OUT_OF_SPACE) {
      check(sized, "hyperlink length");

      return null;
    }

    const length = memory.view().getUint32(out, true);
    const buffer = uri.reserve(length);
    check(native.ghostty_grid_ref_hyperlink_uri(gridRef, buffer, length, out), "hyperlink");

    return decoder.decode(memory.copy(buffer, length));
  };

  const allRows = () => {
    const dirty: number[] = [];

    while (native.ghostty_render_state_row_iterator_next(iterator)) {
      writeRow(dirty.length);
      dirty.push(dirty.length);
    }

    return dirty;
  };

  const dirtyRows = () => {
    const dirty: number[] = [];

    while (native.ghostty_render_state_row_iterator_next_dirty(iterator, out)) {
      const y = memory.view().getUint16(out, true);

      writeRow(y);
      dirty.push(y);
    }

    return dirty;
  };

  const resizeGrid = () => {
    check(native.ghostty_render_state_get(state, RenderStateData.COLS, out), "columns");
    const cols = memory.view().getUint16(out, true);
    check(native.ghostty_render_state_get(state, RenderStateData.ROWS, out), "rows");
    const rows = memory.view().getUint16(out, true);

    if (cols === grid.screen.cols && rows === grid.screen.rows) return false;
    grid = createGrid(cols, rows);

    return true;
  };

  const capture = () =>
    check(native.ghostty_render_state_update(state, context.terminal), "render state update");

  return {
    capture,
    hyperlink,
    screen: () => grid.screen,
    frame: (full, live) => {
      if (live) capture();
      const resized = resizeGrid();
      check(native.ghostty_render_state_get(state, RenderStateData.DIRTY, out), "dirty state");

      const everything =
        full || resized || memory.view().getInt32(out, true) === RenderStateDirty.FULL;

      check(
        native.ghostty_render_state_get(
          state,
          RenderStateData.COLORS,
          memory.sized(colors, layout.colors),
        ),
        "colors",
      );
      check(
        native.ghostty_render_state_get(
          state,
          RenderStateData.CURSOR,
          memory.sized(cursor, layout.cursor),
        ),
        "cursor",
      );
      const view = memory.view();
      const bytes = memory.bytes();
      paletteReady = false;

      const foreground = readRgbBytes(bytes, colors + layout.colors.foreground);
      const background = readRgbBytes(bytes, colors + layout.colors.background);

      const cursorColor =
        bytes[colors + layout.colors.cursorHasValue] !== 0
          ? readRgbBytes(bytes, colors + layout.colors.cursor)
          : null;

      view.setUint32(out, iterator, true);
      check(
        native.ghostty_render_state_get(state, RenderStateData.ROW_ITERATOR, out),
        "row iterator",
      );
      const dirty = everything ? allRows() : dirtyRows();

      check(native.ghostty_render_state_clean(state), "render state clean");

      return {
        full: everything,
        held: !live,
        dirty,
        cursor: readCursor(),
        foreground,
        background,
        cursorColor,
      };
    },
    dispose: () => {
      native.ghostty_render_state_row_cells_free(cells);
      native.ghostty_render_state_row_iterator_free(iterator);
      native.ghostty_render_state_free(state);
    },
  };
}

function fieldReader(field: Bits): (low: number, high: number) => number {
  const lsb = field.lsb;
  const mask = field.width >= 32 ? 0xff_ff_ff_ff : (1 << field.width) - 1;

  if (lsb >= 32) {
    const shift = lsb - 32;

    return (_low, high) => (high >>> shift) & mask;
  }

  if (lsb + field.width <= 32) {
    return lsb === 0 ? (low) => low & mask : (low) => (low >>> lsb) & mask;
  }

  const highShift = 32 - lsb;

  return (low, high) => ((low >>> lsb) | (high << highShift)) & mask;
}
