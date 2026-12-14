import { workbenchStyles } from "./workbench.stylex.ts";
import { props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView } from "@nyte-ai/sdk/server";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import {
  clampWorkbenchWidthToBounds,
  WORKBENCH_CENTER_WIDTH_MIN,
  DEFAULT_WIDTH,
  workbenchSeparatorValue,
  setActiveWorkbenchWidth,
  workbenchWidthBounds,
} from "./width.ts";
import { browserSurface, tabSlot, WORKBENCH_KINDS } from "./model.ts";
import type { WorkbenchTab, WorkbenchViewKey } from "./model.ts";
import { useWorkbenchViewState, workbench } from "./store.ts";
import type { ChangesTabPatch } from "./view-reducer.ts";
import { WorkbenchWorkspaceContext } from "./workbench-workspace.tsx";
import type { WorkbenchWorkspace } from "./workbench-workspace.tsx";
import { WorkbenchRail } from "./workbench-rail.tsx";
import { ChangesPanel } from "./changes-panel.tsx";
import { EditorPanel } from "../editor/editor-panel.tsx";
import { openExternal } from "../lib/open-external.ts";
import { basename } from "@nyte-ai/sdk/view";
import { SideChatPanel } from "../side-chat/side-chat-panel.tsx";
import { TerminalPanel } from "../terminal/terminal-panel.tsx";
import { BrowserPanel } from "../browser/browser-panel.tsx";
import { terminalHost } from "../terminal/terminal-host.ts";
import { restoreTerminalTabs } from "../terminal/terminal-tabs.ts";

interface ResizeState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startWidth: number;
  nextWidth: number;
}

function PanelContent({
  tab,
  viewKey,
  visible,
  sidebarVisible,
  runs,
  workspace,
}: {
  readonly tab: WorkbenchTab;
  readonly viewKey: WorkbenchViewKey;
  readonly visible: boolean;
  readonly sidebarVisible: boolean;
  readonly runs: readonly ChatsRunView[] | undefined;
  readonly workspace: Extract<WorkbenchWorkspace, { readonly kind: "ready" }>;
}): ReactElement {
  const toggleSidebar = (): void =>
    workbench.dispatch(viewKey, { kind: "toggle-sidebar", slot: tabSlot(tab) });

  if (tab.kind === "file" || tab.kind === "editor") {
    return (
      <EditorPanel
        connection={workspace.connection}
        viewKey={viewKey}
        workspace={workspace.workspace}
        visible={visible}
        sidebarVisible={sidebarVisible}
        onToggleSidebar={toggleSidebar}
      />
    );
  }

  if (tab.kind === "terminal") {
    return (
      <TerminalPanel
        tabId={tab.id}
        terminal={tab.terminal}
        owner={tab.owner}
        folder={viewKey}
        host={terminalHost(workspace.connection)}
        visible={visible}
      />
    );
  }

  if (tab.kind === "browser") {
    return (
      <BrowserPanel
        surface={browserSurface(tab)}
        visible={visible}
        url={tab.url}
        owner={viewKey}
        onUrlChange={(url) =>
          workbench.dispatch(viewKey, {
            kind: "patch",
            id: tab.id,
            change: { kind: "browser", patch: { url } },
          })
        }
      />
    );
  }

  if (tab.kind === "side") return <SideChatPanel visible={visible} />;

  const change = (patch: ChangesTabPatch): void =>
    workbench.dispatch(viewKey, {
      kind: "patch",
      id: tab.id,
      change: { kind: "changes", patch },
    });

  return (
    <ChangesPanel
      visible={visible}
      scope={tab.scope}
      selectedPath={tab.selectedPath ?? undefined}
      revealPathRevision={tab.pathRevealRevision}
      scrollTop={tab.scrollTop}
      fileTreeVisible={sidebarVisible}
      runs={runs}
      onScopeChange={(scope) => change({ scope, selectedPath: null, scrollTop: 0 })}
      onToggleFileTree={toggleSidebar}
      onScrollTop={(scrollTop, selectedPath) =>
        change({ scrollTop: Math.max(0, scrollTop), selectedPath: selectedPath ?? null })
      }
      onOpenLink={openExternal}
    />
  );
}

/**
 * The workbench panel beside a chat, the old `shell/workbench.tsx` for one folder: a resizable
 * column on the chat's end side that shows its tabs, the Editor and Changes. Its tabs show in the
 * titlebar; it has no rail while it is closed.
 */
export function WorkbenchPanel({
  connection,
  folder,
  runs,
}: {
  readonly connection: Connection;
  /** The chat's folder; its view keeps the panel's tabs and width. */
  readonly folder: string;
  readonly runs: readonly ChatsRunView[] | undefined;
}): ReactElement | null {
  const viewKey: WorkbenchViewKey = folder;
  const view = useWorkbenchViewState(viewKey);
  const [stageWidth, setStageWidth] = useState(2 * WORKBENCH_CENTER_WIDTH_MIN);
  const [resizing, setResizing] = useState(false);
  const panelRef = useRef<HTMLElement | null>(null);
  const resizeRef = useRef<ResizeState | undefined>(undefined);
  const bounds = workbenchWidthBounds(stageWidth, WORKBENCH_CENTER_WIDTH_MIN);
  const panelWidth = clampWorkbenchWidthToBounds(view.width.pixels, bounds);
  const separator = workbenchSeparatorValue(panelWidth, stageWidth, bounds);

  useMountEffect(() => restoreTerminalTabs(viewKey));

  const workspace = {
    kind: "ready",
    workspace: { path: folder, name: basename(folder) },
    isChatFolder: true,
    connection,
  } satisfies WorkbenchWorkspace;

  const setWidth = (width: number): void =>
    workbench.dispatch(viewKey, { kind: "set-width", pixels: width });

  const observeStage = (panel: HTMLElement | null): (() => void) | undefined => {
    panelRef.current = panel;
    const stage = panel?.parentElement;

    if (stage === undefined || stage === null) return undefined;

    const update = (): void => {
      const width = Math.floor(stage.getBoundingClientRect().width);

      if (width !== 0) setStageWidth(width);
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);

    return () => observer.disconnect();
  };

  const beginResize = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: panelWidth,
      nextWidth: panelWidth,
    };
    setResizing(true);
  };

  const moveResize = (event: PointerEvent<HTMLDivElement>): void => {
    const resize = resizeRef.current;

    if (resize === undefined || resize.pointerId !== event.pointerId) return;
    resize.nextWidth = clampWorkbenchWidthToBounds(
      resize.startWidth + resize.startX - event.clientX,
      bounds,
    );

    const panel = panelRef.current;

    if (panel !== null) {
      const preview = props(workbenchStyles.panelWidth(resize.nextWidth)).style;

      for (const entry of Object.entries(preview ?? {})) {
        panel.style.setProperty(entry[0], String(entry[1]));
      }
    }
  };

  const endResize = (event: PointerEvent<HTMLDivElement>): void => {
    const resize = resizeRef.current;

    if (resize === undefined || resize.pointerId !== event.pointerId) return;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    resizeRef.current = undefined;
    setWidth(resize.nextWidth);
    setResizing(false);
  };

  const resizeWithKeyboard = (event: KeyboardEvent<HTMLDivElement>): void => {
    const width =
      event.key === "ArrowLeft"
        ? panelWidth + stageWidth * 0.02
        : event.key === "ArrowRight"
          ? panelWidth - stageWidth * 0.02
          : event.key === "Home"
            ? bounds.min
            : event.key === "End"
              ? bounds.max
              : undefined;

    if (width === undefined) return;
    event.preventDefault();
    setWidth(clampWorkbenchWidthToBounds(width, bounds));
  };

  // oxlint-disable-next-line nyte-code/no-direct-effect -- tells the titlebar how wide the open panel is, so its tabs sit above it
  useLayoutEffect(() => {
    const panel = panelRef.current;

    if (!view.expanded || panel === null) return undefined;
    const update = (): void => setActiveWorkbenchWidth(panel.getBoundingClientRect().width);

    update();
    const observer = new ResizeObserver(update);
    observer.observe(panel);

    return () => observer.disconnect();
  }, [view.expanded, view.tabs.length]);

  if (view.expanded && view.tabs.length === 0) {
    return <WorkbenchRail connection={connection} folder={folder} narrow={bounds.narrow} />;
  }

  if (!view.expanded) return null;
  const shownTab = view.tabs.find((tab) => tab.id === view.active);
  const slots = view.tabs.filter(
    (tab, index) => view.tabs.findIndex((other) => tabSlot(other) === tabSlot(tab)) === index,
  );

  return (
    <WorkbenchWorkspaceContext value={workspace}>
      <section
        ref={observeStage}
        data-nyte-workbench=""
        aria-label="Workbench"
        {...props(
          workbenchStyles.panel,
          hairline.inlineStartAfter,
          workbenchStyles.panelOpen,
          workbenchStyles.panelWidth(view.width.pixels),
        )}
      >
        <div {...props(workbenchStyles.panelBody)}>
          <div
            role="separator"
            tabIndex={0}
            aria-label="Resize workbench"
            aria-orientation="vertical"
            aria-valuemin={separator.min}
            aria-valuemax={separator.max}
            aria-valuenow={separator.now}
            aria-valuetext={`${String(separator.now)}%`}
            title="Drag to resize. Double-click to reset."
            {...props(workbenchStyles.sash, resizing && workbenchStyles.sashActive)}
            onKeyDown={resizeWithKeyboard}
            onPointerDown={beginResize}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            onDoubleClick={() => setWidth(DEFAULT_WIDTH.pixels)}
          />
          {slots.map((tab) => {
            const slot = tabSlot(tab);
            const visible = shownTab !== undefined && tabSlot(shownTab) === slot;

            return (
              <div
                key={slot}
                id={`${viewKey}-panel-${slot}`}
                role="tabpanel"
                aria-labelledby={`${viewKey}-tab-${slot}`}
                aria-label={WORKBENCH_KINDS[tab.kind === "file" ? "editor" : tab.kind].label}
                hidden={!visible}
                aria-hidden={!visible}
                inert={!visible ? true : undefined}
                {...props(workbenchStyles.panelSlot, !visible && workbenchStyles.panelSlotHidden)}
              >
                <PanelContent
                  tab={tab}
                  viewKey={viewKey}
                  visible={visible}
                  sidebarVisible={view.sidebars.includes(slot)}
                  runs={runs}
                  workspace={workspace}
                />
              </div>
            );
          })}
        </div>
      </section>
    </WorkbenchWorkspaceContext>
  );
}
