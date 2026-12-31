import type { Connection } from "@nyte-ai/sdk/connect";
import { radius } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useShellValue } from "../lib/shell-value.ts";
import { useRevealHold } from "../lib/window-reveal.tsx";
import { shell } from "../theme/schema.stylex.ts";
import { Onboarding } from "./onboarding.tsx";
import type { Slot } from "./page.tsx";

type Showing = "app" | "steps" | "preview" | "opening";

const LIGHT = 14;

const LIGHT_PITCH = 23;

/**
 * Nyte's window, with onboarding over it until onboarding is done. The app itself loads underneath
 * the whole time. On the look page it shows, scaled into the preview's place, so the preview is the
 * app as it will open; Open Nyte grows it back to the whole window. The preview draws the window's
 * buttons as macOS draws them in a window that isn't in front.
 */
export function FirstRun({
  connection,
  children,
}: {
  readonly connection: Connection;
  readonly children: (paused: boolean) => ReactNode;
}): ReactElement {
  const bridge = getShellBridge();
  const general = useShellValue(
    () => bridge.getGeneralSettings(),
    (listener) => bridge.onGeneralSettingsChange(listener),
  );
  const [slot, setSlot] = useState<Slot>();
  const [opening, setOpening] = useState(false);
  const [finishedFor, setFinishedFor] = useState<object>();
  const owed = general?.onboarded === false && general !== finishedFor;
  const showing: Showing = !owed
    ? "app"
    : opening
      ? "opening"
      : slot === undefined
        ? "steps"
        : "preview";

  useRevealHold(general === undefined);

  const finish = (): void => {
    setFinishedFor(general);
    setOpening(false);
    setSlot(undefined);
    void bridge.setGeneralSettings({ onboarded: true });
  };
  const open = (): void => {
    if (slot === undefined || matchMedia("(prefers-reduced-motion: reduce)").matches) finish();
    else setOpening(true);
  };
  const scale = slot === undefined ? 1 : slot.width / window.innerWidth;

  return (
    <>
      <div
        inert={owed}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && opening) finish();
        }}
        {...props(
          styles.stage,
          showing === "steps" && styles.hidden,
          showing === "preview" && slot !== undefined && styles.placed(slot.x, slot.y, scale),
          (showing === "preview" || showing === "opening") && styles.raised,
          showing === "opening" && styles.growing,
        )}
      >
        {children(owed)}
        {showing === "preview" && (
          <span aria-hidden {...props(styles.lights)}>
            <span {...props(styles.light)} />
            <span {...props(styles.light)} />
            <span {...props(styles.light)} />
          </span>
        )}
      </div>
      {owed && (
        <Onboarding
          connection={connection}
          opening={opening}
          onSlot={setSlot}
          onOpen={open}
          onSkip={finish}
        />
      )}
    </>
  );
}

const styles = create({
  stage: {
    position: "fixed",
    inset: 0,
    transformOrigin: "0 0",
  },
  hidden: { visibility: "hidden" },
  placed: (x: number, y: number, scale: number) => ({
    overflow: "clip",
    // oxlint-disable-next-line nyte-design/radius-scale -- the preview is drawn scaled, so its corner is divided by the scale to land on radius.card
    borderRadius: `calc(${radius.card} / ${String(scale)})`,
    transform: `translate(${String(x)}px, ${String(y)}px) scale(${String(scale)})`,
    pointerEvents: "none",
  }),
  raised: { zIndex: 1 },
  growing: {
    transform: "none",
    transitionProperty: "transform, border-radius",
    transitionDuration: "480ms",
    transitionTimingFunction: motion.easeInOutStrong,
  },
  lights: {
    position: "absolute",
    insetInlineStart: `calc(round(down, (${shell.headerHeight} - ${String(LIGHT)}px) / 2, 1px) + 1px)`,
    insetBlockStart: `round((${shell.headerHeight} - ${String(LIGHT)}px) / 2, 1px)`,
    display: "flex",
    gap: `${String(LIGHT_PITCH - LIGHT)}px`,
    pointerEvents: "none",
  },
  light: {
    width: `${String(LIGHT)}px`,
    height: `${String(LIGHT)}px`,
    borderRadius: radius.pill,
    backgroundColor: role.fillTertiary,
    boxShadow: `inset 0.5px 0 ${role.strokeSecondary}, inset -0.5px 0 ${role.strokeSecondary}`,
  },
});
