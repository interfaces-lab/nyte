import type { BrowserWindow } from "electron";

export interface FrontOrder {
  follow(window: BrowserWindow): void;
  front(windows: readonly BrowserWindow[]): BrowserWindow | undefined;
}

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
