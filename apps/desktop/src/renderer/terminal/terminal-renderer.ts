import { CellFlag, NO_COLOR, UnderlineStyle } from "./vt/index.ts";
import type { Cursor, CursorStyle, Frame, Rgb, Screen } from "./vt/index.ts";
import type { TerminalFont } from "./terminal-appearance.ts";
import type { TerminalLink } from "./terminal-links.ts";
import { drawGlyph } from "./terminal-glyphs.ts";

interface CellMetrics {
  readonly ratio: number;
  readonly width: number;
  readonly height: number;
  readonly baseline: number;
  readonly thickness: number;
  readonly underline: number;
  readonly strike: number;
}

interface Scene {
  readonly cursor: "focused" | "unfocused" | "hidden";
  readonly selection: Rgb;
  readonly link: TerminalLink | null;
}

export interface Renderer {
  readonly canvas: HTMLCanvasElement;
  setFont(font: TerminalFont, metrics: CellMetrics): void;
  resize(width: number, height: number): void;
  release(): void;
  paint(frame: Frame, screen: Screen, scene: Scene): void;
}

function fontString(font: TerminalFont, ratio: number, bold: boolean, italic: boolean): string {
  return `${(italic ? "italic " : "") + (bold ? "bold " : "") + String(font.size * ratio)}px ${
    font.family
  }`;
}

export function measureCell(font: TerminalFont, ratio: number): CellMetrics {
  const context = document.createElement("canvas").getContext("2d");

  if (context === null) throw new Error("Canvas rendering is unavailable");
  const name = fontString(font, ratio, false, false);
  void document.fonts.load(name);
  context.font = name;
  const glyph = context.measureText("M");
  const ascent = glyph.fontBoundingBoxAscent;
  const descent = glyph.fontBoundingBoxDescent;
  const width = Math.max(1, Math.round(glyph.width));
  const height = Math.max(1, Math.ceil(ascent + descent));
  const baseline = Math.round((height - ascent - descent) / 2 + ascent);
  const thickness = Math.max(1, Math.round((font.size * ratio) / 15));
  const below = height - baseline;
  const xHeight = context.measureText("x").actualBoundingBoxAscent;

  return {
    ratio,
    width,
    height,
    baseline,
    thickness,
    underline: Math.min(
      height - thickness,
      baseline + Math.max(thickness, Math.round((below - thickness) / 2)),
    ),
    strike: baseline - Math.round(xHeight / 2) - Math.floor(thickness / 2),
  };
}

const colorStrings = new Map<number, string>();

function css(color: Rgb): string {
  const cached = colorStrings.get(color);

  if (cached !== undefined) return cached;

  if (colorStrings.size >= 4096) colorStrings.clear();
  const value = `#${color.toString(16).padStart(6, "0")}`;
  colorStrings.set(color, value);

  return value;
}

const ATLAS_SIZE = 1024;

const ASCII_MIN = 33;

const ASCII_MAX = 126;

const DECORATION_MASK = CellFlag.STRIKETHROUGH | CellFlag.OVERLINE;

const FACE_MASK = CellFlag.BOLD | CellFlag.ITALIC | CellFlag.FAINT;

interface Slot {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

const shiftCounts = new Map<number, number>();

const shiftUnique = new Map<number, number>();

function findShift(previous: Uint32Array, next: Uint32Array, lines: number): number {
  shiftCounts.clear();
  shiftUnique.clear();

  for (let y = 0; y < lines; y += 1) {
    const value = previous[y] ?? 0;
    shiftCounts.set(value, (shiftCounts.get(value) ?? 0) + 1);
  }

  for (let y = 0; y < lines; y += 1) {
    const value = previous[y] ?? 0;

    if (shiftCounts.get(value) === 1) shiftUnique.set(value, y);
  }

  let anchor = -1;
  let anchorPrevious = 0;

  for (let y = 0; y < lines; y += 1) {
    const prevY = shiftUnique.get(next[y] ?? 0);

    if (prevY !== undefined && prevY !== y) {
      anchor = y;
      anchorPrevious = prevY;
      break;
    }
  }

  if (anchor === -1) return 0;
  const shift = anchorPrevious - anchor;
  let aligned = 0;

  for (let y = 0; y < lines; y += 1) {
    const source = y + shift;

    if (source >= 0 && source < lines && previous[source] === next[y]) aligned += 1;
  }

  return aligned * 2 >= lines ? shift : 0;
}

const ATLAS_RESET_FRAMES = 120;

const ATLAS_ADDS_PER_FRAME = 256;

function createAtlas() {
  const canvas = document.createElement("canvas");
  canvas.width = 0;
  canvas.height = 0;
  const context = canvas.getContext("2d");

  if (context === null) throw new Error("Canvas rendering is unavailable");
  const slots = new Map<number | string, Slot>();
  const asciiTables = new Map<number, (Slot | undefined)[]>();
  let lastStyleKey = -1;
  let lastAsciiTable: (Slot | undefined)[] | undefined;
  let shelfX = 0;
  let shelfY = 0;
  let framesSinceReset = ATLAS_RESET_FRAMES;
  let addsThisFrame = 0;

  const clear = (): void => {
    slots.clear();
    asciiTables.clear();
    lastStyleKey = -1;
    lastAsciiTable = undefined;
    shelfX = 0;
    shelfY = 0;
    context.clearRect(0, 0, canvas.width, canvas.height);
  };

  const place = (width: number, height: number): Slot | null => {
    if (shelfX + width > ATLAS_SIZE) {
      shelfX = 0;
      shelfY += height;
    }

    if (shelfY + height > ATLAS_SIZE) {
      if (framesSinceReset < ATLAS_RESET_FRAMES) return null;
      framesSinceReset = 0;
      clear();
    }

    const slot = { x: shelfX, y: shelfY, width };
    shelfX += width;

    return slot;
  };

  return {
    canvas,
    context,
    clear,
    release() {
      slots.clear();
      asciiTables.clear();
      lastStyleKey = -1;
      lastAsciiTable = undefined;
      canvas.width = 0;
      canvas.height = 0;
    },
    startFrame(): boolean {
      framesSinceReset += 1;
      addsThisFrame = 0;

      if (canvas.width !== 0) return false;
      canvas.width = ATLAS_SIZE;
      canvas.height = ATLAS_SIZE;
      context.textBaseline = "alphabetic";
      context.textAlign = "left";
      shelfX = 0;
      shelfY = 0;

      return true;
    },
    findAscii(glyph: number, styleKey: number): Slot | undefined {
      if (styleKey !== lastStyleKey) {
        lastStyleKey = styleKey;
        lastAsciiTable = asciiTables.get(styleKey);
      }

      return lastAsciiTable?.[glyph];
    },
    addAscii(glyph: number, styleKey: number, width: number, height: number): Slot | null {
      if (addsThisFrame >= ATLAS_ADDS_PER_FRAME) return null;
      addsThisFrame += 1;
      const slot = place(width, height);

      if (slot === null) return null;

      if (styleKey !== lastStyleKey || lastAsciiTable === undefined) {
        let table = asciiTables.get(styleKey);

        if (table === undefined) {
          table = Array.from<Slot | undefined>({ length: 128 });
          asciiTables.set(styleKey, table);
        }

        lastStyleKey = styleKey;
        lastAsciiTable = table;
      }

      lastAsciiTable[glyph] = slot;

      return slot;
    },
    find: (key: number | string) => slots.get(key),
    add(key: number | string, width: number, height: number): Slot | null {
      if (addsThisFrame >= ATLAS_ADDS_PER_FRAME) return null;
      addsThisFrame += 1;
      const slot = place(width, height);

      if (slot !== null) slots.set(key, slot);

      return slot;
    },
  };
}

export function createRenderer(canvas: HTMLCanvasElement): Renderer {
  const context = canvas.getContext("2d", { alpha: false });

  if (context === null) throw new Error("Canvas rendering is unavailable");
  let font: TerminalFont = { family: "monospace", size: 13 };
  let fonts: readonly [string, string, string, string] = ["", "", "", ""];
  let metrics: CellMetrics | null = null;
  let glyphPad = 0;
  let foreground = -1;
  let background = -1;
  let cursorRow: number | null = null;
  let painted = new Uint32Array(0);
  let paintedLength = 0;
  let dirtyMask = new Uint8Array(0);
  let linked: TerminalLink | null = null;
  let linkAbove = 0;
  let linkBelow = 0;
  const atlas = createAtlas();
  const onscreen = { context, fill: -1, font: "" };
  const glyphs = { context: atlas.context, fill: -1, font: "" };

  const setFill = (color: Rgb): void => {
    if (color === onscreen.fill) return;
    onscreen.fill = color;
    context.fillStyle = css(color);
  };

  const prepare = (target: typeof onscreen, flags: number, color: Rgb): void => {
    if (target.fill !== color) {
      target.fill = color;
      target.context.fillStyle = css(color);
    }

    const name = fonts[flags & (CellFlag.BOLD | CellFlag.ITALIC)] ?? fonts[0];

    if (target.font === name) return;
    target.font = name;
    target.context.font = name;
  };

  const rasterize = (
    target: CanvasRenderingContext2D,
    text: string,
    codepoint: number,
    columns: number,
    flags: number,
    x: number,
    top: number,
    m: CellMetrics,
  ): void => {
    const faint = (flags & CellFlag.FAINT) !== 0;

    if (faint) target.globalAlpha = 0.5;

    if (
      codepoint < 0x25_00 ||
      !drawGlyph(target, text, {
        x,
        y: top,
        width: m.width * Math.max(1, columns),
        height: m.height,
        thickness: m.thickness,
      })
    ) {
      target.fillText(text, x, top + m.baseline);
    }

    if (faint) target.globalAlpha = 1;
  };

  const drawText = (
    screen: Screen,
    index: number,
    glyph: number,
    flags: number,
    x: number,
    top: number,
    color: Rgb,
    m: CellMetrics,
  ): void => {
    const cluster = (flags & CellFlag.CLUSTER) !== 0;

    if ((flags & CellFlag.INVISIBLE) !== 0 || glyph === 0 || (glyph === 32 && !cluster)) return;
    const face = flags & FACE_MASK;
    const pad = glyphPad;

    if (!cluster && glyph >= ASCII_MIN && glyph <= ASCII_MAX) {
      const styleKey = (color << 3) | face;
      const found = atlas.findAscii(glyph, styleKey);

      if (found !== undefined) {
        context.drawImage(
          atlas.canvas,
          found.x,
          found.y,
          found.width,
          m.height,
          x - pad,
          top,
          found.width,
          m.height,
        );

        return;
      }

      const text = String.fromCharCode(glyph);
      const width = m.width + 2 * pad;
      const slot = atlas.addAscii(glyph, styleKey, width, m.height);

      if (slot === null) {
        prepare(onscreen, flags, color);
        rasterize(context, text, glyph, 1, flags, x, top, m);

        return;
      }

      prepare(glyphs, flags, color);
      atlas.context.save();
      atlas.context.beginPath();
      atlas.context.rect(slot.x, slot.y, width, m.height);
      atlas.context.clip();
      rasterize(atlas.context, text, glyph, 1, flags, slot.x + pad, slot.y, m);
      atlas.context.restore();
      context.drawImage(
        atlas.canvas,
        slot.x,
        slot.y,
        width,
        m.height,
        x - pad,
        top,
        width,
        m.height,
      );

      return;
    }

    const key = cluster
      ? `${screen.text(index)}\u0000${String(color)}\u0000${String(face)}`
      : (glyph * 8 + face) * 0x1_00_00_00 + color;

    const found = atlas.find(key);

    if (found !== undefined) {
      context.drawImage(
        atlas.canvas,
        found.x,
        found.y,
        found.width,
        m.height,
        x - pad,
        top,
        found.width,
        m.height,
      );

      return;
    }

    const text = screen.text(index);
    const columns = screen.width[index] ?? 1;
    const width = m.width * Math.max(1, columns) + 2 * pad;
    const slot = atlas.add(key, width, m.height);

    if (slot === null) {
      prepare(onscreen, flags, color);
      rasterize(context, text, cluster ? 0 : glyph, columns, flags, x, top, m);

      return;
    }

    prepare(glyphs, flags, color);
    atlas.context.save();
    atlas.context.beginPath();
    atlas.context.rect(slot.x, slot.y, width, m.height);
    atlas.context.clip();
    rasterize(atlas.context, text, cluster ? 0 : glyph, columns, flags, slot.x + pad, slot.y, m);
    atlas.context.restore();
    context.drawImage(atlas.canvas, slot.x, slot.y, width, m.height, x - pad, top, width, m.height);
  };

  const drawUnderline = (
    screen: Screen,
    index: number,
    style: number,
    x: number,
    top: number,
    width: number,
    color: Rgb,
    m: CellMetrics,
  ): void => {
    const t = m.thickness;
    const y = top + m.underline;
    const underlineColor = screen.underlineColor[index] ?? NO_COLOR;
    setFill(underlineColor === NO_COLOR ? color : underlineColor);

    if (style === UnderlineStyle.SINGLE) context.fillRect(x, y, width, t);

    if (style === UnderlineStyle.DOUBLE) {
      const lower = Math.min(top + m.height - t, y + 2 * t);
      context.fillRect(x, lower - 2 * t, width, t);
      context.fillRect(x, lower, width, t);
    }

    if (style === UnderlineStyle.DOTTED) {
      for (let dot = 0; dot < width; dot += 2 * t) context.fillRect(x + dot, y, t, t);
    }

    if (style === UnderlineStyle.DASHED) {
      for (let dash = 0; dash < width; dash += m.width) {
        context.fillRect(x + dash + Math.floor(m.width / 4), y, Math.ceil(m.width / 2), t);
      }
    }

    if (style === UnderlineStyle.CURLY) {
      const amplitude = Math.max(1, t);
      const middle = Math.min(y, top + m.height - amplitude - t);
      context.strokeStyle = context.fillStyle;
      context.lineWidth = t;
      context.beginPath();
      context.moveTo(x, middle);

      for (let step = 1; step <= width; step += 1) {
        context.lineTo(x + step, middle + amplitude * Math.sin((step / m.width) * 2 * Math.PI));
      }
      context.stroke();
    }
  };

  const drawDecorations = (
    screen: Screen,
    index: number,
    flags: number,
    underlineStyle: number,
    x: number,
    top: number,
    color: Rgb,
    m: CellMetrics,
  ): void => {
    if ((flags & CellFlag.INVISIBLE) !== 0) return;
    const width = m.width * Math.max(1, screen.width[index] ?? 1);

    if (underlineStyle !== UnderlineStyle.NONE) {
      drawUnderline(screen, index, underlineStyle, x, top, width, color, m);
    }

    if ((flags & DECORATION_MASK) === 0) return;
    setFill(color);

    if ((flags & CellFlag.STRIKETHROUGH) !== 0) {
      context.fillRect(x, top + m.strike, width, m.thickness);
    }

    if ((flags & CellFlag.OVERLINE) !== 0) context.fillRect(x, top, width, m.thickness);
  };

  const paintRow = (
    y: number,
    frame: Frame,
    screen: Screen,
    scene: Scene,
    m: CellMetrics,
  ): void => {
    const top = y * m.height;
    const frameBg = frame.background;
    const frameFg = frame.foreground;
    setFill(frameBg);
    context.fillRect(0, top, canvas.width, m.height);

    const cols = screen.cols;

    if (y < screen.rows && cols > 0) {
      const base = y * cols;
      const bgArr = screen.bg;
      const fgArr = screen.fg;
      const flagsArr = screen.flags;
      const glyphArr = screen.glyph;
      const widthArr = screen.width;
      const ulArr = screen.underline;
      const selStart = screen.selectionStart[y] ?? -1;
      const selEnd = screen.selectionEnd[y] ?? -1;
      const hasSel = selStart !== -1;
      const selection = scene.selection;
      const cellWidth = m.width;

      let start = 0;
      let run = NO_COLOR;

      for (let column = 0; column <= cols; column += 1) {
        let next = NO_COLOR;

        if (column < cols) {
          if (hasSel && column >= selStart && column <= selEnd) {
            next = selection;
          } else {
            const index = base + column;

            if (((flagsArr[index] ?? 0) & CellFlag.INVERSE) !== 0) {
              const fg = fgArr[index] ?? NO_COLOR;
              next = fg === NO_COLOR ? frameFg : fg;
            } else {
              next = bgArr[index] ?? NO_COLOR;
            }
          }
        }

        if (column === 0) {
          run = next;
          continue;
        }

        if (column < cols && next === run) continue;

        if (run !== NO_COLOR) {
          setFill(run);
          context.fillRect(start * cellWidth, top, (column - start) * cellWidth, m.height);
        }

        start = column;
        run = next;
      }

      for (let column = 0; column < cols; column += 1) {
        const index = base + column;

        if (widthArr[index] === 0) continue;
        const flags = flagsArr[index] ?? 0;
        const glyph = glyphArr[index] ?? 0;
        const underlineStyle = ulArr[index] ?? UnderlineStyle.NONE;
        const hasDecorations =
          underlineStyle !== UnderlineStyle.NONE || (flags & DECORATION_MASK) !== 0;

        const hasGlyph =
          (flags & CellFlag.INVISIBLE) === 0 &&
          glyph !== 0 &&
          (glyph !== 32 || (flags & CellFlag.CLUSTER) !== 0);

        if (!hasGlyph && !hasDecorations) continue;

        const color =
          (flags & CellFlag.INVERSE) !== 0
            ? (bgArr[index] ?? NO_COLOR) === NO_COLOR
              ? frameBg
              : (bgArr[index] ?? frameBg)
            : (fgArr[index] ?? NO_COLOR) === NO_COLOR
              ? frameFg
              : (fgArr[index] ?? frameFg);

        const x = column * cellWidth;

        if (hasGlyph) drawText(screen, index, glyph, flags, x, top, color, m);

        if (hasDecorations) drawDecorations(screen, index, flags, underlineStyle, x, top, color, m);
      }
    }

    const link = scene.link;

    if (link === null || y < link.start.row || y > link.end.row) return;
    const first = y === link.start.row ? link.start.column : 0;
    const last = y === link.end.row ? link.end.column : cols - 1;

    let linkColor = frameFg;

    if (y < screen.rows && first < cols) {
      const index = y * cols + first;
      const flags = screen.flags[index] ?? 0;

      if ((flags & CellFlag.INVERSE) !== 0) {
        const bg = screen.bg[index] ?? NO_COLOR;
        linkColor = bg === NO_COLOR ? frameBg : bg;
      } else {
        const fg = screen.fg[index] ?? NO_COLOR;
        linkColor = fg === NO_COLOR ? frameFg : fg;
      }
    }

    setFill(linkColor);
    context.fillRect(first * m.width, top + m.underline, (last - first + 1) * m.width, m.thickness);
  };

  const drawCursor = (
    cursor: Cursor,
    frame: Frame,
    screen: Screen,
    scene: Scene,
    m: CellMetrics,
  ): void => {
    const x = cursor.x * m.width;
    const top = cursor.y * m.height;
    const width = m.width * (cursor.wide ? 2 : 1);
    const t = m.thickness;
    const style: CursorStyle = scene.cursor === "focused" ? cursor.style : "block-hollow";
    const color = frame.cursorColor ?? frame.foreground;
    setFill(color);

    if (style === "bar") context.fillRect(x, top, Math.max(1, Math.round(m.ratio * 1.5)), m.height);

    if (style === "underline") context.fillRect(x, top + m.height - t, width, t);

    if (style === "block-hollow") {
      context.fillRect(x, top, width, t);
      context.fillRect(x, top + m.height - t, width, t);
      context.fillRect(x, top, t, m.height);
      context.fillRect(x + width - t, top, t, m.height);
    }

    if (style !== "block" || cursor.y >= screen.rows || cursor.x >= screen.cols) return;
    context.fillRect(x, top, width, m.height);
    const index = cursor.y * screen.cols + cursor.x;
    const bg = screen.bg[index] ?? NO_COLOR;

    drawText(
      screen,
      index,
      screen.glyph[index] ?? 0,
      screen.flags[index] ?? 0,
      x,
      top,
      bg === NO_COLOR ? frame.background : bg,
      m,
    );
  };

  const markLink = (link: TerminalLink | null, count: number, above = 0, below = 0): void => {
    if (link === null) return;
    const start = Math.max(0, link.start.row + above);
    const end = Math.min(count - 1, link.end.row + below);

    for (let y = start; y <= end; y += 1) dirtyMask[y] = 1;
  };

  return {
    canvas,
    setFont(next, nextMetrics) {
      font = next;
      metrics = nextMetrics;
      glyphPad = Math.ceil(nextMetrics.width / 2);
      fonts = [
        fontString(font, nextMetrics.ratio, false, false),
        fontString(font, nextMetrics.ratio, true, false),
        fontString(font, nextMetrics.ratio, false, true),
        fontString(font, nextMetrics.ratio, true, true),
      ];
      paintedLength = 0;
      atlas.clear();
    },
    resize(width, height) {
      const ratio = metrics?.ratio ?? 1;
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${String(width / ratio)}px`;
      canvas.style.height = `${String(height / ratio)}px`;
      onscreen.fill = -1;
      onscreen.font = "";
      paintedLength = 0;
      cursorRow = null;
    },
    release() {
      canvas.width = 0;
      canvas.height = 0;
      paintedLength = 0;
      onscreen.fill = -1;
      onscreen.font = "";
      atlas.release();
      cursorRow = null;
    },
    paint(frame, screen, scene) {
      const m = metrics;

      if (m === null || canvas.width === 0) return;
      context.textBaseline = "alphabetic";
      context.textAlign = "left";

      if (atlas.startFrame()) {
        glyphs.fill = -1;
        glyphs.font = "";
      }

      const cursor = scene.cursor === "hidden" ? null : frame.cursor;

      const recolored = frame.foreground !== foreground || frame.background !== background;
      const count = Math.ceil(canvas.height / m.height);
      const lines = Math.floor(canvas.height / m.height);

      foreground = frame.foreground;
      background = frame.background;
      const next = screen.hash;

      const whole =
        frame.dirty.length >= lines && paintedLength >= lines && next.length >= lines && !recolored;

      const shift = whole ? findShift(painted, next, lines) : 0;

      if (shift !== 0) {
        linkAbove = Math.min(0, linkAbove - shift);
        linkBelow = Math.max(0, linkBelow - shift);
        const kept = (lines - Math.abs(shift)) * m.height;
        const from = Math.max(0, shift) * m.height;
        const to = Math.max(0, -shift) * m.height;
        context.drawImage(canvas, 0, from, canvas.width, kept, 0, to, canvas.width, kept);
      }

      if ((frame.full || recolored) && shift === 0) {
        linkAbove = 0;
        linkBelow = 0;
        setFill(frame.background);
        context.fillRect(0, 0, canvas.width, canvas.height);

        for (let y = 0; y < count; y += 1) paintRow(y, frame, screen, scene, m);
      } else {
        if (dirtyMask.length < count) dirtyMask = new Uint8Array(count);
        else dirtyMask.fill(0, 0, count);

        for (let index = 0; index < frame.dirty.length; index += 1) {
          const y = frame.dirty[index];

          if (y === undefined || y < 0 || y >= count) continue;

          if (shift !== 0) {
            const source = y + shift;

            if (source >= 0 && source < paintedLength && painted[source] === next[y]) continue;
          }

          dirtyMask[y] = 1;
        }

        if (shift !== 0) {
          for (let y = lines; y < count; y += 1) dirtyMask[y] = 1;
        }

        if (cursorRow !== null) {
          const movedCursor = cursorRow - shift;

          if (movedCursor >= 0 && movedCursor < count) dirtyMask[movedCursor] = 1;
        }

        if (cursor !== null && cursor.y >= 0 && cursor.y < count) dirtyMask[cursor.y] = 1;

        if (linked !== scene.link) {
          markLink(linked, count, linkAbove, linkBelow);
          markLink(scene.link, count);
          linkAbove = 0;
          linkBelow = 0;
        }

        for (let y = 0; y < count; y += 1) {
          if (dirtyMask[y] === 1) paintRow(y, frame, screen, scene, m);
        }
      }

      if (painted.length < next.length) painted = new Uint32Array(next.length);
      painted.set(next);
      paintedLength = next.length;
      linked = scene.link;

      if (cursor !== null) drawCursor(cursor, frame, screen, scene, m);
      cursorRow = cursor?.y ?? null;
    },
  };
}
