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

export const SPLASH_AT_LEAST_MS = 300;

export const GIVE_UP_MS = 3000;

export type SplashState = "hold" | "shown" | "leaving" | "gone";

export interface RevealGate {
  hold(): () => void;
  booted(): void;
  dispose(): void;
}

export interface RevealGateOptions {
  readonly show: () => void;
  readonly splash: (state: SplashState) => void;
  readonly splashedAt?: number | undefined;
  readonly fadeMs?: number;
  readonly now?: () => number;
  readonly nextFrame?: (run: () => void) => () => void;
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

export function pageRevealGate(): RevealGate {
  performance.mark(REVEAL_GATE_MARK);

  return createRevealGate({
    show: () => getShellBridge().windowReady(),
    splash: setSplash,
    splashedAt: carriedSplashAt(document.documentElement),
    fadeMs: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : SPLASH_FADE_MS,
  });
}

const RevealContext = createContext<RevealGate | undefined>(undefined);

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

export function useRevealHold(pending: boolean): void {
  const gate = use(RevealContext);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the native window's reveal in step with what this commit drew, before it paints
  useLayoutEffect(() => (pending && gate !== undefined ? gate.hold() : undefined), [gate, pending]);
}
