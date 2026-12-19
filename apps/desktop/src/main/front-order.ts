import type { BrowserWindow } from "electron";

/**
 * Tracks which of the app's windows was in front most recently. Electron exposes no z-order, and
 * the order of `BrowserWindow.getAllWindows()` can't be relied on: on macOS it lists the newest
 * window first. A window counts as in front when it is created and each time it takes focus.
 */
export interface FrontOrder {
  /** Starts tracking `window`, and counts it as in front now. */
  follow(window: BrowserWindow): void;
  /**
   * Returns whichever of `windows` was in front most recently. Destroyed windows are skipped, so
   * it returns `undefined` when none is left.
   */
  front(windows: readonly BrowserWindow[]): BrowserWindow | undefined;
}

/** Creates a {@link FrontOrder} that tracks no windows yet. */
export function frontOrder(): FrontOrder {
  const raised = new WeakMap<BrowserWindow, number>();
  let clock = 0;

  const raise = (window: BrowserWindow): void => {
    clock += 1;
    raised.set(window, clock);
  };

  return {
    follow(window) {
      raise(window);
      window.on("focus", () => raise(window));
    },
    front(windows) {
      let front: BrowserWindow | undefined;
      let latest = -1;

      for (const window of windows) {
        const at = window.isDestroyed() ? -1 : (raised.get(window) ?? 0);

        if (at > latest) {
          front = window;
          latest = at;
        }
      }

      return front;
    },
  };
}
