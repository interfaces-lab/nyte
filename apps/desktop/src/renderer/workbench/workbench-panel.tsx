import { workbenchStyles } from "./workbench.stylex.ts";
import { props } from "@stylexjs/stylex";
import { useRef } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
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
import { describeKind } from "./kinds.ts";
import { tabSlot } from "./model.ts";
import type { WorkbenchViewKey } from "./model.ts";
import { useWorkbenchViewState, workbench } from "./store.ts";
import { WorkbenchWorkspaceContext } from "./workbench-workspace.tsx";
import type { WorkbenchWorkspace } from "./workbench-workspace.tsx";
import { WorkbenchLauncher, WorkbenchRail } from "./workbench-rail.tsx";
import { basename } from "@nyte-ai/sdk/view";
import {
  cardSurface,
  groupDrop,
  groupPane,
  PaneAction,
  PaneActions,
  PaneBody,
  PaneHeader,
} from "../chrome/pane-chrome.tsx";
import { closeGroup, slotLabel } from "./slot-actions.ts";
import { SlotMenuItems } from "./slot-menu.tsx";
import { holdTabs, TabPanel, useTabNames } from "./tab-views.ts";
import { holdLayoutHandle, updateFrame, useWorkbenchFrame } from "./workbench-frame.ts";
import { primaryGroup, WORKBENCH_METRICS } from "./workbench-layout.ts";
import { WorkbenchTabStrip } from "./workbench-tab-strip.tsx";
import { WorkbenchPanelActions } from "./workbench-toggle.tsx";

type ReadyWorkspace = Extract<WorkbenchWorkspace, { readonly kind: "ready" }>;

const STEP = 0.02;

const LARGE_STEP = 0.1;

function GroupHeader({ viewKey }: { readonly viewKey: WorkbenchViewKey }): ReactElement {
  const pane = usePane();
  const actions = usePaneActions();
  const layout = usePaneLayout();
  const tabs = useWorkbenchViewState(viewKey).tabs;
  const name = useTabNames();

  const label = (slot: string): string => slotLabel(tabs, slot, name);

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
                      <Icon name={describeKind(kind).icon} size="md" />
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
  chat,
  runs,
  workspace,
}: {
  readonly slot: string;
  readonly viewKey: WorkbenchViewKey;
  readonly chat: IdChat | undefined;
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
        aria-label={describeKind(tab.kind === "file" ? "editor" : tab.kind).label}
      >
        <TabPanel
          tab={tab}
          viewKey={viewKey}
          connection={workspace.connection}
          workspace={workspace.workspace}
          visible={pane.shown}
          sidebarVisible={view.sidebars.includes(slot)}
          chat={chat}
          runs={runs}
          onToggleSidebar={() => workbench.dispatch(viewKey, { kind: "toggle-sidebar", slot })}
        />
      </PaneBody>
    </>
  );
}

export function WorkbenchPanel({
  connection,
  folder,
  chat,
  runs,
  stageWidth,
  covering,
  card = false,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly chat: IdChat | undefined;
  readonly runs: readonly ChatsRunView[] | undefined;
  readonly stageWidth: number;
  readonly covering: boolean;
  readonly card?: boolean;
}): ReactElement | null {
  const viewKey: WorkbenchViewKey = folder;
  const view = useWorkbenchViewState(viewKey);
  const frame = useWorkbenchFrame(viewKey);
  const panelRef = useRef<HTMLElement | null>(null);
  const drag = useRef<{ readonly from: number; next: number } | undefined>(undefined);
  const stage = stageWidth > 0 ? stageWidth : 2 * WORKBENCH_CENTER_WIDTH_MIN;
  const bounds = workbenchWidthBounds(stage, frame.chatMin);
  const panelWidth = clampWorkbenchWidthToBounds(view.width.pixels, bounds);
  const separator = workbenchSeparatorValue(panelWidth, stage, bounds);

  useMountEffect(() => holdTabs(viewKey, connection));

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
    <WorkbenchSlot
      slot={pane.content}
      viewKey={viewKey}
      chat={chat}
      runs={runs}
      workspace={workspace}
    />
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
          workbenchStyles.panelSurface,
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

              if (commit && current.next !== current.from) setWidth(current.next);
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
