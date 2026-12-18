// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { trackResources } from "../../../test/resource-balance.ts";
import {
  SPLASH_AFTER_MS,
  SPLASH_ATTRIBUTE,
  SPLASH_CONTINUE_ATTRIBUTE,
  SPLASH_HEAD,
} from "../../shared/splash.ts";
import {
  createRevealGate,
  GIVE_UP_MS,
  pageRevealGate,
  SPLASH_AT_LEAST_MS,
  useRevealHold,
  WindowReveal,
} from "./window-reveal.tsx";
import type { RevealGate, SplashState } from "./window-reveal.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const FADE_MS = 150;

interface Harness {
  readonly gate: RevealGate;
  readonly seen: readonly string[];
  readonly frame: () => void;
  readonly advance: (ms: number) => void;
}

function harness(splashedAt?: number): Harness {
  const seen: string[] = [];
  const frames: (() => void)[] = [];
  let clock = 0;
  let timers: { at: number; run: () => void }[] = [];
  const gate = createRevealGate({
    show: () => seen.push("show"),
    splash: (state: SplashState) => seen.push(state),
    splashedAt,
    fadeMs: FADE_MS,
    now: () => clock,
    nextFrame: (run) => {
      frames.push(run);

      return () => {
        frames.splice(frames.indexOf(run), 1);
      };
    },
    wait: (run, ms) => {
      const timer = { at: clock + ms, run };

      timers.push(timer);

      return () => {
        timers = timers.filter((one) => one !== timer);
      };
    },
  });

  return {
    gate,
    seen,
    frame: () => {
      for (const run of frames.splice(0)) run();
    },
    advance: (ms) => {
      const until = clock + ms;

      for (;;) {
        const next = timers.toSorted((a, b) => a.at - b.at)[0];

        if (next === undefined || next.at > until) break;
        timers = timers.filter((one) => one !== next);
        clock = next.at;
        next.run();
      }
      clock = until;
    },
  };
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  document.body.innerHTML = "";
  history.replaceState(null, "", "/");
  document.documentElement.removeAttribute(SPLASH_ATTRIBUTE);
  document.documentElement.removeAttribute(SPLASH_CONTINUE_ATTRIBUTE);
  document.documentElement.removeAttribute("style");
});

test("a window whose parts load inside the threshold shows the app a frame later, and never the splash", () => {
  const { gate, seen, frame, advance } = harness();
  const feeds = gate.hold();

  gate.booted();
  advance(SPLASH_AFTER_MS - 60);
  feeds();
  expect(seen).toEqual([]);

  frame();
  expect(seen).toEqual(["gone", "show"]);

  advance(GIVE_UP_MS);
  gate.hold()();
  frame();
  expect(seen).toEqual(["gone", "show"]);
});

test("past the threshold the window shows the splash, and hands over no sooner than it has been up a while", () => {
  const { gate, seen, frame, advance } = harness();
  const feeds = gate.hold();

  gate.booted();
  advance(SPLASH_AFTER_MS);
  expect(seen).toEqual(["shown", "show"]);

  advance(100);
  feeds();
  frame();
  advance(SPLASH_AT_LEAST_MS - 101);
  expect(seen).toEqual(["shown", "show"]);

  advance(1);
  expect(seen).toEqual(["shown", "show", "leaving"]);
  advance(FADE_MS);
  expect(seen).toEqual(["shown", "show", "leaving", "gone"]);
});

test("a splash that has been up long enough hands over as soon as the parts load", () => {
  const { gate, seen, advance } = harness();
  const feeds = gate.hold();

  gate.booted();
  advance(SPLASH_AFTER_MS + SPLASH_AT_LEAST_MS + 200);
  feeds();
  advance(0);
  expect(seen).toEqual(["shown", "show", "leaving"]);
});

test("the window shows nothing before React's first commit, until it gives up on it and shows the splash", () => {
  const { gate, seen, advance } = harness();
  const feeds = gate.hold();

  advance(SPLASH_AFTER_MS + 100);
  expect(seen).toEqual([]);

  gate.booted();
  expect(seen).toEqual(["shown", "show"]);

  feeds();
  advance(SPLASH_AT_LEAST_MS);
  expect(seen).toEqual(["shown", "show", "leaving"]);
});

test("a part that never loads keeps the splash up only until the window gives up on it", () => {
  const { gate, seen, advance } = harness();

  gate.hold();
  gate.booted();
  advance(GIVE_UP_MS - 1);
  expect(seen).toEqual(["shown", "show"]);

  advance(1);
  expect(seen).toEqual(["shown", "show", "leaving"]);
});

test("a page whose React never commits shows the splash once the window gives up on it", () => {
  const { gate, seen, advance } = harness();

  gate.hold();
  advance(GIVE_UP_MS - 1);
  expect(seen).toEqual([]);

  advance(1);
  expect(seen).toEqual(["shown", "show"]);
});

test("a page that carried the splash on asks to be shown at its first commit and hands over once loaded", () => {
  const { gate, seen, advance } = harness(-SPLASH_AT_LEAST_MS);
  const feeds = gate.hold();

  gate.booted();
  expect(seen).toEqual(["show"]);

  feeds();
  advance(0);
  expect(seen).toEqual(["show", "leaving"]);
});

function Part({ pending }: { readonly pending: boolean }): ReactElement {
  useRevealHold(pending);

  return <p>{pending ? "loading" : "ready"}</p>;
}

function Window({ loaded }: { readonly loaded: boolean }): ReactElement {
  return (
    <>
      <Part pending={false} />
      {loaded ? <Part key="drawn" pending={false} /> : <Part pending />}
    </>
  );
}

test("parts hold the window from React's first commit until they have drawn", () => {
  const { gate, seen, frame } = harness();
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (loaded: boolean): void =>
    act(() =>
      root.render(
        <WindowReveal gate={gate}>
          <Window loaded={loaded} />
        </WindowReveal>,
      ),
    );

  document.body.append(host);
  render(false);
  frame();
  expect(seen).toEqual([]);

  render(true);
  expect(host.textContent).toBe("readyready");
  frame();
  expect(seen).toEqual(["gone", "show"]);

  act(() => root.unmount());
});

test("a page that carried the splash on keeps it up until it has been up a while since the page before showed it", () => {
  const { gate, seen, advance } = harness(-20);
  const feeds = gate.hold();

  gate.booted();
  feeds();
  advance(SPLASH_AT_LEAST_MS - 21);
  expect(seen).toEqual(["show"]);

  advance(1);
  expect(seen).toEqual(["show", "leaving"]);
});

test("a window's page takes the carried splash's start from the starting page before it", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  const root = document.documentElement;

  try {
    history.replaceState(null, "", `/#nyte-splash-since=${String(Date.now() - 20)}`);
    // oxlint-disable-next-line typescript/no-implied-eval, no-new-func -- runs the page's inline script as the page would
    new Function([...SPLASH_HEAD.matchAll(/<script>([\s\S]*?)<\/script>/gu)][0]?.[1] ?? "")();
    const gate = pageRevealGate();

    gate.hold()();
    gate.booted();
    await vi.advanceTimersByTimeAsync(SPLASH_AT_LEAST_MS - 21);
    expect(root.getAttribute(SPLASH_ATTRIBUTE)).toBe("shown");

    await vi.advanceTimersByTimeAsync(1);
    expect(root.getAttribute(SPLASH_ATTRIBUTE)).toBe("leaving");
  } finally {
    vi.useRealTimers();
  }
});

function Transcript({ ready }: { readonly ready: boolean }): ReactElement {
  useRevealHold(!ready);

  return <p>{ready ? "transcript" : "loading"}</p>;
}

function Layout({
  laidOut,
  ready,
}: {
  readonly laidOut: boolean;
  readonly ready: boolean;
}): ReactElement | null {
  useRevealHold(!laidOut);

  return laidOut ? <Transcript ready={ready} /> : null;
}

test("a part that mounts loading as the part above it lets go keeps the splash up until it loads", () => {
  const { gate, seen, advance } = harness();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = (laidOut: boolean, ready: boolean): void =>
    act(() =>
      root.render(
        <WindowReveal gate={gate}>
          <Layout laidOut={laidOut} ready={ready} />
        </WindowReveal>,
      ),
    );

  render(false, false);
  advance(SPLASH_AFTER_MS + SPLASH_AT_LEAST_MS);
  expect(seen).toEqual(["shown", "show"]);

  render(true, false);
  advance(500);
  expect(seen).toEqual(["shown", "show"]);

  render(true, true);
  advance(0);
  expect(seen).toEqual(["shown", "show", "leaving"]);
  act(() => root.unmount());
});

test("under StrictMode a part that is still loading keeps a carried splash up", () => {
  const { gate, seen, advance } = harness(-SPLASH_AT_LEAST_MS);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() =>
    root.render(
      <StrictMode>
        <WindowReveal gate={gate}>
          <Transcript ready={false} />
        </WindowReveal>
      </StrictMode>,
    ),
  );
  advance(GIVE_UP_MS - 1);
  expect(seen).toEqual(["show"]);

  act(() =>
    root.render(
      <StrictMode>
        <WindowReveal gate={gate}>
          <Transcript ready />
        </WindowReveal>
      </StrictMode>,
    ),
  );
  advance(0);
  expect(seen).toEqual(["show", "leaving"]);
  act(() => root.unmount());
});

test("a window that unmounts before it is shown leaves no timer or frame behind, and asks for nothing after", () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  const balance = trackResources();
  const seen: string[] = [];

  try {
    const gate = createRevealGate({
      show: () => seen.push("show"),
      splash: (state) => seen.push(state),
    });
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);

    act(() =>
      root.render(
        <WindowReveal gate={gate}>
          <Transcript ready={false} />
        </WindowReveal>,
      ),
    );
    act(() =>
      root.render(
        <WindowReveal gate={gate}>
          <Transcript ready />
        </WindowReveal>,
      ),
    );
    act(() => root.unmount());

    balance.expectBalanced();
    vi.advanceTimersByTime(GIVE_UP_MS * 2);
    expect(seen).toEqual([]);
  } finally {
    balance.restore();
    vi.useRealTimers();
  }
});

test("under StrictMode a window whose parts load shows the app", () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  const seen: string[] = [];

  try {
    const gate = createRevealGate({
      show: () => seen.push("show"),
      splash: (state) => seen.push(state),
    });
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);

    act(() =>
      root.render(
        <StrictMode>
          <WindowReveal gate={gate}>
            <Transcript ready />
          </WindowReveal>
        </StrictMode>,
      ),
    );
    vi.advanceTimersByTime(100);
    expect(seen).toEqual(["gone", "show"]);
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});
