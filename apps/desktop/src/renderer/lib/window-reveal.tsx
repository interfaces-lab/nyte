import { createContext, use, useLayoutEffect } from "react";
import type { ReactElement, ReactNode } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import {
  SPLASH_AFTER_MS,
  SPLASH_ATTRIBUTE,
  SPLASH_CONTINUE_ATTRIBUTE,
  SPLASH_FADE_MS,
} from "../../shared/splash.ts";
import { getShellBridge } from "./shell-bridge.ts";

/** How long the splash stays once it has shown, so it can't blink. */
export const SPLASH_AT_LEAST_MS = 300;

/**
 * How long the splash waits for what the window opens on before it hands over anyway. A server
 * that can't answer then shows the app's own message about it, not the splash for ever.
 */
export const GIVE_UP_MS = 3000;

/**
 * The splash's state on `<html data-splash>`, as `SPLASH_ATTRIBUTE` describes it. `"gone"`
 * removes the attribute.
 */
export type SplashState = "hold" | "shown" | "leaving" | "gone";

/**
 * Decides when a window shows, and what it shows first. The parts that load from the server hold
 * the gate while they load. When the last hold lets go within `SPLASH_AFTER_MS`, the window shows
 * the app a frame later and never shows the splash. Otherwise the splash shows at
 * `SPLASH_AFTER_MS`, and hands over to the app once the parts have loaded and the splash has been
 * up for `SPLASH_AT_LEAST_MS`, or once `GIVE_UP_MS` has passed.
 *
 * Nothing shows before React's first commit, so the first messages main sends the window reach a
 * mounted app. When that commit hasn't come by `GIVE_UP_MS`, the splash shows rather than an empty
 * window.
 */
export interface RevealGate {
  /** Holds the reveal until the answered function is called. Once the app is shown, it does nothing. */
  hold(): () => void;
  /** React has committed the window's first tree, and its parts have taken their holds. */
  booted(): void;
  /**
   * Stops every timer and frame the gate waits on, for a window torn down before it was shown.
   * A `booted` after it starts them again, as StrictMode's second mount does.
   */
  dispose(): void;
}

/** What {@linkcode createRevealGate} drives, and the clocks it waits on, which tests replace. */
export interface RevealGateOptions {
  /** Asks for the window to be shown: with the app, or with the splash up. */
  readonly show: () => void;
  /** Sets the splash's state. */
  readonly splash: (state: SplashState) => void;
  /**
   * When the page before this one showed the splash, on `now`'s clock, for a page that carried
   * the splash on, so the window already shows it.
   */
  readonly splashedAt?: number | undefined;
  /** How long `"leaving"` lasts before `"gone"`: the fade, or none with reduced motion. */
  readonly fadeMs?: number;
  /** The clock in milliseconds. `performance.now` by default. */
  readonly now?: () => number;
  /** Runs `run` on the next frame and answers a function that cancels it. `requestAnimationFrame` by default. */
  readonly nextFrame?: (run: () => void) => () => void;
  /** Runs `run` after `ms` and answers a function that cancels it. `setTimeout` by default. */
  readonly wait?: (run: () => void, ms: number) => () => void;
}

function waitWithTimer(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);

  return () => clearTimeout(timer);
}

function waitForFrame(run: () => void): () => void {
  const frame = requestAnimationFrame(run);

  return () => cancelAnimationFrame(frame);
}

const STILL = (): void => undefined;

/**
 * A {@linkcode RevealGate} whose timers start at once. A carried-on splash (`splashedAt`) counts
 * its `SPLASH_AT_LEAST_MS` from when the earlier page showed it.
 */
export function createRevealGate({
  show,
  splash,
  splashedAt: carriedAt,
  fadeMs = 0,
  now = () => performance.now(),
  nextFrame = waitForFrame,
  wait = waitWithTimer,
}: RevealGateOptions): RevealGate {
  const startedAt = now();
  const splashing = carriedAt !== undefined;
  let holds = 0;
  let phase: "hidden" | "splash" | "done" = splashing ? "splash" : "hidden";
  let splashedAt = carriedAt ?? startedAt;
  let booted = false;
  let shown = false;
  let gaveUp = false;
  let stopSplash = STILL;
  let stopGivingUp = STILL;
  let stopFrame: (() => void) | undefined;
  let stopHanding: (() => void) | undefined;

  const loading = (): boolean => holds > 0 && !gaveUp;

  const stop = (): void => {
    stopSplash();
    stopGivingUp();
    stopFrame?.();
    stopHanding?.();
    stopSplash = STILL;
    stopGivingUp = STILL;
    stopFrame = undefined;
    stopHanding = undefined;
  };

  const enterSplash = (): void => {
    if (phase !== "splash" || shown || (!booted && !gaveUp)) return;
    shown = true;
    if (!splashing) {
      splashedAt = now();
      splash("shown");
    }
    show();
  };

  const handOver = (): void => {
    if (phase !== "splash" || stopHanding !== undefined || !shown) return;
    stopHanding = wait(
      () => {
        stopHanding = undefined;
        if (loading()) return;
        phase = "done";
        stop();
        splash("leaving");
        stopHanding = wait(() => {
          stopHanding = undefined;
          splash("gone");
        }, fadeMs);
      },
      Math.max(0, splashedAt + SPLASH_AT_LEAST_MS - now()),
    );
  };

  const settle = (): void => {
    if (!booted || loading()) return;
    if (phase === "splash") {
      handOver();

      return;
    }
    if (phase !== "hidden" || stopFrame !== undefined) return;
    stopFrame = nextFrame(() => {
      stopFrame = undefined;
      if (phase === "splash") {
        settle();

        return;
      }
      if (phase !== "hidden" || loading()) return;
      phase = "done";
      stop();
      shown = true;
      splash("gone");
      show();
    });
  };

  const showSplash = (): void => {
    if (phase !== "hidden") return;
    phase = "splash";
    enterSplash();
  };

  const giveUp = (): void => {
    gaveUp = true;
    showSplash();
    enterSplash();
    settle();
  };

  const start = (): void => {
    if (phase === "done") return;
    const since = now() - startedAt;

    stopSplash = wait(showSplash, Math.max(0, SPLASH_AFTER_MS - since));
    stopGivingUp = wait(giveUp, Math.max(0, GIVE_UP_MS - since));
  };

  start();

  return {
    hold() {
      if (phase === "done") return STILL;
      holds += 1;
      let held = true;

      return () => {
        if (!held) return;
        held = false;
        holds -= 1;
        settle();
      };
    },
    booted() {
      if (booted) return;
      booted = true;
      if (stopGivingUp === STILL) start();
      enterSplash();
      settle();
    },
    dispose() {
      booted = false;
      stop();
    },
  };
}

/** Marks when a page's gate starts, the moment its wait for the splash counts from. */
export const REVEAL_GATE_MARK = "nyte:reveal-gate";

function setSplash(state: SplashState): void {
  const root = document.documentElement;

  if (state === "gone") {
    root.removeAttribute(SPLASH_ATTRIBUTE);
    root.removeAttribute(SPLASH_CONTINUE_ATTRIBUTE);
  } else {
    root.setAttribute(SPLASH_ATTRIBUTE, state);
  }
}

function carriedSplashAt(root: HTMLElement): number | undefined {
  if (root.getAttribute(SPLASH_ATTRIBUTE) !== "shown") return undefined;
  const since = Number(root.getAttribute(SPLASH_CONTINUE_ATTRIBUTE));

  return since > 0 ? performance.now() - Math.max(0, Date.now() - since) : performance.now();
}

/** The gate of this page's window: it asks the shell to show the window, and keeps the splash on `<html>`. */
export function pageRevealGate(): RevealGate {
  performance.mark(REVEAL_GATE_MARK);

  return createRevealGate({
    show: () => getShellBridge().windowReady(),
    splash: setSplash,
    splashedAt: carriedSplashAt(document.documentElement),
    fadeMs: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : SPLASH_FADE_MS,
  });
}

/** Takes the splash down at once, for a page that is no window of the app's. */
export function dropSplash(): void {
  setSplash("gone");
}

const RevealContext = createContext<RevealGate | undefined>(undefined);

/**
 * Gives the parts below the window's gate, tells it once React's first commit is in, and stops it
 * when the window's tree is torn down.
 */
export function WindowReveal({
  gate,
  children,
}: {
  readonly gate: RevealGate;
  readonly children: ReactNode;
}): ReactElement {
  useMountEffect(() => {
    gate.booted();

    return () => gate.dispose();
  });

  return <RevealContext value={gate}>{children}</RevealContext>;
}

/** Holds the window's reveal while `pending`: a part the window opens on is still loading. */
export function useRevealHold(pending: boolean): void {
  const gate = use(RevealContext);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the native window's reveal in step with what this commit drew, before it paints
  useLayoutEffect(() => (pending && gate !== undefined ? gate.hold() : undefined), [gate, pending]);
}
