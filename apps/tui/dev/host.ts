import type { BaseRenderable, CliRenderer } from "@opentui/core";
import type { MountedApp, mountApp } from "../src/app/mount.ts";
import type { Ports } from "../src/effects/ports.ts";

export type Mount = typeof mountApp;

/** The app on screen, and what it was mounted on. */
export interface Live {
  readonly renderer: CliRenderer;
  readonly ports: Ports;
  /** What the renderer's root held before the app, which a remount leaves alone. */
  readonly before: ReadonlySet<BaseRenderable>;
  /** Whether the app paints in colour, which a remount keeps. */
  readonly color: boolean;
  /** The code `app` was mounted with. */
  mount: Mount;
  app: MountedApp;
}

/**
 * What outlives a reload. Vite evaluates this module again on every full reload, so the state sits on
 * `globalThis`, where the launcher and each generation of the app find the same object.
 */
export interface Hot {
  /** The newest generation's `mountApp`. */
  mount: Mount | null;
  live: Live | null;
  /** The exit code of the session `runTui` started, once the user quits. */
  finished: Promise<number> | null;
  /** Forgets every module and its hot data before a full reload, as a browser does when it reloads. */
  reset: () => void;
  /** A reload's failure is on the notice line. */
  failing: boolean;
  /** Settles with the exit code when the app on screen exits, whichever generation it is. */
  readonly exited: PromiseWithResolvers<number>;
}

declare global {
  var nyteTuiHot: Hot | undefined;
}

export const hot: Hot = (globalThis.nyteTuiHot ??= {
  mount: null,
  live: null,
  finished: null,
  reset: () => undefined,
  failing: false,
  exited: Promise.withResolvers<number>(),
});

function follow(app: MountedApp): void {
  void app.runner.exited.then((code) => {
    if (hot.live?.app === app) hot.exited.resolve(code);
  });
}

function current(): Live {
  if (hot.live === null) throw new Error("The hot app isn't mounted.");

  return hot.live;
}

/** The `mount` `runTui` takes: mounts the newest code and answers with an app that stays valid across reloads. */
export const hotMount: Mount = (renderer, ports, start) => {
  const mount = hot.mount;

  if (mount === null) throw new Error("No app code is loaded.");
  const before = new Set(renderer.root.getChildren());
  const app = mount(renderer, ports, start);

  hot.live = { renderer, ports, before, color: start.color, mount, app };
  follow(app);

  return {
    get runner() {
      return { ...current().app.runner, exited: hot.exited.promise };
    },
    get store() {
      return current().app.store;
    },
    close() {
      current().app.close();
      hot.live = null;
    },
  };
};

/**
 * Mounts edited code in place of the app on screen. The new app opens the chat that was open; the
 * draft and dialogs start over. If the new code throws, the previous code mounts again. Closing an
 * app disposes its Solid root but leaves what it drew, since `runTui` destroys the renderer next, so
 * the drawing is destroyed here.
 */
export function remount(next: Mount): void {
  hot.mount = next;
  const live = hot.live;

  if (live === null) return;
  const state = live.app.store.state();

  const start = {
    cwd: state.cwd,
    target: state.chat.id,
    created: state.chat.created,
    resumeLatest: state.resumeLatest,
    model: state.model,
    thinking: state.thinking,
    browser: state.browser,
    color: live.color,
  };

  live.app.close();

  for (const child of live.renderer.root.getChildren()) {
    if (!live.before.has(child)) child.destroyRecursively();
  }

  try {
    live.app = next(live.renderer, live.ports, start);
    live.mount = next;
    hot.failing = false;
    follow(live.app);
  } catch (cause) {
    live.app = live.mount(live.renderer, live.ports, start);
    follow(live.app);
    notice(`The edited app didn't mount: ${message(cause)}`);
  }
}

/** Shows a reload's failure on the app's own notice line. */
export function notice(text: string): void {
  hot.failing = true;
  hot.live?.app.store.dispatch({ kind: "notice", tone: "error", text });
}

/** Clears a reload's failure from the notice line once an update goes through. */
export function recovered(): void {
  if (!hot.failing) return;
  hot.failing = false;
  hot.live?.app.store.dispatch({ kind: "seen" });
}

/** The first line of what went wrong that says more than that something did. */
export function message(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : String(cause);

  const said = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "" && !HEADLINE.test(line));

  return said ?? text;
}

const HEADLINE = /^(?:Transform failed with \d+ errors?:|An error happened during full reload)$/u;
