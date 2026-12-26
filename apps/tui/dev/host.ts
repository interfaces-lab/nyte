import type { BaseRenderable, CliRenderer } from "@opentui/core";
import type { MountedApp, mountApp } from "../src/app/mount.ts";
import type { Ports } from "../src/effects/ports.ts";

export type Mount = typeof mountApp;

export interface Live {
  readonly renderer: CliRenderer;
  readonly ports: Ports;
  readonly before: ReadonlySet<BaseRenderable>;
  readonly color: boolean;
  mount: Mount;
  app: MountedApp;
}

/** Vite evaluates this module again on every full reload, so the state sits on `globalThis`. */
export interface Hot {
  mount: Mount | null;
  live: Live | null;
  finished: Promise<number> | null;
  reset: () => void;
  failing: boolean;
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
    host: state.host,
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

export function notice(text: string): void {
  hot.failing = true;
  hot.live?.app.store.dispatch({ kind: "notice", tone: "error", text });
}

export function recovered(): void {
  if (!hot.failing) return;
  hot.failing = false;
  hot.live?.app.store.dispatch({ kind: "seen" });
}

export function message(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : String(cause);

  const said = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "" && !HEADLINE.test(line));

  return said ?? text;
}

const HEADLINE = /^(?:Transform failed with \d+ errors?:|An error happened during full reload)$/u;
