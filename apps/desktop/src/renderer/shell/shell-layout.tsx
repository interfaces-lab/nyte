import { ToastProvider } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactElement, ReactNode } from "react";
import { AboutDialog } from "./about-dialog.tsx";
import type { ShellAppInfo } from "../../shared/bridge-contract.ts";
import { shellLayoutStyles as styles } from "./shell-layout.stylex.ts";
import { Titlebar } from "./titlebar.tsx";
import type { TitlebarProps } from "./titlebar.tsx";

export const SIDEBAR_DEFAULT_WIDTH = 256;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 420;
const SIDEBAR_STEP = 16;

export function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

export interface ShellLayoutProps extends Omit<TitlebarProps, "sidebarWidth"> {
  readonly sidebarWidth?: number;
  readonly onSidebarWidthChange?: (width: number) => void;
  readonly sidebar?: ReactNode;
  readonly banner?: ReactNode;
  readonly about?: ShellAppInfo;
  readonly onCloseAbout?: () => void;
  readonly children: ReactNode;
}

export function ShellLayout({
  sidebarOpen,
  sidebarWidth = SIDEBAR_DEFAULT_WIDTH,
  onSidebarWidthChange,
  onToggleSidebar,
  mac,
  tabStrip,
  blockedCount,
  blockedUrgent,
  onBellClick,
  sidebar,
  banner,
  about,
  onCloseAbout,
  children,
}: ShellLayoutProps): ReactElement {
  const [dragWidth, setDragWidth] = useState<number | undefined>();
  const dragRef = useRef<
    { readonly pointerId: number; readonly startX: number; readonly startW: number } | undefined
  >(undefined);
  const width = clampSidebarWidth(dragWidth ?? sidebarWidth);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || onSidebarWidthChange === undefined) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startW: width };
    setDragWidth(width);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === undefined || drag.pointerId !== event.pointerId) return;
    setDragWidth(clampSidebarWidth(drag.startW + event.clientX - drag.startX));
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>, commit: boolean): void => {
    const drag = dragRef.current;
    if (drag === undefined || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const finalWidth = clampSidebarWidth(drag.startW + event.clientX - drag.startX);
    dragRef.current = undefined;
    setDragWidth(undefined);
    if (commit) onSidebarWidthChange?.(finalWidth);
  };

  const handleResizeKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (onSidebarWidthChange === undefined) return;
    const step = event.shiftKey ? SIDEBAR_STEP * 4 : SIDEBAR_STEP;
    let next: number | undefined;
    if (event.key === "ArrowLeft") next = width - step;
    else if (event.key === "ArrowRight") next = width + step;
    else if (event.key === "Home") next = SIDEBAR_MIN_WIDTH;
    else if (event.key === "End") next = SIDEBAR_MAX_WIDTH;
    if (next === undefined) return;
    event.preventDefault();
    onSidebarWidthChange(clampSidebarWidth(next));
  };

  return (
    <TooltipProvider>
      <ToastProvider>
        <div data-nyte-shell {...props(styles.shell)}>
          <Titlebar
            sidebarOpen={sidebarOpen}
            sidebarWidth={width}
            onToggleSidebar={onToggleSidebar}
            mac={mac}
            tabStrip={tabStrip}
            blockedCount={blockedCount}
            blockedUrgent={blockedUrgent}
            onBellClick={onBellClick}
          />
          <div {...props(styles.stage)}>
            {sidebar !== undefined && (
              <div
                {...props(
                  styles.sidebarSeat,
                  sidebarOpen ? styles.sidebarSeatWidth(width) : styles.sidebarSeatHidden,
                )}
              >
                <aside
                  aria-hidden={!sidebarOpen}
                  inert={!sidebarOpen ? true : undefined}
                  {...props(
                    styles.sidebarRail,
                    styles.sidebarSeatWidth(width),
                    !sidebarOpen && styles.sidebarRailHidden,
                  )}
                >
                  {sidebar}
                </aside>
                {sidebarOpen && onSidebarWidthChange !== undefined && (
                  <div
                    role="separator"
                    tabIndex={0}
                    aria-label="Resize sidebar"
                    aria-orientation="vertical"
                    aria-valuemin={SIDEBAR_MIN_WIDTH}
                    aria-valuemax={SIDEBAR_MAX_WIDTH}
                    aria-valuenow={width}
                    {...props(
                      styles.resizeHandle,
                      dragWidth !== undefined && styles.resizeHandleActive,
                    )}
                    onKeyDown={handleResizeKeyDown}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={(event) => finishDrag(event, true)}
                    onPointerCancel={(event) => finishDrag(event, false)}
                    onLostPointerCapture={(event) => finishDrag(event, false)}
                  />
                )}
              </div>
            )}
            <main {...props(styles.main, !sidebarOpen && styles.mainSidebarHidden)}>
              {banner}
              {children}
            </main>
          </div>
          {about !== undefined && onCloseAbout !== undefined && (
            <AboutDialog info={about} onClose={onCloseAbout} />
          )}
        </div>
      </ToastProvider>
    </TooltipProvider>
  );
}
