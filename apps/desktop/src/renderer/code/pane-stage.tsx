import type { Connection } from "@nyte-ai/sdk/connect";
import { create, props } from "@stylexjs/stylex";
import { createContext, use } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from "react";
import type { PaneMetrics } from "../layout/geometry.ts";
import { PaneLayout } from "../layout/pane-layout.tsx";
import type { DropPreview } from "../layout/pane-layout.tsx";
import type { Edge, LayoutAction } from "../layout/tree.ts";
import { CARD_GAP, cardDrop, cardPane } from "../shell/pane-chrome.tsx";
import type { DocumentDiagnostics, DocumentHandle } from "./document.tsx";
import { EditorPane } from "./editor.tsx";
import type { DefinitionTarget } from "./lsp.ts";
import type { DeviceSettings } from "./settings/device.ts";
import { MAX_PANES, activeTab } from "./split-layout.ts";
import type { DiffStyle, Pane, PaneTabs, SplitLayout, Tab } from "./split-layout.ts";
import type { DocumentSymbol } from "./symbols.ts";
import type { DropTarget } from "./tab-drag.ts";

interface StageCallbacks {
  /** A focus, a resize or a zoom the layout's view asks for. */
  readonly onLayoutAction: (action: LayoutAction<PaneTabs>) => void;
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
  readonly onSplit: (paneId: string, edge: Edge) => void;
  readonly onClosePane: (paneId: string) => void;
  readonly onQuickOpen: () => void;
  readonly onToggleTerminal: () => void;
  /** Shows or hides the docked chat; a window without one leaves the toggle out. */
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
  readonly files: readonly string[];
  readonly changedPaths: ReadonlySet<string>;
  readonly findOpen: boolean;
  readonly findReplace: boolean;
  readonly dropTarget: DropTarget | null;
  readonly dragging: DraggingTab | null;
  /** The outline of each open file, by path. */
  readonly symbols: ReadonlyMap<string, readonly DocumentSymbol[]>;
  /** Whether any pane shows a terminal. */
  readonly terminalOpen: boolean;
  /** Whether the docked chat shows. */
  readonly chatOpen?: boolean;
  /** The element the terminal with this ID draws in. */
  readonly terminalHost: (id: string) => HTMLElement;
  readonly callbacks: StageCallbacks;
}

const Stage = createContext<StageProps | undefined>(undefined);

const METRICS: PaneMetrics = { gap: CARD_GAP, min: { width: 240, height: 160 } };

function paneLabel(pane: Pane): string {
  const tab = activeTab(pane);

  return tab === undefined ? "Editor pane" : tab.kind === "terminal" ? tab.title : tab.path;
}

function renderPane(pane: Pane): ReactNode {
  return <StagePane pane={pane} />;
}

/**
 * The editor's panes, as cards on the window: the shared pane layout places them, parts them with
 * its separators and draws where a dragged tab would land.
 */
export function PaneStage({
  layout,
  hidden,
  ...stage
}: StageProps & {
  readonly layout: SplitLayout;
  readonly hidden: boolean;
}): ReactElement {
  const { dropTarget, callbacks } = stage;
  const drop: DropPreview | null =
    dropTarget?.kind === "pane" ? { group: dropTarget.paneId, edge: dropTarget.zone } : null;

  return (
    <div data-editor-stage="" hidden={hidden} {...props(styles.stage)}>
      <Stage value={stage}>
        <PaneLayout
          layout={layout}
          onAction={callbacks.onLayoutAction}
          renderPane={renderPane}
          paneLabel={paneLabel}
          metrics={METRICS}
          separatorLabel="Resize editor panes"
          drop={drop}
          onSplit={callbacks.onSplit}
          onClose={callbacks.onClosePane}
          maxGroups={MAX_PANES}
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
      files={stage.files}
      changedPaths={stage.changedPaths}
      findOpen={stage.findOpen}
      findReplace={stage.findReplace}
      dropTarget={dropTarget !== null && dropTarget.paneId === id ? dropTarget : null}
      draggingKey={dragging !== null && dragging.paneId === id ? dragging.key : null}
      onActivateTab={(key) => callbacks.onActivateTab(id, key)}
      onPinTab={(key) => callbacks.onPinTab(id, key)}
      onCloseTab={(key) => callbacks.onCloseTab(id, key)}
      onTabPointerDown={(tab, event) => callbacks.onTabPointerDown(id, tab, event)}
      onOpenFile={(path) => callbacks.onOpenFile(id, path)}
      onOpenDiff={(path) => callbacks.onOpenDiff(id, path)}
      onNavigate={(target, inSplit) => callbacks.onNavigate(id, target, inSplit)}
      onSetDiffStyle={(key, style) => callbacks.onSetDiffStyle(id, key, style)}
      onQuickOpen={callbacks.onQuickOpen}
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
        : { chat: { open: stage.chatOpen === true, onToggle: callbacks.onToggleChat } })}
    />
  );
}

const styles = create({
  stage: {
    display: { default: "flex", ":is([hidden])": "none" },
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
});
