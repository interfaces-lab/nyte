import { ToastProvider } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { Type } from "typebox";
import { AboutDialog } from "./about-dialog.tsx";
import type { ShellAppInfo } from "../../shared/bridge-contract.ts";
import { Sash } from "../layout/sash.tsx";
import { persisted } from "../lib/persisted.ts";
import { SidebarRail } from "../sidebar/rail.tsx";
import { shellLayoutStyles as styles } from "./layout.stylex.ts";
import { Titlebar } from "./titlebar.tsx";
import type { TitlebarProps } from "./titlebar.tsx";

export const SIDEBAR_DEFAULT_WIDTH = 256;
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

export interface ShellLayoutProps extends TitlebarProps {
  readonly onSidebarWidthChange: (width: number) => void;
  readonly sidebar: ReactNode;
  readonly banner?: ReactNode;
  readonly about?: ShellAppInfo;
  readonly onCloseAbout: () => void;
  readonly children: ReactNode;
}

export function ShellLayout({
  sidebarOpen,
  sidebarWidth,
  onSidebarWidthChange,
  onToggleSidebar,
  mac,
  tabStrip,
  bell,
  splitChat,
  workbenchToggle,
  workbenchTabs,
  parentChatId,
  onOpenParent,
  sidebar,
  banner,
  about,
  onCloseAbout,
  children,
}: ShellLayoutProps): ReactElement {
  const [dragWidth, setDragWidth] = useState<number | undefined>();
  const width = clampSidebarWidth(dragWidth ?? sidebarWidth);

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
            bell={bell}
            splitChat={splitChat}
            workbenchToggle={workbenchToggle}
            workbenchTabs={workbenchTabs}
            parentChatId={parentChatId}
            onOpenParent={onOpenParent}
          />
          <div {...props(styles.stage)}>
            <div
              {...props(
                styles.sidebarSeat,
                sidebarOpen ? styles.sidebarSeatWidth(width) : styles.sidebarSeatHidden,
              )}
            >
              <SidebarRail open={sidebarOpen} width={width}>
                {sidebar}
              </SidebarRail>
              {sidebarOpen && (
                <Sash
                  orientation="vertical"
                  label="Resize sidebar"
                  value={{ now: width, min: SIDEBAR_MIN_WIDTH, max: SIDEBAR_MAX_WIDTH }}
                  style={styles.resizeHandle}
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
            <main {...props(styles.main, !sidebarOpen && styles.mainSidebarHidden)}>
              {banner}
              {children}
            </main>
          </div>
          {about !== undefined && <AboutDialog info={about} onClose={onCloseAbout} />}
        </div>
      </ToastProvider>
    </TooltipProvider>
  );
}
