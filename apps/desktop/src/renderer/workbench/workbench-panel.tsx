import { workbenchStyles } from "./workbench.stylex.ts";
import { props } from "@stylexjs/stylex";
import { use, useRef } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView } from "@nyte-ai/sdk/server";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { PaneLayout, usePane, usePaneActions, usePaneLayout } from "../layout/pane-layout.tsx";
import type { PaneLayoutHandle } from "../layout/pane-layout.tsx";
import { ResizeHandle } from "@nyte-ai/ui/resizable";
import type { ResizeStep } from "@nyte-ai/ui/resizable";
import { listGroups } from "../layout/tree.ts";
import type { PaneNode } from "../layout/tree.ts";
import {
  clampWorkbenchWidthToBounds,
  WORKBENCH_CENTER_WIDTH_MIN,
  DEFAULT_WIDTH,
  workbenchSeparatorValue,
  workbenchWidthBounds,
} from "./width.ts";
import { browserSurface, tabSlot, WORKBENCH_KINDS } from "./model.ts";
import type { WorkbenchTab, WorkbenchViewKey } from "./model.ts";
import { useWorkbenchViewState, workbench } from "./store.ts";
import type { ChangesTabPatch } from "./view-reducer.ts";
import { WorkbenchWorkspaceContext } from "./workbench-workspace.tsx";
import type { WorkbenchWorkspace } from "./workbench-workspace.tsx";
import { WorkbenchLauncher, WorkbenchRail } from "./workbench-rail.tsx";
import { ChangesPanel } from "./changes-panel.tsx";
import { EditorPanel } from "../editor/editor-panel.tsx";
import { openExternal } from "../lib/open-external.ts";
import { basename } from "@nyte-ai/sdk/view";
import { SideChatPanel } from "../side-chat/side-chat-panel.tsx";
import { CanvasPanel } from "../canvas/canvas-panel.tsx";
import {
  cardSurface,
  groupDrop,
  groupPane,
  PaneAction,
  PaneActions,
  PaneBody,
  PaneHeader,
} from "../shell/pane-chrome.tsx";
import { SideChatHostContext } from "../side-chat/side-chats.ts";
import { TerminalPanel } from "../terminal/terminal-panel.tsx";
import { BrowserPanel } from "../browser/browser-panel.tsx";
import { terminalHost } from "../terminal/terminal-host.ts";
import { holdTerminalHost, restoreTerminalTabs } from "../terminal/terminal-tabs.ts";
import { terminalLabel, useTerminalRuntime } from "../terminal/terminal-store.ts";
import { closeGroup, slotLabel } from "./slot-actions.ts";
import { SlotMenuItems } from "./slot-menu.tsx";
import { holdLayoutHandle, updateFrame, useWorkbenchFrame } from "./workbench-frame.ts";
import { primaryGroup, WORKBENCH_METRICS } from "./workbench-layout.ts";
import { WorkbenchTabStrip } from "./workbench-tab-strip.tsx";
import { WorkbenchPanelActions } from "./workbench-toggle.tsx";

type ReadyWorkspace = Extract<WorkbenchWorkspace, { readonly kind: "ready" }>;

const STEP = 0.02;

const LARGE_STEP = 0.1;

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
  readonly workspace: ReadyWorkspace;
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

  if (tab.kind === "canvas") {
    return (
      <CanvasPanel
        connection={workspace.connection}
        chat={tab.chat}
        canvas={tab.canvas}
        version={tab.version}
        visible={visible}
      />
    );
  }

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

function GroupHeader({ viewKey }: { readonly viewKey: WorkbenchViewKey }): ReactElement {
  const pane = usePane();
  const actions = usePaneActions();
  const layout = usePaneLayout();
  const tabs = useWorkbenchViewState(viewKey).tabs;
  const terminals = useTerminalRuntime();

  const label = (slot: string): string =>
    slotLabel(tabs, slot, (id) => {
      const terminal = terminals.get(id);

      return terminal === undefined ? undefined : terminalLabel(terminal);
    });

  return (
    <PaneHeader rule>
      <Tabs.Root
        value={pane.activeTab}
        xstyle={workbenchStyles.groupTabs}
        onValueChange={(slot) => layout.dispatch("pane.focus", String(slot))}
      >
        <Tabs.List aria-label="Group tabs" xstyle={workbenchStyles.groupTabList}>
          {pane.tabs.map((slot) => {
            const tab = tabs.find((entry) => tabSlot(entry) === slot);
            const kind = tab === undefined || tab.kind === "file" ? "editor" : tab.kind;

            return (
              <ContextMenu key={slot}>
                <ContextMenuTrigger
                  render={
                    <Tabs.Tab
                      variant="bare"
                      id={`${viewKey}-tab-${slot}`}
                      value={slot}
                      aria-controls={`${viewKey}-panel-${slot}`}
                      xstyle={[
                        workbenchStyles.groupTab,
                        slot === pane.activeTab && workbenchStyles.groupTabActive,
                      ]}
                    >
                      <Icon name={WORKBENCH_KINDS[kind].icon} size="md" />
                      <span {...props(workbenchStyles.groupTabLabel)}>{label(slot)}</span>
                    </Tabs.Tab>
                  }
                />
                <ContextMenuContent aria-label={`${label(slot)} actions`}>
                  <SlotMenuItems viewKey={viewKey} slot={slot} />
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
        </Tabs.List>
      </Tabs.Root>
      <PaneActions>
        <PaneAction
          label={pane.zoomed ? "Restore Group" : "Maximize Group"}
          icon={pane.zoomed ? "minimize" : "expand"}
          onClick={() => actions.dispatch("pane.zoom")}
        />
        <PaneAction
          label="Collapse Group"
          icon="collapse"
          onClick={() => actions.dispatch("pane.collapse")}
        />
        <PaneAction label="Close Group" icon="x" onClick={() => actions.dispatch("pane.close")} />
      </PaneActions>
    </PaneHeader>
  );
}

function WorkbenchSlot({
  slot,
  viewKey,
  runs,
  workspace,
}: {
  readonly slot: string;
  readonly viewKey: WorkbenchViewKey;
  readonly runs: readonly ChatsRunView[] | undefined;
  readonly workspace: ReadyWorkspace;
}): ReactElement | null {
  const pane = usePane();
  const view = useWorkbenchViewState(viewKey);
  const tab = view.tabs.find((entry) => tabSlot(entry) === slot);

  if (tab === undefined || view.layout === null) return null;
  const header =
    listGroups(view.layout.root).length > 1 && primaryGroup(view.layout)?.id !== pane.group;

  return (
    <>
      {header && <GroupHeader viewKey={viewKey} />}
      <PaneBody
        id={`${viewKey}-panel-${slot}`}
        role="tabpanel"
        aria-labelledby={`${viewKey}-tab-${slot}`}
        aria-label={WORKBENCH_KINDS[tab.kind === "file" ? "editor" : tab.kind].label}
      >
        <PanelContent
          tab={tab}
          viewKey={viewKey}
          visible={pane.shown}
          sidebarVisible={view.sidebars.includes(slot)}
          runs={runs}
          workspace={workspace}
        />
      </PaneBody>
    </>
  );
}

/**
 * One folder's workbench panel beside a chat: a resizable column at the chat's end side, or the
 * whole stage while it covers the chat. Beside chat panes it is a `card` of its own, like each of
 * them. Its first row is its header: the first group's tabs, then Maximize and Close. Its body is
 * a pane tree of the folder's slots, which the layout engine places as groups parted by hairlines
 * inside the one card. Every group but the first has a header of its own, whose buttons name what
 * they ask of the engine, and closing a group closes its tabs. With no tab, the body offers what
 * to open. When the panel is closed, the rail stands in its place. As a `card` it draws nothing
 * when closed, and the stage seats the rail inside the focused chat's card. A chat pane's toggle
 * switches between the two.
 */
export function WorkbenchPanel({
  connection,
  folder,
  runs,
  stageWidth,
  covering,
  card = false,
}: {
  readonly connection: Connection;
  /** The chat's folder; its view keeps the panel's tabs and width. */
  readonly folder: string;
  readonly runs: readonly ChatsRunView[] | undefined;
  /** The stage's width in pixels, which bounds the panel's. */
  readonly stageWidth: number;
  /** The panel takes the whole stage and hides the chat. */
  readonly covering: boolean;
  /** The panel is a card on the window, a gap from the chat's cards, not a column of the card around it. */
  readonly card?: boolean;
}): ReactElement | null {
  const viewKey: WorkbenchViewKey = folder;
  const view = useWorkbenchViewState(viewKey);
  const frame = useWorkbenchFrame(viewKey);
  const chat = use(SideChatHostContext)?.parent;
  const panelRef = useRef<HTMLElement | null>(null);
  const drag = useRef<{ readonly from: number; next: number } | undefined>(undefined);
  const stage = stageWidth > 0 ? stageWidth : 2 * WORKBENCH_CENTER_WIDTH_MIN;
  const bounds = workbenchWidthBounds(stage, frame.chatMin);
  const panelWidth = clampWorkbenchWidthToBounds(view.width.pixels, bounds);
  const separator = workbenchSeparatorValue(panelWidth, stage, bounds);

  useMountEffect(() => restoreTerminalTabs(viewKey));
  useMountEffect(() => holdTerminalHost(viewKey, terminalHost(connection)));

  const workspace = {
    kind: "ready",
    workspace: { path: folder, name: basename(folder) },
    isChatFolder: true,
    connection,
  } satisfies WorkbenchWorkspace;

  const setWidth = (width: number): void =>
    workbench.dispatch(viewKey, { kind: "set-width", pixels: width });

  const paintWidth = (pixels: number): void => {
    const panel = panelRef.current;

    if (panel === null) return;

    for (const [name, value] of Object.entries(
      props(workbenchStyles.panelWidth(pixels)).style ?? {},
    )) {
      panel.style.setProperty(name, String(value));
    }
  };

  const step = (input: ResizeStep): void => {
    const width =
      input.kind === "start"
        ? bounds.min
        : input.kind === "end"
          ? bounds.max
          : panelWidth - input.direction * stage * (input.large ? LARGE_STEP : STEP);

    setWidth(clampWorkbenchWidthToBounds(width, bounds));
  };

  const observeBody = (body: HTMLElement | null): (() => void) | undefined => {
    if (body === null) return undefined;

    const update = (): void => {
      const rect = body.getBoundingClientRect();

      if (rect.width > 0) {
        updateFrame(viewKey, { body: { width: rect.width, height: rect.height } });
      }
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(body);

    return () => observer.disconnect();
  };

  const holdHandle = (handle: PaneLayoutHandle | null): (() => void) => {
    holdLayoutHandle(viewKey, handle);

    return () => holdLayoutHandle(viewKey, null);
  };

  if (!view.expanded) {
    return card ? null : (
      <WorkbenchRail connection={connection} folder={folder} chat={chat} narrow={bounds.narrow} />
    );
  }

  const renderPane = (pane: PaneNode<string>): ReactElement => (
    <WorkbenchSlot slot={pane.content} viewKey={viewKey} runs={runs} workspace={workspace} />
  );

  return (
    <WorkbenchWorkspaceContext value={workspace}>
      <section
        ref={panelRef}
        data-nyte-workbench=""
        aria-label="Workbench"
        {...props(
          workbenchStyles.panel,
          covering ? workbenchStyles.panelCover : workbenchStyles.panelOpen,
          card
            ? [cardSurface, !covering && workbenchStyles.panelCardBeside]
            : !covering && hairline.inlineStartAfter,
          workbenchStyles.panelWidth(view.width.pixels),
          workbenchStyles.chatMin(frame.chatMin),
        )}
      >
        {!covering && (
          <ResizeHandle
            orientation="vertical"
            label="Resize workbench"
            value={separator}
            valueText={`${String(separator.now)}%`}
            title="Drag to resize. Double-click to reset."
            rule={card ? "none" : "hover"}
            xstyle={card ? workbenchStyles.panelSashCard : workbenchStyles.panelSash}
            onDragStart={() => {
              drag.current = { from: panelWidth, next: panelWidth };
            }}
            onDrag={(delta) => {
              const current = drag.current;

              if (current === undefined) return;
              current.next = clampWorkbenchWidthToBounds(current.from - delta, bounds);
              paintWidth(current.next);
            }}
            onDragEnd={(commit) => {
              const current = drag.current;

              drag.current = undefined;

              if (current === undefined) return;

              if (commit) setWidth(current.next);
              else paintWidth(view.width.pixels);
            }}
            onStep={step}
            onReset={() => setWidth(DEFAULT_WIDTH.pixels)}
          />
        )}
        <div {...props(workbenchStyles.panelClip, card && workbenchStyles.panelClipCard)}>
          <PaneHeader edge={covering ? "lead" : "top"}>
            <WorkbenchTabStrip viewKey={viewKey} chat={chat} />
            <PaneActions>
              <WorkbenchPanelActions folder={folder} />
            </PaneActions>
          </PaneHeader>
          <div ref={observeBody} data-nyte-workbench-body="" {...props(workbenchStyles.panelBody)}>
            {view.layout === null ? (
              <WorkbenchLauncher folder={folder} />
            ) : (
              <PaneLayout
                ref={holdHandle}
                layout={view.layout}
                onAction={(action) => workbench.dispatch(viewKey, { kind: "layout", action })}
                onClose={(_pane, group) => closeGroup(viewKey, group)}
                renderPane={renderPane}
                paneLabel={(pane) => slotLabel(view.tabs, pane.content)}
                metrics={WORKBENCH_METRICS}
                separatorLabel="Resize workbench groups"
                separatorRule="always"
                paneStyle={groupPane}
                drop={frame.drop}
                dropStyle={groupDrop}
              />
            )}
          </div>
        </div>
      </section>
    </WorkbenchWorkspaceContext>
  );
}
