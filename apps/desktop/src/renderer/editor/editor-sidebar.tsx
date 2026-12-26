import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, RefObject } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorktreeFile } from "@nyte-ai/sdk/view";
import { EDITOR } from "../workbench/base-kinds.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { SidePanel } from "../workbench/side-panel.tsx";
import { WorkspaceSearch } from "../workbench/workspace-search.tsx";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";
import { useAppearance } from "../theme/appearance-store.ts";
import { fileActions } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import { FilesExplorer } from "./files-explorer.tsx";
import type { FolderListing } from "./folder-listing.ts";
import type { DocumentSession } from "../editing/document-session.ts";

const styles = create({
  corner: {
    position: "absolute",
    insetBlockStart: 0,
    insetInlineEnd: space.s1_5,
    zIndex: 1,
    display: "flex",
    alignItems: "center",
    gap: space.s0_5,
    height: control.heightXl,
  },
  sidebarBody: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  search: { paddingBlockStart: `calc(${control.heightXl} - ${space.s2})` },
  hidden: { display: "none" },
});

type SidebarTabName = "explorer" | "search";

interface SidebarTab {
  readonly tab: SidebarTabName;
  readonly searchOpened: boolean;
  readonly select: (tab: SidebarTabName) => void;
  readonly show: (tab: SidebarTabName) => void;
}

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
    <div {...props(styles.corner)}>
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
        aria-label={`${EDITOR.label} Sidebar`}
        pressed={explorerShown}
        onPressedChange={onToggle}
      >
        <PanelToggleIcon side="right" visible={explorerShown} />
      </Toggle>
    </div>
  );
}

export function EditorSidebar({
  connection,
  viewKey,
  workspace,
  files,
  changes,
  outline,
  sidebar,
  searchRef,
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
    readonly document: DocumentSession | undefined;
  };
  readonly sidebar: SidebarTab;
  readonly searchRef: RefObject<HTMLDivElement | null>;
  readonly shown: boolean;
  readonly onCopyPath: (path: string) => void;
}): ReactElement {
  const { uiFontSize } = useAppearance();

  return (
    <SidePanel side="end">
      <aside
        aria-label={sidebar.tab === "search" ? "Search" : "Explorer"}
        {...props(styles.sidebarBody)}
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
            onSearch={() => sidebar.show("search")}
            onCopyPath={onCopyPath}
          />
        </div>
        <div
          ref={searchRef}
          {...props(styles.sidebarBody, styles.search, sidebar.tab !== "search" && styles.hidden)}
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
