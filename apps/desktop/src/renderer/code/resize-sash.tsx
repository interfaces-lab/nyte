import { layer, media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { useRef } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement } from "react";

export interface ResizeSashProps {
  readonly orientation: "vertical" | "horizontal";
  readonly label: string;
  readonly onStart?: () => number;
  readonly onDrag: (delta: number, startValue: number) => void;
  readonly xstyle?: StyleXStyles;
}

export function ResizeSash({
  orientation,
  label,
  onStart,
  onDrag,
  xstyle,
}: ResizeSashProps): ReactElement {
  const activeDrag = useRef<AbortController | null>(null);

  useMountEffect(() => () => {
    activeDrag.current?.abort();
    activeDrag.current = null;
  });

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    activeDrag.current?.abort();

    const controller = new AbortController();
    activeDrag.current = controller;

    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startValue = onStart?.() ?? 0;
    const startCoord = orientation === "vertical" ? event.clientX : event.clientY;

    try {
      handle.setPointerCapture(pointerId);
    } catch {
      void 0;
    }

    const finish = (): void => {
      if (activeDrag.current === controller) activeDrag.current = null;
      controller.abort();
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    };

    window.addEventListener(
      "pointermove",
      (moveEvent) => {
        const current = orientation === "vertical" ? moveEvent.clientX : moveEvent.clientY;

        onDrag(current - startCoord, startValue);
      },
      { signal: controller.signal },
    );
    window.addEventListener("pointerup", finish, { signal: controller.signal });
    window.addEventListener("pointercancel", finish, { signal: controller.signal });
    handle.addEventListener("lostpointercapture", finish, { signal: controller.signal });
  };

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      onPointerDown={handlePointerDown}
      {...props(
        styles.sash,
        orientation === "vertical" ? styles.vertical : styles.horizontal,
        xstyle,
      )}
    />
  );
}

const styles = create({
  sash: {
    position: "relative",
    zIndex: layer.sash,
    flexShrink: 0,
    backgroundColor: { default: "transparent", ":hover": { [media.hover]: role.strokeTertiary } },
    WebkitAppRegion: "no-drag",
  },
  vertical: {
    width: space.s1,
    cursor: "col-resize",
  },
  horizontal: {
    height: space.s1,
    cursor: "row-resize",
  },
});
