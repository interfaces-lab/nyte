import type { Connection } from "@nyte-ai/sdk/connect";
import { create, props } from "@stylexjs/stylex";
import { createContext, use } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement, ReactNode, Ref } from "react";
import type { PaneMetrics } from "../layout/geometry.ts";
import { PaneLayout } from "../layout/pane-layout.tsx";
import type { DropPreview, PaneLayoutHandle } from "../layout/pane-layout.tsx";
import type { Edge, LayoutAction } from "../layout/tree.ts";
import { CARD_GAP, cardDrop, cardPane } from "../chrome/pane-chrome.tsx";
import { usePersisted } from "../lib/persisted.ts";
import { preferences } from "../theme/appearance-store.ts";
import type { PaneStyle } from "../theme/appearance-store.ts";
import type { DocumentDiagnostics } from "../language/diagnostics.ts";
import type { DocumentHandle } from "./document-handle.ts";
import { EditorPane } from "./editor.tsx";
import type { DefinitionTarget } from "../language/lsp.ts";
import type { DeviceSettings } from "./settings/device.ts";
import { MAX_PANES, activeTab } from "./split-layout.ts";
import type { DiffStyle, Pane, PaneTabs, SplitLayout, Tab } from "./split-layout.ts";
import type { WorkspaceFeed } from "./workspace-feed.ts";
import type { DocumentSymbol } from "../language/symbols.ts";
import type { DropTarget } from "./tab-drag.ts";

interface StageCallbacks {
  readonly onLayoutAction: (action: LayoutAction<PaneTabs>) => void;
  readonly onActivateTab: (paneId: string, key: string) => void;
  readonly onPinTab: (paneId: string, key: string) => void;
  readonly onCloseTabs: (paneId: string, keys: readonly string[]) => void;
  readonly onTabPointerDown: (
    paneId: string,
    tab: Tab,
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
  readonly onOpenFile: (paneId: string, path: string) => void;
  readonly onOpenDiff: (paneId: string, path: string) => void;
  readonly onNavigate: (paneId: string, target: DefinitionTarget, inSplit: boolean) => void;
  readonly onSetDiffStyle: (paneId: string, key: string, style: DiffStyle) => void;
  readonly onSplit: (paneId: string, edge: Edge) => void;
  readonly onClosePane: (paneId: string) => void;
  readonly onQuickOpen: () => void;
  /** Given while the folder holds nothing to open. */
  readonly onNewFile?: () => void;
  readonly onToggleTerminal: () => void;
  readonly onToggleChat?: () => void;
  readonly onCloseFind: () => void;
  readonly onToggleFindReplace: () => void;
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

interface StageProps {
  readonly connection: Connection;
  readonly folder: string;
  readonly settings: DeviceSettings;
  readonly feed: Pick<WorkspaceFeed, "subscribe" | "get">;
  readonly files: readonly string[];
  readonly changedPaths: ReadonlySet<string>;
  readonly findOpen: boolean;
  readonly findReplace: boolean;
  readonly dropTarget: DropTarget | null;
  readonly dragging: DraggingTab | null;
  readonly symbols: ReadonlyMap<string, readonly DocumentSymbol[]>;
  readonly terminalOpen: boolean;
  readonly chatOpen?: boolean;
  readonly chatMark?: ReactNode;
  readonly terminalHost: (id: string) => HTMLElement;
  readonly callbacks: StageCallbacks;
}

const Stage = createContext<StageProps | undefined>(undefined);

const COMFORTABLE: PaneMetrics = {
  gap: CARD_GAP.comfortable,
  min: { width: 240, height: 160 },
  strict: true,
};

const METRICS: Record<PaneStyle, PaneMetrics> = {
  comfortable: COMFORTABLE,
  compact: { ...COMFORTABLE, gap: CARD_GAP.compact },
};

function paneLabel(pane: Pane): string {
  const tab = activeTab(pane);

  return tab === undefined ? "Editor pane" : tab.kind === "terminal" ? tab.title : tab.path;
}

function renderPane(pane: Pane): ReactNode {
  return <StagePane pane={pane} />;
}

export function PaneStage({
  layout,
  ref,
  ...stage
}: StageProps & {
  readonly layout: SplitLayout;
  readonly ref?: Ref<PaneLayoutHandle>;
}): ReactElement {
  const { dropTarget, callbacks } = stage;
  const metrics = METRICS[usePersisted(preferences.paneStyle)];
  const drop: DropPreview | null =
    dropTarget?.kind === "pane" ? { group: dropTarget.paneId, edge: dropTarget.zone } : null;

  return (
    <div data-editor-stage="" {...props(styles.stage)}>
      <Stage value={stage}>
        <PaneLayout
          layout={layout}
          onAction={callbacks.onLayoutAction}
          renderPane={renderPane}
          paneLabel={paneLabel}
          metrics={metrics}
          separatorLabel="Resize editor panes"
          drop={drop}
          onSplit={callbacks.onSplit}
          onClose={callbacks.onClosePane}
          maxGroups={MAX_PANES}
          ref={ref}
          paneStyle={cardPane}
          dropStyle={cardDrop}
        />
      </Stage>
    </div>
  );
}

function StagePane({ pane }: { readonly pane: Pane }): ReactElement {
  const stage = use(Stage);

  if (stage === undefined) throw new Error("An editor pane renders inside PaneStage.");
  const { callbacks, dropTarget, dragging } = stage;
  const id = pane.id;

  return (
    <EditorPane
      connection={stage.connection}
      folder={stage.folder}
      settings={stage.settings}
      pane={pane}
      feed={stage.feed}
      files={stage.files}
      changedPaths={stage.changedPaths}
      findOpen={stage.findOpen}
      findReplace={stage.findReplace}
      dropTarget={dropTarget !== null && dropTarget.paneId === id ? dropTarget : null}
      draggingKey={dragging !== null && dragging.paneId === id ? dragging.key : null}
      onActivateTab={(key) => callbacks.onActivateTab(id, key)}
      onPinTab={(key) => callbacks.onPinTab(id, key)}
      onCloseTabs={(keys) => callbacks.onCloseTabs(id, keys)}
      onTabPointerDown={(tab, event) => callbacks.onTabPointerDown(id, tab, event)}
      onOpenFile={(path) => callbacks.onOpenFile(id, path)}
      onOpenDiff={(path) => callbacks.onOpenDiff(id, path)}
      onNavigate={(target, inSplit) => callbacks.onNavigate(id, target, inSplit)}
      onSetDiffStyle={(key, style) => callbacks.onSetDiffStyle(id, key, style)}
      onQuickOpen={callbacks.onQuickOpen}
      onNewFile={callbacks.onNewFile}
      onCloseFind={callbacks.onCloseFind}
      onToggleFindReplace={callbacks.onToggleFindReplace}
      onDiagnosticsChange={(path, diagnostics) =>
        callbacks.onDiagnosticsChange(id, path, diagnostics)
      }
      symbols={stage.symbols}
      onSymbolsChange={(path, symbols) => callbacks.onSymbolsChange(id, path, symbols)}
      onDocumentOpened={(path, document) => callbacks.onDocumentOpened(id, path, document)}
      onDocumentClosed={(path) => callbacks.onDocumentClosed(id, path)}
      terminalOpen={stage.terminalOpen}
      terminalHost={stage.terminalHost}
      onToggleTerminal={callbacks.onToggleTerminal}
      {...(callbacks.onToggleChat === undefined
        ? {}
        : {
            chat: {
              open: stage.chatOpen === true,
              mark: stage.chatMark,
              onToggle: callbacks.onToggleChat,
            },
          })}
    />
  );
}

const styles = create({
  stage: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
});
