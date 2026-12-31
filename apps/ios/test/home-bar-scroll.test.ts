import { describe, expect, it } from "vitest";
import { createHomeBarScroll } from "../src/inbox/home-bar-scroll.ts";

describe("the home bar while reading", () => {
  it("tucks away after deliberate downward travel and restores on a shorter reversal", () => {
    const bar = createHomeBarScroll();
    const changes: boolean[] = [];
    const stop = bar.subscribe(() => changes.push(bar.compact()));
    bar.begin(0);
    bar.scroll(18, 510);
    expect(bar.compact()).toBe(false);
    bar.scroll(53, 510);
    bar.scroll(83, 510);
    bar.scroll(79, 510);
    expect(bar.compact()).toBe(true);
    bar.scroll(54, 510);
    expect(changes).toEqual([true, false]);
    stop();
    bar.scroll(154, 510);
    expect(changes).toEqual([true, false]);
  });

  it("ignores relayouts and bottom bounce but always restores the tools at the top", () => {
    const bar = createHomeBarScroll();
    bar.scroll(175, 250);
    expect(bar.compact()).toBe(false);
    bar.begin(175);
    bar.scroll(245, 250);
    bar.scroll(310, 250);
    bar.end();
    bar.begin(310);
    bar.scroll(250, 250);
    expect(bar.compact()).toBe(true);
    bar.end();
    bar.scroll(100, 125);
    expect(bar.compact()).toBe(true);
    bar.scroll(0, 125);
    expect(bar.compact()).toBe(false);
  });

  it("keeps pull-to-search and a short list from triggering a collapse", () => {
    const bar = createHomeBarScroll();
    bar.begin(0);
    bar.scroll(-100, 200);
    bar.scroll(0, 200);
    expect(bar.compact()).toBe(false);
    bar.scroll(200, 0);
    expect(bar.compact()).toBe(false);
  });

  it("starts a new list with the tools visible even during a previous list's scroll", () => {
    const bar = createHomeBarScroll();
    bar.begin(0);
    bar.scroll(120, 400);
    expect(bar.compact()).toBe(true);
    bar.reset();
    bar.scroll(240, 400);
    expect(bar.compact()).toBe(false);
  });
});
