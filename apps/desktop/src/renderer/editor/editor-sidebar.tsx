import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, RefObject } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorktreeFile } from "@nyte-ai/sdk/view";
import { WORKBENCH_KINDS } from "../workbench/model.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { SidePanel } from "../workbench/side-panel.tsx";
import { WorkspaceSearch } from "../workbench/workspace-search.tsx";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";
import { useAppearance } from "../theme/appearance-store.ts";
import { fileActions } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import { FilesExplorer } from "./files-explorer.tsx";
import type { ExplorerHandle } from "./files-explorer.tsx";
import type { FolderListing } from "./folder-listing.ts";
import type { OutlineSymbol } from "./outline.ts";

const styles = create({
  explorer: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  sidebarBody: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  hidden: { display: "none" },
});

/** The views the editor's sidebar switches between. */
export type SidebarTabName = "explorer" | "search";

/** The sidebar's selected view, and whether its search has opened once. */
export interface SidebarTab {
  readonly tab: SidebarTabName;
  readonly searchOpened: boolean;
  readonly select: (tab: SidebarTabName) => void;
  /** Opens the sidebar on `tab`, taking the keyboard there. */
  readonly show: (tab: SidebarTabName) => void;
}

/** Tracks the sidebar's view, which falls back to the explorer whenever the file store reveals a file. */
export function useSidebarTab({
  revealRevision,
  searchRef,
  showSidebar,
}: {
  readonly revealRevision: number;
  readonly searchRef: RefObject<HTMLDivElement | null>;
  readonly showSidebar: () => void;
}): SidebarTab {
  const [sidebarSelection, setSidebarSelection] = useState<{
    readonly revision: number;
    readonly tab: SidebarTabName;
  }>({ revision: revealRevision, tab: "explorer" });

  const sidebar = sidebarSelection.revision === revealRevision ? sidebarSelection.tab : "explorer";

  const [searchOpened, setSearchOpened] = useState(false);

  const select = (tab: SidebarTabName): void => {
    if (tab === "search") setSearchOpened(true);
    setSidebarSelection({ revision: revealRevision, tab });
  };

  return {
    tab: sidebar,
    searchOpened,
    select,
    show: (tab) => {
      showSidebar();
      select(tab);

      if (tab === "search") {
        requestAnimationFrame(() => searchRef.current?.querySelector("input")?.focus());
      }
    },
  };
}

/** The toolbar's search and sidebar toggles. */
export function SidebarToggles({
  explorerShown,
  sidebar,
  onToggle,
}: {
  readonly explorerShown: boolean;
  readonly sidebar: SidebarTab;
  readonly onToggle: () => void;
}): ReactElement {
  return (
    <>
      <Toggle
        size="sm"
        iconOnly
        icon="search"
        aria-label="Search Files"
        pressed={explorerShown && sidebar.tab === "search"}
        onPressedChange={(pressed) =>
          pressed ? sidebar.show("search") : sidebar.select("explorer")
        }
      />
      <Toggle
        size="sm"
        iconOnly
        indicator="glyph"
        aria-label={`${WORKBENCH_KINDS.editor.label} Sidebar`}
        pressed={explorerShown}
        onPressedChange={onToggle}
      >
        <PanelToggleIcon side="right" visible={explorerShown} />
      </Toggle>
    </>
  );
}

/** The editor's side panel: the explorer with the active file's outline, and the folder search. */
export function EditorSidebar({
  connection,
  viewKey,
  workspace,
  files,
  changes,
  outline,
  sidebar,
  searchRef,
  explorer,
  shown,
  onCopyPath,
}: {
  readonly connection: Connection;
  readonly viewKey: WorkbenchViewKey;
  readonly workspace: SelectedWorkspace;
  readonly files: FolderListing;
  readonly changes: readonly WorktreeFile[];
  readonly outline: {
    readonly file: FileTab | undefined;
    readonly symbols: readonly OutlineSymbol[];
  };
  readonly sidebar: SidebarTab;
  readonly searchRef: RefObject<HTMLDivElement | null>;
  readonly explorer: RefObject<ExplorerHandle | null>;
  readonly shown: boolean;
  readonly onCopyPath: (path: string) => void;
}): ReactElement {
  const { uiFontSize } = useAppearance();

  return (
    <SidePanel side="end">
      <aside
        aria-label={sidebar.tab === "search" ? "Search" : "Explorer"}
        {...props(styles.explorer)}
      >
        <div {...props(styles.sidebarBody, sidebar.tab !== "explorer" && styles.hidden)}>
          <FilesExplorer
            key={uiFontSize}
            connection={connection}
            viewKey={viewKey}
            workspace={workspace}
            files={files}
            changes={changes}
            outline={outline}
            handle={explorer}
            onSearch={() => sidebar.show("search")}
            onCopyPath={onCopyPath}
          />
        </div>
        <div
          ref={searchRef}
          {...props(styles.sidebarBody, sidebar.tab !== "search" && styles.hidden)}
        >
          {sidebar.searchOpened && (
            <WorkspaceSearch
              active={shown && sidebar.tab === "search"}
              onOpen={(location) =>
                fileActions.open(viewKey, {
                  path: location.path,
                  target: {
                    kind: "match",
                    line: location.line,
                    column: location.column,
                    length: location.length,
                  },
                })
              }
            />
          )}
        </div>
      </aside>
    </SidePanel>
  );
}
