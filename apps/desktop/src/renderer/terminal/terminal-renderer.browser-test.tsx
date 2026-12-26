import type { TerminalLink } from "./terminal-links.ts";
import { createRenderer, measureCell } from "./terminal-renderer.ts";
import { createGrid } from "./vt/screen.ts";

const FONT = { family: "monospace", size: 13 };

const COLUMNS = 12;

const ROWS = 8;

const LINK: TerminalLink = {
  url: "https://a.test/",
  start: { row: 4, column: 0 },
  end: { row: 4, column: 7 },
};

function drawnScreen(first: number) {
  const { screen } = createGrid(COLUMNS, ROWS);

  for (let row = 0; row < ROWS; row += 1) {
    const line = `line ${String(first + row)}`;

    screen.hash[row] = first + row + 1;
    for (let column = 0; column < line.length; column += 1) {
      screen.glyph[row * COLUMNS + column] = line.codePointAt(column) ?? 0;
    }
  }

  return screen;
}

function openCanvas() {
  const canvas = document.body.appendChild(document.createElement("canvas"));
  const renderer = createRenderer(canvas);
  const metrics = measureCell(FONT, 1);

  renderer.setFont(FONT, metrics);
  renderer.resize(metrics.width * COLUMNS, metrics.height * ROWS);

  return {
    picture: () => canvas.toDataURL(),
    paint: (first: number, link: TerminalLink | null, dirty: readonly number[], full = false) =>
      renderer.paint(
        {
          full,
          held: false,
          dirty,
          cursor: null,
          foreground: 0,
          background: 0xff_ff_ff,
          cursorColor: null,
        },
        drawnScreen(first),
        { cursor: "hidden", selection: 0xcc_cc_cc, link },
      ),
  };
}

export async function run(): Promise<string> {
  await document.fonts.ready;
  const every = Array.from({ length: ROWS }, (_, row) => row);
  const scrolled = openCanvas();
  const fresh = openCanvas();

  scrolled.paint(0, null, every, true);
  const plain = scrolled.picture();

  scrolled.paint(0, LINK, []);
  const underlined = scrolled.picture() !== plain;

  scrolled.paint(1, LINK, every);
  scrolled.paint(3, LINK, every);
  scrolled.paint(3, null, []);
  fresh.paint(3, null, every, true);

  return JSON.stringify({ underlined, clean: scrolled.picture() === fresh.picture() });
}
