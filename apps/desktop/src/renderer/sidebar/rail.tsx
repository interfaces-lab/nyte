import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { layer } from "@nyte-ai/ui/styles/schema.stylex";
import { role, shadow } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { motion } from "motion/react";
import { useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { shell, sidebar } from "../theme/schema.stylex.ts";

const OMEGA = (2 * Math.PI) / 0.18;
const FLOAT_SPRING = { type: "spring", stiffness: OMEGA ** 2, damping: 2 * OMEGA } as const;
const FLOAT_CLEARANCE = 12;

const SIDEBAR_RESIZE_SECONDS = 0.4;

const styles = create({
  rail: (width: number) => ({
    position: "absolute",
    insetBlock: 0,
    insetInlineStart: 0,
    display: "flex",
    flexDirection: "column",
    width,
    minHeight: 0,
    containerType: "inline-size",
    containerName: "nyte-sidebar",
  }),
  hidden: {
    visibility: "hidden",
    transitionProperty: "visibility",
    transitionDuration: "0s",
    transitionDelay: sidebar.resizeDuration,
  },
  floating: {
    zIndex: layer.chrome,
    insetBlock: `0 ${shell.cardInset}`,
    insetInlineStart: shell.cardInset,
    overflow: "clip",
    borderRadius: shell.cardRadius,
    backgroundColor: role.bgChrome,
    "--nyte-hairline-elevation": shadow.shadowXl,
    pointerEvents: "auto",
  },
});

/**
 * Docked while `open`, where it stays put as the card slides over it; otherwise floats over the
 * content while the pointer is at the window's leading edge.
 */
export function SidebarRail({
  open,
  width,
  children,
}: {
  readonly open: boolean;
  readonly width: number;
  readonly children: ReactNode;
}): ReactElement {
  const rail = useRef<HTMLElement>(null);
  const [float, setFloat] = useState<"in" | "out">();

  if (open && float !== undefined) setFloat(undefined);

  const state = open ? "open" : float === undefined ? "hidden" : "floating";

  useMountEffect(() => {
    const root = document.documentElement;

    const follow = (event: PointerEvent): void => {
      const element = rail.current;
      if (element === null || element.dataset.state === "open") return;

      const near =
        event.clientX < 8 ||
        (element.dataset.state === "floating" &&
          event.type === "pointermove" &&
          (event.clientX < element.offsetLeft + element.offsetWidth + 24 ||
            (event.target instanceof Element &&
              event.target.closest("[data-base-ui-portal]") !== null)));

      setFloat((current) => (near ? "in" : current === undefined ? undefined : "out"));
    };

    window.addEventListener("pointermove", follow);
    root.addEventListener("pointerleave", follow);

    return () => {
      window.removeEventListener("pointermove", follow);
      root.removeEventListener("pointerleave", follow);
    };
  });

  return (
    <motion.aside
      ref={rail}
      data-state={state}
      aria-hidden={state === "hidden"}
      inert={state === "hidden" ? true : undefined}
      {...props(
        styles.rail(width),
        state === "hidden" && styles.hidden,
        state === "floating" && [hairline.floatingRing, styles.floating],
      )}
      initial={false}
      animate={{ x: open || float === "in" ? 0 : -(width + FLOAT_CLEARANCE) }}
      transition={
        float === undefined
          ? { duration: 0, delay: open ? 0 : SIDEBAR_RESIZE_SECONDS }
          : { ...FLOAT_SPRING, delay: float === "out" ? 0.12 : 0 }
      }
      onAnimationComplete={() => {
        if (float === "out") setFloat(undefined);
      }}
    >
      {children}
    </motion.aside>
  );
}
