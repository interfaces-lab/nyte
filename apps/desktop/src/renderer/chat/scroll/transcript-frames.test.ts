import { beforeAll, expect, test } from "vitest";
import { testRenderer } from "../../../../test/renderer.ts";

interface Frames {
  readonly selectionHeld: number;
  readonly otherFromEnd: number;
  readonly returnedTo: number;
  readonly editing: boolean;
  readonly editAboveComposer: number;
  readonly opened: {
    readonly composerHeight: number;
    readonly endPadding: string;
    readonly mask: string;
    readonly viewportToStageBottom: number;
    readonly fromEnd: number;
    readonly trayAboveComposer: number;
    readonly button: string;
  };
  readonly wheeled: number;
  readonly wheeledInTray: number;
  readonly reading: {
    readonly button: string;
    readonly buttonAboveComposer: number;
    readonly buttonBelowTray: number;
    readonly buttonOffCentre: number;
    readonly endPadding: string;
  };
  readonly heldWhileReading: number;
  readonly pagedUp: number;
  readonly pagedBack: number;
  readonly followed: { readonly fromEnd: number; readonly button: string };
  readonly grown: { readonly fromEnd: number; readonly endPaddingOverComposer: number };
  readonly alone: { readonly button: string; readonly composerBelowDockTop: number };
}

const VIEW = 600;

let frames: Frames;

beforeAll(async () => {
  const output = await testRenderer(
    new URL("./transcript-frames.browser-test.tsx", import.meta.url),
  );

  expect(output.startsWith("{"), output).toBe(true);
  frames = JSON.parse(output);
}, 180_000);

test("rules 13 and 14: the transcript runs under the composer, ends 17% of the room above it and fades out there", () => {
  const { opened } = frames;
  const room = VIEW - opened.composerHeight;
  const gap = Math.min(114, 2 * Math.floor((room * 0.17) / 2));

  expect(opened.viewportToStageBottom).toBe(0);
  expect(opened.fromEnd).toBe(0);
  expect(opened.endPadding).toBe(`${String(gap + opened.composerHeight)}px`);
  expect(opened.mask).toContain(`calc(100% - ${String(opened.composerHeight + 32)}px)`);
  expect(opened.mask).toContain(`calc(100% - ${String(opened.composerHeight)}px)`);
});

test("a tray lies over the transcript: it sits 8px above the composer and adds nothing to the end padding", () => {
  expect(frames.opened.trayAboveComposer).toBe(8);
  expect(frames.reading.endPadding).toBe(frames.opened.endPadding);
});

test("rule 5: wheel over the composer scrolls the transcript and starts Reading, and wheel inside a scrolling tray doesn't", () => {
  expect(frames.wheeled).toBe(-300);
  expect(frames.wheeledInTray).toBe(0);
  expect(frames.heldWhileReading).toBe(0);
});

test("rule 25: scroll-to-bottom shows past 60px, centred 8px above the composer and under the trays", () => {
  expect(frames.opened.button).toBe("false");
  expect(frames.reading).toMatchObject({
    button: "true",
    buttonAboveComposer: 8,
    buttonBelowTray: 8,
    buttonOffCentre: 0,
  });
  expect(frames.alone).toEqual({ button: "true", composerBelowDockTop: 0 });
});

test("rule 5: PageUp and PageDown in the composer page the transcript by 0.9 of the room above it", () => {
  expect(frames.pagedUp).toBe(-Math.round((VIEW - frames.opened.composerHeight) * 0.9));
  expect(frames.pagedBack).toBe(0);
});

test("rule 3: scroll-to-bottom follows the end, growth right after the reader's own scrolling included", () => {
  expect(frames.followed).toEqual({ fromEnd: 0, button: "false" });
});

test("rule 15: a composer that grows keeps Following at the end, above it", () => {
  expect(frames.grown).toEqual({ fromEnd: 0, endPaddingOverComposer: 72 });
});

test("rule 8: selected text stays where it is while the chat grows under it", () => {
  expect(frames.selectionHeld).toBe(0);
});

test("rules 20 and 24: a chat left while reading reopens at the same row, and a chat not shown before opens at its end", () => {
  expect(frames.otherFromEnd).toBe(0);
  expect(frames.returnedTo).toBe(0);
});

test("rule 12: an edit that grows under the composer is brought back above its fade as it is typed", () => {
  expect(frames.editing).toBe(true);
  expect(frames.editAboveComposer).toBeGreaterThanOrEqual(32);
});
