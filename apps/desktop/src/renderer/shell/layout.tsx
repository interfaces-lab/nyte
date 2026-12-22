import { ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { Type } from "typebox";
import { AboutDialog } from "./about-dialog.tsx";
import type { ShellAppInfo } from "../../shared/bridge-contract.ts";
import { ResizeHandle } from "@nyte-ai/ui/resizable";
import { persisted } from "../lib/persisted.ts";
import { useWindowActive } from "../lib/window-active.ts";
import { COMPOSER_ANCHOR } from "../screens/chat-dock.stylex.ts";
import { SidebarRail } from "../sidebar/rail.tsx";
import { shellLayoutStyles as styles } from "./layout.stylex.ts";
import { cardSurface } from "./pane-chrome.tsx";
import { titlebarStyles } from "./titlebar.stylex.ts";
import { SidebarHead, WindowHead } from "./titlebar.tsx";
import { WindowShell } from "./window-shell.tsx";

export const SIDEBAR_DEFAULT_WIDTH = 250;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 420;
const SIDEBAR_STEP = 16;

export function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

const storedWidth = persisted(
  "nyte.desktop.sidebar-width.v1",
  Type.Number({ minimum: SIDEBAR_MIN_WIDTH, maximum: SIDEBAR_MAX_WIDTH }),
  SIDEBAR_DEFAULT_WIDTH,
);

/** The sidebar's width, kept across launches. */
export function useSidebarWidth(): readonly [number, (width: number) => void] {
  const width = useSyncExternalStore(storedWidth.subscribe, storedWidth.get, storedWidth.get);

  return [width, (next) => storedWidth.set(clampSidebarWidth(next))];
}

export interface ShellLayoutProps {
  readonly sidebarOpen: boolean;
  readonly sidebarWidth: number;
  readonly onToggleSidebar: () => void;
  readonly onSidebarWidthChange: (width: number) => void;
  readonly mac: boolean;
  /** The Nyte | Code switch, where the client has Nyte Code. */
  readonly codeSwitch?: ReactNode;
  /** Whether a chat waits on the person. It marks the sidebar toggle while the sidebar is hidden. */
  readonly attention?: boolean;
  /** The content draws its own cards on the window, as chat panes and their workbench do. Otherwise one card holds it. */
  readonly cards?: boolean;
  readonly sidebar: ReactNode;
  readonly banner?: ReactNode;
  readonly about?: ShellAppInfo;
  readonly onCloseAbout: () => void;
  readonly children: ReactNode;
}

/**
 * The window: the sidebar, then the stage, whose cards sit straight on the window with no bar
 * above them. The first card row is level with the traffic lights, and the window's head lies
 * over its start.
 *
 * Hiding the sidebar is focus mode: the stage slides over it, and the switch at its head is
 * covered with it. Only the lights and the toggle stay.
 *
 * The head comes last in the tree, after every drag strip it lies over. Where app regions overlap,
 * Electron takes the later one, so a strip after the head would drag the window from its buttons.
 */
export function ShellLayout({
  sidebarOpen,
  sidebarWidth,
  onSidebarWidthChange,
  onToggleSidebar,
  mac,
  codeSwitch,
  attention = false,
  cards = false,
  sidebar,
  banner,
  about,
  onCloseAbout,
  children,
}: ShellLayoutProps): ReactElement {
  const [dragWidth, setDragWidth] = useState<number | undefined>();
  const width = clampSidebarWidth(dragWidth ?? sidebarWidth);
  const active = useWindowActive();

  return (
    <TooltipProvider>
      <ToastProvider>
        <WindowShell xstyle={[styles.shell, !sidebarOpen && titlebarStyles.leadClear]}>
          <div aria-hidden {...props(styles.dragBand)} />
          <div
            {...props(
              styles.sidebarSeat,
              sidebarOpen ? styles.sidebarSeatWidth(width) : styles.sidebarSeatHidden,
              dragWidth !== undefined && styles.sidebarSeatDragging,
              !active && titlebarStyles.windowInactive,
            )}
          >
            <SidebarHead open={sidebarOpen} width={width}>
              {codeSwitch}
            </SidebarHead>
            <div {...props(styles.railSeat)}>
              <div {...props(styles.railClip)}>
                <SidebarRail open={sidebarOpen} width={width}>
                  {sidebar}
                </SidebarRail>
              </div>
              {sidebarOpen && (
                <ResizeHandle
                  orientation="vertical"
                  label="Resize sidebar"
                  rule="none"
                  value={{ now: width, min: SIDEBAR_MIN_WIDTH, max: SIDEBAR_MAX_WIDTH }}
                  xstyle={styles.resizeHandle}
                  onDrag={(delta) => setDragWidth(clampSidebarWidth(sidebarWidth + delta))}
                  onDragEnd={(commit, delta) => {
                    setDragWidth(undefined);

                    if (commit) onSidebarWidthChange(clampSidebarWidth(sidebarWidth + delta));
                  }}
                  onStep={(step) =>
                    onSidebarWidthChange(
                      clampSidebarWidth(
                        step.kind === "start"
                          ? SIDEBAR_MIN_WIDTH
                          : step.kind === "end"
                            ? SIDEBAR_MAX_WIDTH
                            : width + step.direction * SIDEBAR_STEP * (step.large ? 4 : 1),
                      ),
                    )
                  }
                  onReset={() => onSidebarWidthChange(SIDEBAR_DEFAULT_WIDTH)}
                />
              )}
            </div>
          </div>
          <div {...props(styles.column)}>
            <main
              {...props(
                styles.main,
                !sidebarOpen && styles.mainSidebarHidden,
                !cards && [cardSurface, styles.mainClip],
              )}
            >
              {banner}
              {children}
            </main>
          </div>
          <WindowHead
            sidebarOpen={sidebarOpen}
            mac={mac}
            onToggleSidebar={onToggleSidebar}
            attention={attention}
          />
          <ToastStack above={COMPOSER_ANCHOR} />
          {about !== undefined && <AboutDialog info={about} onClose={onCloseAbout} />}
        </WindowShell>
      </ToastProvider>
    </TooltipProvider>
  );
}
