import { ResizeHandle } from "@nyte-ai/ui/resizable";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Type } from "typebox";
import { persisted } from "../lib/persisted.ts";
import { useWindowActive } from "../lib/window-active.ts";
import { titlebarStyles } from "../chrome/titlebar.stylex.ts";
import { SidebarHead } from "../chrome/titlebar.tsx";
import { sidebar } from "../theme/schema.stylex.ts";

const SIDEBAR_MIN = 250;
const SIDEBAR_MAX = 420;
const SIDEBAR_DEFAULT = 250;
const SIDEBAR_STEP = 16;

const sidebarWidth = persisted("nyte.code.sidebar-width.v1", Type.Number(), SIDEBAR_DEFAULT);

function clampSidebar(width: number): number {
  return Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(width)));
}

export function Sidebar({
  open,
  head,
  children,
}: {
  readonly open: boolean;
  readonly head: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const [width, setShownWidth] = useState(() => clampSidebar(sidebarWidth.get()));
  const setWidth = (next: number): void => {
    setShownWidth(next);
    sidebarWidth.set(next);
  };
  const [drag, setDrag] = useState<number | undefined>();
  const shown = drag ?? width;
  const active = useWindowActive();

  return (
    <div
      {...props(
        styles.seat,
        open ? styles.sized(shown) : styles.seatHidden,
        drag !== undefined && styles.seatDragging,
        !active && titlebarStyles.windowInactive,
      )}
    >
      <div {...props(styles.clip)}>
        <aside
          aria-label="Explorer"
          inert={open ? undefined : true}
          {...props(styles.sidebar, styles.sized(shown), !open && styles.sidebarHidden)}
        >
          <SidebarHead open={open} width={shown}>
            {head}
          </SidebarHead>
          {children}
        </aside>
      </div>

      {open && (
        <ResizeHandle
          orientation="vertical"
          label="Resize sidebar"
          rule="none"
          value={{ now: shown, min: SIDEBAR_MIN, max: SIDEBAR_MAX }}
          xstyle={styles.sash}
          onDrag={(delta) => setDrag(clampSidebar(width + delta))}
          onDragEnd={(commit, delta) => {
            setDrag(undefined);

            if (commit) setWidth(clampSidebar(width + delta));
          }}
          onStep={(step) =>
            setWidth(
              step.kind === "start"
                ? SIDEBAR_MIN
                : step.kind === "end"
                  ? SIDEBAR_MAX
                  : clampSidebar(width + step.direction * SIDEBAR_STEP * (step.large ? 4 : 1)),
            )
          }
          onReset={() => setWidth(SIDEBAR_DEFAULT)}
        />
      )}
    </div>
  );
}

const styles = create({
  seat: {
    position: "relative",
    flexShrink: 0,
    transitionProperty: "width",
    transitionDuration: sidebar.resizeDuration,
    transitionTimingFunction: sidebar.resizeEasing,
  },
  seatDragging: { transitionDuration: "0s" },
  seatHidden: { width: 0, pointerEvents: "none" },
  clip: {
    position: "absolute",
    inset: 0,
    overflow: "clip",
  },
  sidebar: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    userSelect: "none",
  },
  sidebarHidden: {
    visibility: "hidden",
    transitionProperty: "visibility",
    transitionDuration: "0s",
    transitionDelay: sidebar.resizeDuration,
  },
  sized: (width: number) => ({ width }),
  sash: {
    insetBlock: 0,
    insetInlineEnd: `calc(${sidebar.handleWidth} / -2)`,
    width: sidebar.handleWidth,
  },
});
