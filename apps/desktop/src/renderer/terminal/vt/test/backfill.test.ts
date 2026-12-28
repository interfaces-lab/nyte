import { describe, expect, test } from "vitest";

import { openTerminal, restoreScreenSession, restoreSession } from "./harness.ts";

import type { Terminal } from "../index.ts";

const RECORD_HEADER = 10;
const CHUNK = 16 << 10;
const PAGE = 3;
const HISTORY = 4;
const READY = 5;
const FINISH = 6;
const PLACEMENTS = 10;

describe("restoring the screen first and the scrollback behind it", () => {
  test("ends with the terminal a whole snapshot restores, with output written in between", async () => {
    const snapshot = await printedSnapshot();
    const { screen, history } = cut(snapshot);
    const whole = await restoreSession(snapshot);
    const streamed = await restoreScreenSession(screen, snapshot.length);

    expect(history.length).toBeGreaterThan(2);
    expect(streamed.terminal.scrollbar().total).toBeLessThan(whole.terminal.scrollbar().total);
    expect(visible(streamed.terminal)).toEqual(visible(whole.terminal));

    history.forEach((chunk, index) => {
      streamed.terminal.backfill(chunk);
      streamed.write(`live ${String(index)}\r\n`);
    });
    history.forEach((_, index) => whole.write(`live ${String(index)}\r\n`));

    expect(streamed.terminal.scrollbar()).toEqual(whole.terminal.scrollbar());
    expect(visible(streamed.terminal)).toEqual(visible(whole.terminal));
    streamed.terminal.scroll(-streamed.terminal.scrollbar().total);
    whole.terminal.scroll(-whole.terminal.scrollbar().total);
    expect(visible(streamed.terminal)).toEqual(visible(whole.terminal));
    expect(visible(streamed.terminal)[0]).toContain("line 0 ");
  });

  test("keeps working when the width changes before the scrollback has come", async () => {
    const snapshot = await printedSnapshot();
    const { screen, history } = cut(snapshot);
    const streamed = await restoreScreenSession(screen, snapshot.length);
    const rows = streamed.terminal.scrollbar().total;

    streamed.terminal.resize(100, 40, { width: 8, height: 16 });
    history.forEach((chunk) => streamed.terminal.backfill(chunk));
    streamed.write("after\r\n");

    expect(streamed.terminal.scrollbar().total).toBeLessThan(rows + 100);
    expect(visible(streamed.terminal).join("\n")).toContain("after");
  });

  test("lets go of a restore that is disposed halfway", async () => {
    const snapshot = await printedSnapshot();
    const { screen, history } = cut(snapshot);
    const streamed = await restoreScreenSession(screen, snapshot.length);

    streamed.terminal.backfill(history[0] ?? new Uint8Array());

    expect(() => streamed.terminal.dispose()).not.toThrow();
  });
});

async function printedSnapshot(): Promise<Uint8Array> {
  const source = await openTerminal({ cols: 120, rows: 40 });
  const lines = Array.from(
    { length: 3000 },
    (_, index) =>
      `\u001B[3${String(index % 8)}mline ${String(index)} \u001B[1mbold\u001B[0m \u001B[4mpath/to/file.go:${String(index)}\u001B[0m\r\n`,
  );

  source.write(lines.join(""));
  const snapshot = source.terminal.snapshot();
  source.terminal.dispose();

  if (snapshot === null) throw new Error("the terminal gave no snapshot");

  return snapshot;
}

function cut(snapshot: Uint8Array): { screen: Uint8Array; history: Uint8Array[] } {
  const view = new DataView(snapshot.buffer, snapshot.byteOffset, snapshot.byteLength);
  const record = (at: number) => ({
    tag: view.getUint16(at, true),
    end: at + RECORD_HEADER + view.getUint32(at + 2, true),
  });

  let ready = 10;

  for (let next = record(ready); next.tag !== READY; next = record(ready)) ready = next.end;
  ready = record(ready).end;

  const history: Uint8Array[] = [];
  let start = ready;
  let previous = READY;

  for (let at = ready; at < snapshot.length;) {
    const { tag, end } = record(at);

    if (
      at - start >= CHUNK &&
      (previous === PAGE || previous === PLACEMENTS) &&
      (tag === PAGE || tag === HISTORY || tag === FINISH)
    ) {
      history.push(snapshot.subarray(start, at));
      start = at;
    }
    previous = tag;
    at = end;
  }
  history.push(snapshot.subarray(start));

  return { screen: snapshot.subarray(0, ready), history };
}

function visible(terminal: Terminal): string[] {
  terminal.frame(true);
  const screen = terminal.screen;

  return Array.from({ length: screen.rows }, (_, y) =>
    Array.from({ length: screen.cols }, (_, x) => y * screen.cols + x)
      .filter((index) => screen.width[index] !== 0)
      .map((index) => screen.text(index) || " ")
      .join("")
      .trimEnd(),
  );
}
