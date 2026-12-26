import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { FULL, INK, NEW, shadowAt } from "./moon.ts";
import { useServerUpdate } from "./server-update.ts";

const WANE_MS = 620;
const DARK_MS = 520;
const WAX_MS = 760;
const FADE_MS = 200;
const FIRST_SLICE = 0.25;
const PAUSED = 0.66;

const BELOW_TOASTS = 74;

const styles = create({
  night: {
    position: "fixed",
    inset: 0,
    zIndex: BELOW_TOASTS,
    pointerEvents: "none",
    width: "100%",
    height: "100%",
  },
});

type Stage =
  | { readonly kind: "pausing"; readonly share: number }
  | { readonly kind: "off" }
  | { readonly kind: "back" };

interface Sky {
  show(stage: Stage): void;
  stop(): void;
}

const ease = (at: number): number => (at < 0.5 ? 4 * at ** 3 : 1 - (2 - 2 * at) ** 3 / 2);

function openSky(night: HTMLCanvasElement, done: () => void): Sky {
  const paper = night.getContext("2d");
  const width = window.innerWidth;
  const height = window.innerHeight;
  const ratio = window.devicePixelRatio;
  const ink = INK[document.documentElement.dataset["displayMode"] === "dark" ? "dark" : "light"];
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let phase = FULL;
  let frame = 0;
  let dark = false;
  let returning = false;

  if (paper === null) {
    return { show: ({ kind }) => kind === "back" && done(), stop: () => undefined };
  }
  night.width = Math.max(1, Math.round(width * ratio));
  night.height = Math.max(1, Math.round(height * ratio));
  paper.scale(ratio, ratio);
  paper.fillStyle = ink.shadow;
  paper.strokeStyle = ink.edge;

  const draw = (at: number): void => {
    phase = at;
    const shadow = shadowAt(phase, width, height);

    paper.clearRect(0, 0, width, height);
    if (shadow === undefined) return;
    paper.beginPath();
    paper.arc(shadow.x, shadow.y, shadow.radius, 0, 2 * Math.PI);
    paper.fill();
    paper.stroke();
  };

  const run = (ms: number, paint: (progress: number) => void, then?: () => void): void => {
    cancelAnimationFrame(frame);
    let began: number | undefined;

    const next = (now: number): void => {
      began ??= now;
      const progress = Math.min(1, (now - began) / ms);

      paint(progress);
      if (progress < 1) frame = requestAnimationFrame(next);
      else then?.();
    };

    frame = requestAnimationFrame(next);
  };

  const travel = (to: number, ms: number, then?: () => void): void => {
    const from = phase;

    run(ms, (progress) => draw(from + (to - from) * ease(progress)), then);
  };

  const fade = (to: 0 | 1, then?: () => void): void => {
    const from = Number(night.style.opacity);

    run(
      FADE_MS,
      (progress) => {
        night.style.opacity = String(from + (to - from) * progress);
      },
      then,
    );
  };

  const wax = (): void => {
    phase = 0;
    travel(FULL, WAX_MS, done);
  };

  if (still) {
    draw(NEW);
    night.style.opacity = "0";
  }

  return {
    show(stage) {
      if (still) {
        if (stage.kind === "off") fade(1);
        else if (stage.kind === "back") fade(0, done);

        return;
      }

      if (stage.kind === "pausing") {
        travel(FULL * (1 + FIRST_SLICE + (PAUSED - FIRST_SLICE) * stage.share), WANE_MS);

        return;
      }
      returning = stage.kind === "back";

      if (dark) {
        if (returning) wax();

        return;
      }
      travel(NEW, DARK_MS, () => {
        dark = true;
        if (returning) wax();
      });
    },
    stop: () => cancelAnimationFrame(frame),
  };
}

function Night({
  stage,
  onDone,
}: {
  readonly stage: Stage;
  readonly onDone: () => void;
}): ReactElement {
  const night = useRef<HTMLCanvasElement>(null);
  const sky = useRef<Sky>(undefined);
  const share = stage.kind === "pausing" ? stage.share : undefined;

  useMountEffect(() => {
    const hide = (): void => {
      if (document.hidden) onDone();
    };

    document.addEventListener("visibilitychange", hide);

    return () => {
      document.removeEventListener("visibilitychange", hide);
      sky.current?.stop();
      sky.current = undefined;
    };
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- The moon is drawn on a canvas outside React, and it moves when the restart does.
  useEffect(() => {
    if (night.current === null) return;
    sky.current ??= openSky(night.current, onDone);
    sky.current.show(
      share === undefined
        ? { kind: stage.kind === "back" ? "back" : "off" }
        : { kind: "pausing", share },
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a new stage moves the moon
  }, [stage.kind, share]);

  return (
    <canvas ref={night} aria-hidden="true" data-moon-phase={stage.kind} {...props(styles.night)} />
  );
}

export function MoonPhase({
  connection,
  running,
}: {
  readonly connection: Connection;
  readonly running: number;
}): ReactElement | null {
  const restarting = useServerUpdate()?.kind === "restarting";
  const open = useConnectionState(connection, (state) => state.kind === "open");
  const [night, setNight] = useState<{ readonly most: number; readonly left: boolean }>();

  if (restarting && night === undefined && !document.hidden) {
    setNight({ most: running, left: false });
  }
  if (night !== undefined && restarting && !open && !night.left) setNight({ ...night, left: true });
  if (night === undefined) return null;
  const paused = night.most === 0 ? 1 : Math.max(0, 1 - running / night.most);

  return (
    <Night
      stage={
        !restarting
          ? { kind: "back" }
          : night.left
            ? { kind: "off" }
            : { kind: "pausing", share: paused }
      }
      onDone={() => setNight(undefined)}
    />
  );
}
