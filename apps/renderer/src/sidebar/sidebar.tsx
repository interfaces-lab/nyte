import { create, props } from "@stylexjs/stylex";
import { motion, useMotionValue, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactElement, ReactNode } from "react";
import { floatingSurfaceStyles } from "@nyte-ai/ui/styles/floating-surface.stylex";
import { layer, media } from "@nyte-ai/ui/styles/schema.stylex";
import { motion as motionTokens, role, shadow } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { isDesktopShell } from "../lib/shell-bridge.ts";
import { shell, sidebar } from "../theme/schema.stylex.ts";
import {
  applySidebarWidth,
  attachSidebarWidth,
  clampSidebarWidth,
  SIDEBAR_WIDTH,
  useSidebarOpen,
  useSidebarWidth,
  windowSidebar,
} from "./window-sidebar.ts";

const FLOAT_OMEGA = (2 * Math.PI) / 0.18;

const FLOAT_SPRING = {
  type: "spring",
  stiffness: FLOAT_OMEGA ** 2,
  damping: 2 * FLOAT_OMEGA,
} as const;

const FLOAT_CLEARANCE = 12;

const styles = create({
  column: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    minWidth: 0,
    minHeight: 0,
    flexShrink: 0,
    containerType: "inline-size",
    containerName: "nyte-sidebar",
  },
  seat: {
    position: "relative",
    width: sidebar.width,
    minWidth: 0,
    minHeight: 0,
    flexShrink: 0,
    overflow: "clip",
    transitionProperty: "width",
    transitionDuration: sidebar.resizeDuration,
    transitionTimingFunction: sidebar.resizeEasing,
  },
  seatHidden: {
    width: 0,
    pointerEvents: "none",
    transitionDelay: sidebar.resizeDelay,
  },
  seatFloating: { overflow: "visible" },
  rail: {
    position: "absolute",
    insetBlock: 0,
    insetInlineEnd: 0,
    display: "flex",
    width: sidebar.width,
    minHeight: 0,
    visibility: "visible",
    translate: "none",
    transitionProperty: "translate, visibility",
    transitionDuration: `${sidebar.slideDuration}, calc(${sidebar.slideDuration} + ${sidebar.resizeDuration})`,
    transitionTimingFunction: sidebar.slideEasing,
  },
  railAway: { visibility: "hidden", translate: sidebar.slideOffset },
  railFloating: {
    position: "absolute",
    zIndex: layer.chrome,
    insetInlineEnd: "auto",
    overflow: "clip",
    backgroundColor: role.bgChrome,
    backdropFilter: "none",
    "--nyte-hairline-elevation": shadow.shadowXl,
    pointerEvents: "auto",
    transitionProperty: "visibility",
  },
  railFloatingCard: {
    insetBlock: `0 ${shell.cardInset}`,
    insetInlineStart: shell.cardInset,
    borderRadius: shell.cardRadius,
  },
  railFloatingEdge: {
    insetBlock: sidebar.floatInset,
    insetInlineStart: sidebar.floatInset,
    borderRadius: sidebar.floatRadius,
  },
  handle: {
    position: "fixed",
    zIndex: layer.sash,
    insetBlock: 0,
    insetInlineStart: `calc(${sidebar.width} - ${sidebar.handleWidth})`,
    width: sidebar.handleWidth,
    cursor: "col-resize",
    touchAction: "none",

    outlineStyle: "none",
    WebkitAppRegion: "no-drag",
    "::after": {
      content: '""',
      position: "absolute",
      insetBlock: 0,
      insetInlineEnd: 0,
      width: 1,
      backgroundColor: "transparent",
      transitionProperty: "background-color",
      transitionDuration: motionTokens.durationFast,
      transitionTimingFunction: motionTokens.easeOut,
    },
    ":hover::after": {
      backgroundColor: {
        [media.hover]: role.strokeTertiary,
      },
    },
    ":focus-visible::after": { backgroundColor: role.strokeSecondary },
  },
  handleCard: { position: "absolute", "::after": { insetBlock: `0 ${shell.cardInset}` } },
  handleEdge: { "::after": { backgroundColor: role.strokeQuaternary } },
  handleActive: { "::after": { backgroundColor: role.strokeSecondary } },
});

interface ResizeState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startWidth: number;
  nextWidth: number;
}

export interface SidebarProps {
  readonly children: ReactNode;
  readonly open?: boolean;
  readonly width?: number;
  readonly desktop?: boolean;
  readonly onWidthChange?: (width: number) => void;
}

export function SidebarColumn({ children }: { readonly children: ReactNode }): ReactElement {
  return <aside {...props(styles.column)}>{children}</aside>;
}

export function Sidebar({
  children,
  open,
  width,
  desktop,
  onWidthChange,
}: SidebarProps): ReactElement {
  const storedOpen = useSidebarOpen();
  const storedWidth = useSidebarWidth();
  const docked = open ?? storedOpen;
  const sidebarWidth = width === undefined ? storedWidth : clampSidebarWidth(width);
  const desktopCard = desktop ?? isDesktopShell();
  const rail = useRef<HTMLDivElement | null>(null);
  const reducedMotion = useReducedMotion();
  const floatX = useMotionValue(0);
  const [float, setFloat] = useState<"in" | "out">();

  if (docked && float !== undefined) setFloat(undefined);

  const presentation = docked ? "expanded" : float === undefined ? "collapsed" : "floating";
  const floating = presentation === "floating";
  const away = presentation === "collapsed";

  const commitWidth = (next: number): void => {
    const clamped = clampSidebarWidth(next);
    if (onWidthChange !== undefined) {
      applySidebarWidth(clamped);
      onWidthChange(clamped);
    } else {
      windowSidebar.setWidth(clamped);
    }
  };

  useMountEffect(() => {
    const root = document.documentElement;

    const follow = (event: globalThis.PointerEvent): void => {
      const element = rail.current;

      if (element === null || element.dataset.state === "expanded") return;

      const holding = element.dataset.state === "floating" && event.type === "pointermove";

      const near =
        event.clientX < 8 ||
        (holding &&
          (event.clientX < element.offsetLeft + element.offsetWidth + 24 ||
            (event.target instanceof Element &&
              event.target.closest("[data-base-ui-portal]") !== null)));

      if (near && element.dataset.state === "collapsed") {
        floatX.jump(-(element.offsetWidth + FLOAT_CLEARANCE));
      }

      setFloat((current) => (near ? "in" : current === undefined ? undefined : "out"));
    };

    window.addEventListener("pointermove", follow);
    root.addEventListener("pointerleave", follow);

    return () => {
      window.removeEventListener("pointermove", follow);
      root.removeEventListener("pointerleave", follow);
    };
  });

  const [resizing, setResizing] = useState(false);
  const resizeRef = useRef<ResizeState | undefined>(undefined);

  const beginResize = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: sidebarWidth,
      nextWidth: sidebarWidth,
    };
    setResizing(true);
  };

  const moveResize = (event: PointerEvent<HTMLDivElement>): void => {
    const resize = resizeRef.current;

    if (resize === undefined || resize.pointerId !== event.pointerId) return;
    resize.nextWidth = clampSidebarWidth(resize.startWidth + event.clientX - resize.startX);
    applySidebarWidth(resize.nextWidth);
  };

  const endResize = (event: PointerEvent<HTMLDivElement>): void => {
    const resize = resizeRef.current;

    if (resize === undefined || resize.pointerId !== event.pointerId) return;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    resizeRef.current = undefined;
    commitWidth(resize.nextWidth);
    setResizing(false);
  };

  const abandonResize = (): void => {
    const resize = resizeRef.current;

    if (resize === undefined) return;
    resizeRef.current = undefined;
    applySidebarWidth(resize.startWidth);
    setResizing(false);
  };

  const cancelResize = (event: PointerEvent<HTMLDivElement>): void => {
    if (resizeRef.current?.pointerId !== event.pointerId) return;
    abandonResize();
  };

  const attachSeatWidth = (element: HTMLDivElement | null): (() => void) | undefined => {
    const detach = attachSidebarWidth(element);
    if (element !== null && width !== undefined) {
      element.style.setProperty("--nyte-sidebar-width", `${String(sidebarWidth)}px`);
    }

    return detach;
  };

  const attachHandle = (element: HTMLDivElement | null): (() => void) => {
    const detach = attachSeatWidth(element);

    return () => {
      detach?.();
      abandonResize();
    };
  };

  const resizeWithKeyboard = (event: KeyboardEvent<HTMLDivElement>): void => {
    let nextWidth: number | undefined;
    const step = event.shiftKey ? SIDEBAR_WIDTH.step * 4 : SIDEBAR_WIDTH.step;

    if (event.key === "ArrowLeft") nextWidth = sidebarWidth - step;
    else if (event.key === "ArrowRight") nextWidth = sidebarWidth + step;
    else if (event.key === "Home") nextWidth = SIDEBAR_WIDTH.min;
    else if (event.key === "End") nextWidth = SIDEBAR_WIDTH.max;

    if (nextWidth === undefined) return;
    event.preventDefault();
    commitWidth(nextWidth);
  };

  return (
    <div
      ref={attachSeatWidth}
      {...props(styles.seat, !docked && styles.seatHidden, floating && styles.seatFloating)}
    >
      <motion.div
        ref={(element: HTMLDivElement | null) => {
          rail.current = element;

          return attachSeatWidth(element);
        }}
        data-state={presentation}
        aria-hidden={away}
        inert={away ? true : undefined}
        {...props(
          styles.rail,
          away && styles.railAway,
          floating && [
            floatingSurfaceStyles.popup,
            styles.railFloating,
            desktopCard ? styles.railFloatingCard : styles.railFloatingEdge,
          ],
        )}
        initial={false}
        style={{ x: floatX }}
        animate={{
          x: float === "out" ? -(sidebarWidth + FLOAT_CLEARANCE) : float === "in" ? [null, 0] : 0,
        }}
        transition={
          float === undefined
            ? { duration: 0 }
            : {
                ...(reducedMotion === true ? { duration: 0 } : FLOAT_SPRING),
                delay: float === "out" ? 0.12 : 0,
              }
        }
        onAnimationComplete={() => {
          if (float === "out") setFloat(undefined);
        }}
      >
        {children}
      </motion.div>
      {docked && (
        <div
          ref={attachHandle}
          role="separator"
          tabIndex={0}
          aria-label="Resize sidebar"
          aria-orientation="vertical"
          aria-valuemin={SIDEBAR_WIDTH.min}
          aria-valuemax={SIDEBAR_WIDTH.max}
          aria-valuenow={sidebarWidth}
          {...props(
            styles.handle,
            desktopCard ? styles.handleCard : styles.handleEdge,
            resizing && styles.handleActive,
          )}
          onKeyDown={resizeWithKeyboard}
          onPointerDown={beginResize}
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={cancelResize}
          onLostPointerCapture={cancelResize}
        />
      )}
    </div>
  );
}
