import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { sidebar } from "../theme/schema.stylex.ts";
import { workbench } from "./tokens.stylex.ts";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Type } from "typebox";
import { persisted, usePersisted } from "../lib/persisted.ts";
import { ResizeHandle } from "@nyte-ai/ui/resizable";
import type { ResizeStep } from "@nyte-ai/ui/resizable";

const WIDTH_DEFAULT = 200;

const WIDTH_MIN = 160;

const WIDTH_MAX = 560;

const WIDTH_STEP = 8;

const MAIN_WIDTH_MIN = 240;

const WIDTH_VARIABLE = "--nyte-workbench-file-list-width";

function clampWidth(width: number, max: number): number {
  return Math.min(max, Math.max(WIDTH_MIN, Math.round(width)));
}

function applyWidth(width: number): void {
  document.documentElement.style.setProperty(WIDTH_VARIABLE, `${String(width)}px`);
}

export const sidePanelWidth = persisted(
  "nyte.desktop.workbench-rail-width.v1",
  Type.Number({ minimum: WIDTH_MIN, maximum: WIDTH_MAX }),
  WIDTH_DEFAULT,
);

applyWidth(sidePanelWidth.get());

function setWidth(next: number): void {
  if (next === sidePanelWidth.get()) return;
  applyWidth(next);
  sidePanelWidth.set(next);
}

const styles = create({
  seat: {
    order: 1,
    position: "relative",
    display: "flex",
    flexDirection: "column",
    width: workbench.fileListWidth,
    maxWidth: `calc(100% - ${String(MAIN_WIDTH_MIN)}px)`,
    flexShrink: 0,
    minHeight: 0,
    borderInlineStartWidth: 1,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: role.strokeQuaternary,
  },
  sash: {
    insetBlock: 0,
    insetInlineStart: 0,
    width: sidebar.handleWidth,
    "::after": { insetInlineStart: 0 },
  },
  seatStart: {
    order: -1,
    borderInlineStartWidth: 0,
    borderInlineEndWidth: 1,
    borderInlineEndStyle: "solid",
    borderInlineEndColor: role.strokeQuaternary,
  },
  sashStart: {
    insetInlineStart: "auto",
    insetInlineEnd: 0,
    "::after": { insetInlineStart: "auto", insetInlineEnd: 0 },
  },
});

/**
 * A resizable panel at the `side` of its row, such as a file list or visit history. Every side
 * panel shares one saved width, and the panel always leaves room for the row's main content.
 */
export function SidePanel({
  side = "end",
  children,
}: {
  readonly side?: "start" | "end";
  readonly children: ReactNode;
}): ReactElement {
  const current = usePersisted(sidePanelWidth);
  const seatRef = useRef<HTMLDivElement>(null);
  const [max, setMax] = useState(WIDTH_MAX);
  const drag = useRef<{ readonly from: number; next: number } | undefined>(undefined);
  const growth = side === "end" ? -1 : 1;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- measures the row before paint and observes its size
  useLayoutEffect(() => {
    const row = seatRef.current?.parentElement;

    if (row === undefined || row === null) return;

    const sync = (): void =>
      setMax(Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, row.clientWidth - MAIN_WIDTH_MIN)));

    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(row);

    return () => observer.disconnect();
  }, []);

  const step = (input: ResizeStep): void => {
    const next =
      input.kind === "start"
        ? WIDTH_MIN
        : input.kind === "end"
          ? max
          : current + input.direction * growth * (input.large ? WIDTH_STEP * 4 : WIDTH_STEP);

    setWidth(clampWidth(next, max));
  };

  return (
    <div ref={seatRef} {...props(styles.seat, side === "start" && styles.seatStart)}>
      <ResizeHandle
        orientation="vertical"
        label="Resize side panel"
        value={{ now: current, min: WIDTH_MIN, max }}
        xstyle={[styles.sash, side === "start" && styles.sashStart]}
        onDragStart={() => {
          drag.current = { from: current, next: current };
        }}
        onDrag={(delta) => {
          const resize = drag.current;

          if (resize === undefined) return;
          resize.next = clampWidth(resize.from + delta * growth, max);
          seatRef.current?.style.setProperty("width", `${String(resize.next)}px`);
        }}
        onDragEnd={(commit) => {
          const resize = drag.current;

          drag.current = undefined;

          if (resize !== undefined && commit) setWidth(resize.next);
          seatRef.current?.style.removeProperty("width");
        }}
        onStep={step}
      />
      {children}
    </div>
  );
}
