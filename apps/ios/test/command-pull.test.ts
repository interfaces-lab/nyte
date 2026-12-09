import { describe, expect, it } from "vitest";
import {
  commandPullDistance,
  commandPullFeedback,
  commandPullLayout,
} from "../src/inbox/command-pull.ts";

function geometry(overrides: Partial<Parameters<typeof commandPullLayout>[0]> = {}) {
  return commandPullLayout({
    viewportHeight: 760,
    headerHeight: 96,
    bottomInset: 0,
    dockHeight: 120,
    indicatorHeight: 44,
    gap: 8,
    ...overrides,
  });
}

function scroll(y: number, top = 0) {
  return {
    contentOffset: { x: 0, y },
    contentInset: { top, bottom: 0, left: 0, right: 0 },
  };
}

describe("command pull distance", () => {
  it("starts at zero with an explicit header padding and counts only overscroll", () => {
    expect(commandPullDistance(scroll(0))).toBe(0);
    expect(commandPullDistance(scroll(120))).toBe(0);
    expect(commandPullDistance(scroll(-36))).toBe(36);
  });

  it("keeps a native content inset out of the pull distance", () => {
    expect(commandPullDistance(scroll(-24, 24))).toBe(0);
    expect(commandPullDistance(scroll(-60, 24))).toBe(36);
    expect(commandPullDistance(scroll(0, 24))).toBe(0);
  });
});

describe("command pull layout", () => {
  it("uses the measured scene above its composer without reserving the tray twice", () => {
    const layout = geometry({
      viewportHeight: 700,
      headerHeight: 100,
      bottomInset: 34,
      dockHeight: 140,
    });

    expect(layout.availableHeight).toBe(460);
    expect(
      geometry({ viewportHeight: 700, headerHeight: 100, dockHeight: 0, bottomInset: 34 })
        .availableHeight,
    ).toBe(566);
    expect(
      geometry({ viewportHeight: 700, headerHeight: 100, dockHeight: 20, bottomInset: 34 })
        .availableHeight,
    ).toBe(566);
  });

  it("uses a reachable threshold on small scenes and caps it on large scenes", () => {
    const small = geometry({ viewportHeight: 440, dockHeight: 144 });
    const medium = geometry({ viewportHeight: 840, dockHeight: 144 });
    const large = geometry({ viewportHeight: 1000, dockHeight: 144 });

    expect(small.availableHeight).toBe(200);
    expect(small.threshold).toBe(68);
    expect(medium.availableHeight).toBe(600);
    expect(medium.threshold).toBe(72);
    expect(large.availableHeight).toBe(760);
    expect(large.threshold).toBe(80);
  });

  it("leaves room to reveal a larger indicator before arming", () => {
    const layout = geometry({ indicatorHeight: 92 });

    expect(layout.threshold).toBeGreaterThan(layout.reveal);
    expect(commandPullFeedback({ distance: layout.reveal, layout }).armed).toBe(false);
    expect(commandPullFeedback({ distance: layout.threshold, layout })).toMatchObject({
      armed: true,
      opacity: 1,
    });
  });
});

describe("command pull feedback", () => {
  it("shows the indicator before release becomes armed", () => {
    const layout = geometry({ viewportHeight: 1000 });
    const appearing = commandPullFeedback({
      distance: (layout.reveal + layout.threshold) / 2,
      layout,
    });

    expect(commandPullFeedback({ distance: layout.reveal, layout }).opacity).toBe(0);
    expect(appearing.opacity).toBeGreaterThan(0);
    expect(appearing.opacity).toBeLessThan(1);
    expect(appearing.armed).toBe(false);
    expect(commandPullFeedback({ distance: layout.threshold, layout })).toMatchObject({
      armed: true,
      opacity: 1,
    });
  });

  it("keeps every visible indicator clear of the toolbar, pulled content, and composer", () => {
    for (const viewportHeight of [220, 440, 760, 1000, 1366]) {
      for (const indicatorHeight of [44, 64, 92]) {
        const headerHeight = 96;
        const bottomInset = 34;
        const dockHeight = 120;
        const layout = geometry({
          viewportHeight,
          headerHeight,
          bottomInset,
          dockHeight,
          indicatorHeight,
        });

        for (let distance = 0; distance <= viewportHeight * 2; distance += 5) {
          const feedback = commandPullFeedback({ distance, layout });

          expect(Number.isFinite(feedback.top)).toBe(true);
          expect(feedback.opacity).toBeGreaterThanOrEqual(0);
          expect(feedback.opacity).toBeLessThanOrEqual(1);
          if (feedback.opacity === 0) continue;

          const pillTop = headerHeight + feedback.top;
          const pillBottom = pillTop + indicatorHeight;
          const contentTop = headerHeight + distance;
          const composerTop = viewportHeight - Math.max(bottomInset, dockHeight);

          expect(pillTop).toBeGreaterThanOrEqual(headerHeight + layout.gap);
          expect(pillBottom).toBeLessThanOrEqual(contentTop - layout.gap);
          expect(pillBottom).toBeLessThanOrEqual(composerTop - layout.gap);
        }
      }
    }
  });

  it("cannot arm before measurement or when the scene cannot fit the indicator", () => {
    for (const viewportHeight of [0, 100, 150, 215]) {
      const layout = geometry({ viewportHeight, headerHeight: 96, dockHeight: 60 });

      expect(layout.availableHeight).toBeLessThan(layout.reveal);
      for (const distance of [0, 60, 80, 200, 1000]) {
        expect(commandPullFeedback({ distance, layout })).toMatchObject({
          armed: false,
          opacity: 0,
        });
      }
    }
  });
});
