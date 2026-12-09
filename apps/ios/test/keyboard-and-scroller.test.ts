import { describe, expect, it } from "vitest";
import { INITIAL_SCROLL_AWAY, reduceScrollAway } from "../src/chat/message-scroller-state.ts";
import { composerReducer, INITIAL_COMPOSER } from "../src/composer/composer-state.ts";
import { parseStagedFiles } from "../src/media/staged-files.ts";
import { parseStagedPhotos } from "../src/media/staged-photos.ts";
import {
  dockBottomFromWindow,
  dockTranslateY,
  keyboardOverlapFromFrame,
} from "../src/ui/keyboard-math.ts";

describe("keyboard dock math", () => {
  const TRAY_AND_HOME = 86;
  const BAR_GAP = 8;

  it("never pushes the dock downward when a hardware shortcut bar is shorter than the bottom tray", () => {
    expect(dockTranslateY(55, TRAY_AND_HOME, true)).toBe(0);
    expect(dockTranslateY(0, TRAY_AND_HOME, true)).toBe(0);
    expect(dockBottomFromWindow(55, TRAY_AND_HOME, BAR_GAP)).toBe(TRAY_AND_HOME + BAR_GAP);
  });

  it("lifts the dock cleanly above a full software keyboard and matches overlay dock geometry", () => {
    const keyboard = 336;
    const translate = dockTranslateY(keyboard, TRAY_AND_HOME, true);
    const capsuleBottomFromWindow = TRAY_AND_HOME + BAR_GAP - translate;

    expect(translate).toBe(-250);
    expect(capsuleBottomFromWindow).toBe(dockBottomFromWindow(keyboard, TRAY_AND_HOME, BAR_GAP));
    expect(capsuleBottomFromWindow).toBe(keyboard + BAR_GAP);
  });

  it("stays at rest when the dock belongs to an inactive screen", () => {
    expect(dockTranslateY(336, TRAY_AND_HOME, false)).toBe(0);
  });

  it("ignores floating iPad keyboards and hidden frames in keyboardOverlapFromFrame", () => {
    expect(keyboardOverlapFromFrame(874, { screenY: 538, height: 336 })).toBe(336);
    expect(keyboardOverlapFromFrame(874, { screenY: 819, height: 55 })).toBe(55);
    expect(keyboardOverlapFromFrame(1024, { screenY: 400, height: 260 })).toBe(0);
    expect(keyboardOverlapFromFrame(874, { screenY: 874, height: 0 })).toBe(0);
  });
});

describe("reduceScrollAway", () => {
  const THRESHOLD = 44;

  it("marks away on a fast upward flick even when drag ends within the threshold", () => {
    let state = INITIAL_SCROLL_AWAY;
    state = reduceScrollAway(state, { kind: "drag-begin" });
    state = reduceScrollAway(state, { kind: "scroll", fromEnd: 20, threshold: THRESHOLD });
    expect(state.away).toBe(false);

    state = reduceScrollAway(state, { kind: "drag-end", hasMomentum: true });
    state = reduceScrollAway(state, { kind: "scroll", fromEnd: 280, threshold: THRESHOLD });
    expect(state.away).toBe(true);

    state = reduceScrollAway(state, { kind: "momentum-end" });
    expect(state.away).toBe(true);
  });

  it("keeps following the end when streamed tokens grow the transcript without user scrolling", () => {
    let state = INITIAL_SCROLL_AWAY;
    state = reduceScrollAway(state, { kind: "scroll", fromEnd: 120, threshold: THRESHOLD });
    expect(state.away).toBe(false);
  });

  it("clears away when jumping to latest and cancels jumping if the user grabs the list", () => {
    let state = reduceScrollAway(INITIAL_SCROLL_AWAY, { kind: "drag-begin" });
    state = reduceScrollAway(state, { kind: "scroll", fromEnd: 300, threshold: THRESHOLD });
    expect(state.away).toBe(true);

    state = reduceScrollAway(state, { kind: "jump-start" });
    expect(state.away).toBe(false);
    expect(state.jumping).toBe(true);

    state = reduceScrollAway(state, { kind: "scroll", fromEnd: 180, threshold: THRESHOLD });
    expect(state.away).toBe(false);

    state = reduceScrollAway(state, { kind: "drag-begin" });
    expect(state.jumping).toBe(false);
    state = reduceScrollAway(state, { kind: "scroll", fromEnd: 180, threshold: THRESHOLD });
    expect(state.away).toBe(true);
  });
});

describe("composerReducer reset", () => {
  it("clears both phase and message on reset while settle preserves notice", () => {
    const errored = composerReducer(INITIAL_COMPOSER, { kind: "fail", text: "Host offline" });
    expect(composerReducer(errored, { kind: "settle" }).message).toEqual({
      kind: "error",
      text: "Host offline",
    });
    expect(composerReducer(errored, { kind: "reset" })).toEqual(INITIAL_COMPOSER);
  });
});

describe("staged attachment JSON safety", () => {
  it("returns empty arrays for corrupt or truncated JSON instead of throwing", () => {
    expect(parseStagedPhotos("{not valid json")).toEqual([]);
    expect(parseStagedFiles('[{"id":')).toEqual([]);
  });
});
