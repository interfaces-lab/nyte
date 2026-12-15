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
import { cardSurface } from "./pane-chrome.tsx";
import type { TabStripProps } from "./tab-strip.tsx";
import { titlebarStyles } from "./titlebar.stylex.ts";
import { TabRow, WindowHead } from "./titlebar.tsx";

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

export interface ShellLayoutProps {
  readonly sidebarOpen: boolean;
  readonly sidebarWidth: number;
  readonly onToggleSidebar: () => void;
  readonly onSidebarWidthChange: (width: number) => void;
  readonly mac: boolean;
  readonly tabStrip: Omit<TabStripProps, "mac">;
  /** The switch to Nyte Code, where the client has it. */
  readonly codeSwitch?: ReactNode;
  /** The Needs You bell. */
  readonly bell?: ReactNode;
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
 * above them. The first card row is level with the traffic lights, and the window's head lies over
 * its start. A second tab adds a row for the tabs above the cards, level with the lights instead.
 */
export function ShellLayout({
  sidebarOpen,
  sidebarWidth,
  onSidebarWidthChange,
  onToggleSidebar,
  mac,
  tabStrip,
  codeSwitch,
  bell,
  cards = false,
  sidebar,
  banner,
  about,
  onCloseAbout,
  children,
}: ShellLayoutProps): ReactElement {
  const [dragWidth, setDragWidth] = useState<number | undefined>();
  const width = clampSidebarWidth(dragWidth ?? sidebarWidth);
  const tabRow = tabStrip.tabs.length > 1;
  const headControls = [codeSwitch, bell].filter((control) => control !== undefined).length + 1;

  return (
    <TooltipProvider>
      <ToastProvider>
        <div
          data-nyte-shell
          {...props(
            styles.shell,
            titlebarStyles.headControls(headControls),
            !sidebarOpen && !tabRow && titlebarStyles.leadClear,
          )}
        >
          <div aria-hidden {...props(styles.dragBand)} />
          <WindowHead
            sidebarOpen={sidebarOpen}
            sidebarWidth={width}
            mac={mac}
            onToggleSidebar={onToggleSidebar}
            codeSwitch={codeSwitch}
            bell={bell}
          />
          <div
            {...props(
              styles.sidebarSeat,
              sidebarOpen ? styles.sidebarSeatWidth(width) : styles.sidebarSeatHidden,
            )}
          >
            <div aria-hidden {...props(styles.sidebarHead)} />
            <div {...props(styles.railSeat)}>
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
          </div>
          <div {...props(styles.column)}>
            {tabRow && <TabRow {...tabStrip} mac={mac} sidebarOpen={sidebarOpen} />}
            <main
              {...props(
                styles.main,
                tabRow && styles.mainBelowTabRow,
                !sidebarOpen && styles.mainSidebarHidden,
                !cards && [cardSurface, styles.mainClip],
              )}
            >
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
