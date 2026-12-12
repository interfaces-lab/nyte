import type { Connection } from "@nyte-ai/sdk/connect";
import { create, props } from "@stylexjs/stylex";
import { Fragment, useRef } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement } from "react";
import type { DocumentDiagnostics, DocumentHandle } from "./document.tsx";
import { EditorPane } from "./editor.tsx";
import type { DefinitionTarget } from "./lsp.ts";
import { ResizeSash } from "./resize-sash.tsx";
import type { DeviceSettings } from "./settings/device.ts";
import { findPane, listPanes } from "./split-layout.ts";
import type {
  DiffStyle,
  LayoutNode,
  Split,
  SplitDirection,
  SplitLayout,
  Tab,
} from "./split-layout.ts";
import type { CursorLocation } from "./status-bar.tsx";
import type { DocumentSymbol } from "./symbols.ts";
import type { DropTarget } from "./tab-drag.ts";

interface StageCallbacks {
  readonly onShowSidebar: () => void;
  readonly onFocusPane: (paneId: string) => void;
  readonly onActivateTab: (paneId: string, key: string) => void;
  readonly onPinTab: (paneId: string, key: string) => void;
  readonly onCloseTab: (paneId: string, key: string) => void;
  readonly onTabPointerDown: (
    paneId: string,
    tab: Tab,
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
  readonly onOpenFile: (paneId: string, path: string) => void;
  readonly onOpenDiff: (paneId: string, path: string) => void;
  readonly onNavigate: (paneId: string, target: DefinitionTarget, inSplit: boolean) => void;
  readonly onSetDiffStyle: (paneId: string, key: string, style: DiffStyle) => void;
  readonly onSplit: (paneId: string, direction: SplitDirection) => void;
  readonly onToggleZoom: (paneId: string) => void;
  readonly onClosePane: (paneId: string) => void;
  readonly onResizeSplit: (splitId: string, weights: readonly number[]) => void;
  readonly onQuickOpen: () => void;
  readonly onCloseFind: () => void;
  readonly onToggleFindReplace: () => void;
  readonly onCursorChange: (paneId: string, path: string, cursor: CursorLocation | null) => void;
  readonly onDiagnosticsChange: (
    paneId: string,
    path: string,
    diagnostics: DocumentDiagnostics,
  ) => void;
  readonly onSymbolsChange: (
    paneId: string,
    path: string,
    symbols: readonly DocumentSymbol[],
  ) => void;
  readonly onDocumentOpened: (paneId: string, path: string, document: DocumentHandle) => void;
  readonly onDocumentClosed: (paneId: string, path: string) => void;
}

interface DraggingTab {
  readonly paneId: string;
  readonly key: string;
}

export function PaneStage({
  connection,
  folder,
  settings,
  layout,
  files,
  changedPaths,
  sidebarCollapsed,
  findOpen,
  findReplace,
  dropTarget,
  dragging,
  hidden,
  callbacks,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly settings: DeviceSettings;
  readonly layout: SplitLayout;
  readonly files: readonly string[];
  readonly changedPaths: ReadonlySet<string>;
  readonly sidebarCollapsed: boolean;
  readonly findOpen: boolean;
  readonly findReplace: boolean;
  readonly dropTarget: DropTarget | null;
  readonly dragging: DraggingTab | null;
  readonly hidden: boolean;
  readonly callbacks: StageCallbacks;
}): ReactElement {
  const panes = listPanes(layout.root);
  const paneCount = panes.length;
  const leadingId = panes[0]?.id;
  const zoomed = layout.zoomedId === null ? undefined : findPane(layout, layout.zoomedId);

  return (
    <div hidden={hidden} {...props(styles.stage)}>
      <SplitTreeNode
        connection={connection}
        folder={folder}
        settings={settings}
        node={zoomed ?? layout.root}
        focusedId={zoomed?.id ?? layout.focusedId}
        zoomed={zoomed !== undefined}
        topEdge
        leadingId={zoomed?.id ?? leadingId}
        paneCount={paneCount}
        files={files}
        changedPaths={changedPaths}
        sidebarCollapsed={sidebarCollapsed}
        findOpen={findOpen}
        findReplace={findReplace}
        dropTarget={dropTarget}
        dragging={dragging}
        callbacks={callbacks}
      />
    </div>
  );
}

function SplitTreeNode({
  connection,
  folder,
  settings,
  node,
  focusedId,
  zoomed,
  topEdge,
  leadingId,
  paneCount,
  files,
  changedPaths,
  sidebarCollapsed,
  findOpen,
  findReplace,
  dropTarget,
  dragging,
  callbacks,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly settings: DeviceSettings;
  readonly node: LayoutNode;
  readonly focusedId: string;
  readonly zoomed: boolean;
  readonly topEdge: boolean;
  readonly leadingId: string | undefined;
  readonly paneCount: number;
  readonly files: readonly string[];
  readonly changedPaths: ReadonlySet<string>;
  readonly sidebarCollapsed: boolean;
  readonly findOpen: boolean;
  readonly findReplace: boolean;
  readonly dropTarget: DropTarget | null;
  readonly dragging: DraggingTab | null;
  readonly callbacks: StageCallbacks;
}): ReactElement {
  if (node.kind === "pane") {
    return (
      <EditorPane
        connection={connection}
        folder={folder}
        settings={settings}
        pane={node}
        paneCount={paneCount}
        focused={node.id === focusedId}
        zoomed={zoomed}
        topEdge={topEdge}
        files={files}
        changedPaths={changedPaths}
        leadingInset={sidebarCollapsed && node.id === leadingId}
        findOpen={findOpen}
        findReplace={findReplace}
        dropTarget={dropTarget !== null && dropTarget.paneId === node.id ? dropTarget : null}
        draggingKey={dragging !== null && dragging.paneId === node.id ? dragging.key : null}
        onShowSidebar={callbacks.onShowSidebar}
        onFocus={() => callbacks.onFocusPane(node.id)}
        onActivateTab={(key) => callbacks.onActivateTab(node.id, key)}
        onPinTab={(key) => callbacks.onPinTab(node.id, key)}
        onCloseTab={(key) => callbacks.onCloseTab(node.id, key)}
        onTabPointerDown={(tab, event) => callbacks.onTabPointerDown(node.id, tab, event)}
        onOpenFile={(path) => callbacks.onOpenFile(node.id, path)}
        onOpenDiff={(path) => callbacks.onOpenDiff(node.id, path)}
        onNavigate={(target, inSplit) => callbacks.onNavigate(node.id, target, inSplit)}
        onSetDiffStyle={(key, style) => callbacks.onSetDiffStyle(node.id, key, style)}
        onSplit={(direction) => callbacks.onSplit(node.id, direction)}
        onToggleZoom={() => callbacks.onToggleZoom(node.id)}
        onClosePane={() => callbacks.onClosePane(node.id)}
        onQuickOpen={callbacks.onQuickOpen}
        onCloseFind={callbacks.onCloseFind}
        onToggleFindReplace={callbacks.onToggleFindReplace}
        onCursorChange={(path, cursor) => callbacks.onCursorChange(node.id, path, cursor)}
        onDiagnosticsChange={(path, diagnostics) =>
          callbacks.onDiagnosticsChange(node.id, path, diagnostics)
        }
        onSymbolsChange={(path, symbols) => callbacks.onSymbolsChange(node.id, path, symbols)}
        onDocumentOpened={(path, document) => callbacks.onDocumentOpened(node.id, path, document)}
        onDocumentClosed={(path) => callbacks.onDocumentClosed(node.id, path)}
      />
    );
  }

  return (
    <SplitGroup
      connection={connection}
      folder={folder}
      settings={settings}
      split={node}
      focusedId={focusedId}
      topEdge={topEdge}
      leadingId={leadingId}
      paneCount={paneCount}
      files={files}
      changedPaths={changedPaths}
      sidebarCollapsed={sidebarCollapsed}
      findOpen={findOpen}
      findReplace={findReplace}
      dropTarget={dropTarget}
      dragging={dragging}
      callbacks={callbacks}
    />
  );
}

function SplitGroup({
  connection,
  folder,
  settings,
  split,
  focusedId,
  topEdge,
  leadingId,
  paneCount,
  files,
  changedPaths,
  sidebarCollapsed,
  findOpen,
  findReplace,
  dropTarget,
  dragging,
  callbacks,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly settings: DeviceSettings;
  readonly split: Split;
  readonly focusedId: string;
  readonly topEdge: boolean;
  readonly leadingId: string | undefined;
  readonly paneCount: number;
  readonly files: readonly string[];
  readonly changedPaths: ReadonlySet<string>;
  readonly sidebarCollapsed: boolean;
  readonly findOpen: boolean;
  readonly findReplace: boolean;
  readonly dropTarget: DropTarget | null;
  readonly dragging: DraggingTab | null;
  readonly callbacks: StageCallbacks;
}): ReactElement {
  const groupRef = useRef<HTMLDivElement>(null);
  const dragSnapshot = useRef<{
    readonly span: number;
    readonly initial: readonly number[];
    readonly total: number;
    readonly first: number;
    readonly pairTotal: number;
  } | null>(null);
  const horizontal = split.direction === "right";

  return (
    <div ref={groupRef} {...props(styles.split, horizontal ? styles.splitRow : styles.splitColumn)}>
      {split.children.map((child, index) => (
        <Fragment key={child.node.id}>
          {index > 0 && (
            <ResizeSash
              orientation={horizontal ? "vertical" : "horizontal"}
              label={horizontal ? "Resize horizontal split" : "Resize vertical split"}
              onStart={() => {
                const container = groupRef.current;

                if (container === null) {
                  dragSnapshot.current = null;

                  return 0;
                }
                const rect = container.getBoundingClientRect();
                const span = horizontal ? rect.width : rect.height;
                const initial = split.children.map((item) => item.weight);
                const total = initial.reduce((sum, value) => sum + value, 0);
                const first = initial[index - 1] ?? 1;
                const second = initial[index] ?? 1;

                dragSnapshot.current = {
                  span,
                  initial,
                  total,
                  first,
                  pairTotal: first + second,
                };

                return first;
              }}
              onDrag={(delta) => {
                const snap = dragSnapshot.current;

                if (snap === null || snap.span <= 0) return;
                const deltaWeight = (delta / snap.span) * snap.total;
                const nextFirst = Math.max(
                  0.15,
                  Math.min(snap.pairTotal - 0.15, snap.first + deltaWeight),
                );
                const nextSecond = snap.pairTotal - nextFirst;
                const nextWeights = snap.initial.map((value, idx) =>
                  idx === index - 1 ? nextFirst : idx === index ? nextSecond : value,
                );

                callbacks.onResizeSplit(split.id, nextWeights);
              }}
            />
          )}
          <div {...props(styles.slot, styles.slotWeight(child.weight))}>
            <SplitTreeNode
              connection={connection}
              folder={folder}
              settings={settings}
              node={child.node}
              focusedId={focusedId}
              zoomed={false}
              topEdge={horizontal ? topEdge : topEdge && index === 0}
              leadingId={leadingId}
              paneCount={paneCount}
              files={files}
              changedPaths={changedPaths}
              sidebarCollapsed={sidebarCollapsed}
              findOpen={findOpen}
              findReplace={findReplace}
              dropTarget={dropTarget}
              dragging={dragging}
              callbacks={callbacks}
            />
          </div>
        </Fragment>
      ))}
    </div>
  );
}

const styles = create({
  stage: {
    display: { default: "flex", ":is([hidden])": "none" },
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  split: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  splitRow: { flexDirection: "row" },
  splitColumn: { flexDirection: "column" },
  slot: {
    display: "flex",
    flexBasis: 0,
    minWidth: 0,
    minHeight: 0,
  },
  slotWeight: (weight: number) => ({ flexGrow: weight }),
});
