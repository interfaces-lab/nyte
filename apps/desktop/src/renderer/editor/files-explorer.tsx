import { control, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import type { ContextMenuItem } from "@nyte-ai/ui/trees";
import { FileTree } from "@nyte-ai/ui/trees/react";
import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { selectionWithin } from "@nyte-ai/ui/selection";
import { toast } from "@nyte-ai/ui/toast";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import type { WorktreeFile } from "@nyte-ai/sdk/view";
import { setWorkbenchDrag } from "../composer/file-drop.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { absolutePath, workspaceFile } from "../workbench/paths.ts";
import { barePath, fileRow } from "../workbench/tree-paths.ts";
import { treeStatus } from "../workbench/tree-theme.ts";
import { workbenchStyles } from "../workbench/workbench.stylex.ts";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";
import { askToDelete, DeleteDialog } from "../editing/delete-entries.tsx";
import type { DeleteTarget } from "../editing/delete-entries.tsx";
import { duplicateEntry } from "../editing/copy-path.ts";
import { RelocateDialog } from "../language/relocate-entries.tsx";
import { treePaths, useShownPaths } from "./explorer-paths.ts";
import type { Scope } from "./explorer-paths.ts";
import { ExplorerRowMenu } from "./explorer-row-menu.tsx";
import type { RowMenuTarget } from "./explorer-row-menu.tsx";
import { useExplorerTree } from "./explorer-tree.ts";
import { FileOutline } from "./file-outline.tsx";
import { fileActions, useFileTabs } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import type { FolderListing } from "./folder-listing.ts";
import type { DocumentSession } from "../editing/document-session.ts";

export function FilesExplorer({
  connection,
  viewKey,
  workspace,
  files,
  changes,
  outline,
  onSearch,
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
  readonly onSearch: () => void;
  readonly onCopyPath: (path: string) => void;
}): ReactElement {
  const tabs = useFileTabs(viewKey);
  const [rowMenu, setRowMenu] = useState<RowMenuTarget>();
  const [trashDialog] = useState(() => createConfirmHandle<DeleteTarget>());
  const trashed = (path: string): void => {
    toast.add({ title: `Moved ${path.split("/").at(-1) ?? path} to the Trash`, timeout: 6000 });
  };

  const [selection, setSelection] = useState<{
    readonly revision: number;
    readonly scope: Scope;
    readonly filter: string;
  }>({ revision: tabs.revealRevision, scope: "all", filter: "" });

  const listing =
    selection.revision === tabs.revealRevision
      ? selection
      : { revision: tabs.revealRevision, scope: "all" as const, filter: "" };

  const scope = listing.scope;
  const filter = listing.filter;

  const { model, latest, startNaming, question } = useExplorerTree(
    { paths: files.paths, workspace, connection },
    {
      onCreated: (kind, path) => {
        if (kind === "file") {
          fileActions.open(viewKey, { path: absolutePath(path, latest.current.workspace.path) });
        }
      },
      onMoved: (moves) => {
        const folder = latest.current.workspace.path;

        fileActions.moved(
          viewKey,
          moves.map((move) => ({
            from: absolutePath(move.from, folder),
            to: absolutePath(move.to, folder),
          })),
        );
      },
      onRowMenu: (item, context) => {
        context.close({ restoreFocus: false });
        const at = context.anchorRect;

        setRowMenu({ item, anchor: new DOMRect(at.left, at.top, at.width, at.height) });
      },
    },
  );

  const selectedFolder = (): string => {
    const path = model.getSelectedPaths().at(-1) ?? model.getFocusedPath();

    if (path === null || path === undefined) return "";

    return path.endsWith("/") ? path : path.slice(0, path.lastIndexOf("/") + 1);
  };

  const openFromTree = (event: Event, preview: boolean): void => {
    if (
      event
        .composedPath()
        .some(
          (target) =>
            target instanceof HTMLElement &&
            (target.dataset.type === "context-menu-trigger" ||
              target.dataset.type === "context-menu-anchor"),
        )
    ) {
      return;
    }

    const row = fileRow(event);

    if (row === undefined || selectionWithin(row)) return;
    const path = row.dataset.itemPath;

    if (path !== undefined) {
      fileActions.open(viewKey, { path: absolutePath(path, workspace.path), preview });
    }
  };

  const duplicate = async (item: ContextMenuItem): Promise<void> => {
    const taken = new Set(latest.current.paths?.map(barePath));
    const path = barePath(item.path);
    const kind = item.kind === "file" ? "file" : "folder";
    const copy = await duplicateEntry(connection, workspace.path, path, kind, (at) =>
      taken.has(at),
    );

    if (copy === undefined) return;
    renameWhenShown(`${copy}${kind === "folder" ? "/" : ""}`);
    setSelection({ revision: tabs.revealRevision, scope: "all", filter: "" });
    if (kind === "file") {
      fileActions.open(viewKey, { path: absolutePath(copy, workspace.path), preview: true });
    }
  };

  const activePath =
    tabs.active === undefined
      ? undefined
      : workspaceFile(tabs.active.path, [workspace.path])?.relative;

  const shownPaths =
    files.paths === undefined ? undefined : treePaths(files.paths, changes, scope, filter);

  const { collapseFolders, renameWhenShown } = useShownPaths({
    model,
    paths: shownPaths,
    scope,
    filter,
    revealPath: tabs.revealPath,
    activePath,
    onRevealed: () => fileActions.revealed(viewKey),
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- pushes worktree statuses into the imperative Pierre tree
  useLayoutEffect(() => {
    model.setGitStatus(changes.map((file) => ({ path: file.path, status: treeStatus(file.kind) })));
  }, [model, changes]);
  const unmatched = filter !== "" && shownPaths?.length === 0;

  return (
    <div {...props(styles.explorer)}>
      <div {...props(styles.header)}>
        <Button
          iconOnly
          size="sm"
          icon="file-add"
          aria-label="New File"
          onClick={() => startNaming("file", selectedFolder())}
        />
        <Button
          iconOnly
          size="sm"
          icon="folder-add"
          aria-label="New Folder"
          onClick={() => startNaming("folder", selectedFolder())}
        />
        <span {...props(styles.collapse)}>
          <Button
            iconOnly
            size="sm"
            icon="collapse"
            aria-label="Collapse Folders"
            onClick={collapseFolders}
          />
        </span>
      </div>
      <div {...props(styles.filter)}>
        <InputGroup xstyle={styles.filterField}>
          <Icon name="search" size="sm" />
          <Input
            aria-label="Filter files"
            placeholder="Filter files"
            value={filter}
            onChange={(event) => setSelection({ ...listing, filter: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Escape" && filter !== "") {
                event.stopPropagation();
                setSelection({ ...listing, filter: "" });
              }

              if (event.key === "ArrowDown") {
                event.preventDefault();
                model.focusFirstItem();
              }
            }}
          />
        </InputGroup>
        <ToggleGroup
          aria-label="Show"
          xstyle={styles.scope}
          value={[scope]}
          onValueChange={(value) => {
            const next = value[0];

            if (next === "all" || next === "changed") setSelection({ ...listing, scope: next });
          }}
        >
          <Toggle value="all" size="sm" xstyle={styles.scopeOption}>
            All
          </Toggle>
          <Toggle value="changed" size="sm" xstyle={styles.scopeOption}>
            Changed <span {...props(styles.count)}>{changes.length}</span>
          </Toggle>
        </ToggleGroup>
      </div>
      {files.error !== null && (
        <div role="alert" {...props(text.sm, styles.empty)}>
          Could not load files. {files.error.message}
        </div>
      )}
      {unmatched && (
        <div role="status" {...props(text.sm, styles.empty)}>
          No files match {filter}
        </div>
      )}
      {scope === "changed" && changes.length === 0 && (
        <div role="status" {...props(text.sm, styles.empty)}>
          No changes
        </div>
      )}
      <FileTree
        model={model}
        onDragEnd={() => setWorkbenchDrag([])}
        onClick={(event: MouseEvent<HTMLElement>) => {
          if (!(event.metaKey || event.ctrlKey || event.shiftKey)) {
            openFromTree(event.nativeEvent, true);
          }
        }}
        onDoubleClick={(event: MouseEvent<HTMLElement>) => openFromTree(event.nativeEvent, false)}
        onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
          if (
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            event.shiftKey
          ) {
            return;
          }

          if (
            event.nativeEvent
              .composedPath()
              .some(
                (target) =>
                  target instanceof HTMLElement &&
                  target.matches('input, textarea, [contenteditable="true"]'),
              )
          ) {
            return;
          }

          if (event.key === "Enter") openFromTree(event.nativeEvent, true);

          if (event.key === "F2") {
            const path = model.getFocusedPath();

            if (path !== null) model.startRenaming(path);
          }
        }}
        {...props(workbenchStyles.treeTheme, styles.tree, unmatched && styles.hidden)}
      />
      <FileOutline viewKey={viewKey} file={outline.file} document={outline.document} />
      <ExplorerRowMenu
        target={rowMenu}
        model={model}
        viewKey={viewKey}
        workspace={workspace}
        startNaming={startNaming}
        duplicate={(entry) => void duplicate(entry)}
        remove={(entry) =>
          void askToDelete(
            trashDialog,
            { connection, folder: workspace.path },
            [entry.path],
            trashed,
          )
        }
        onSearch={onSearch}
        onCopyPath={onCopyPath}
        onClose={() => setRowMenu(undefined)}
      />
      <DeleteDialog
        handle={trashDialog}
        connection={connection}
        folder={workspace.path}
        onDeleted={trashed}
      />
      <RelocateDialog question={question} />
    </div>
  );
}

const styles = create({
  explorer: {
    containerType: "inline-size",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
    flexShrink: 0,
    height: control.heightXl,
    paddingInlineStart: space.s1_5,
  },
  collapse: { display: { default: "flex", "@container (max-width: 140px)": "none" } },
  filter: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.s1_5,
    flexShrink: 0,
    paddingInline: space.s2,
    paddingBlockEnd: space.s1_5,
  },
  filterField: { flexGrow: 999, flexBasis: "8rem", minWidth: 0 },
  scope: { flexGrow: 1 },
  scopeOption: { flexGrow: 1 },
  count: { fontVariantNumeric: "tabular-nums" },
  empty: {
    padding: space.s5,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
  },
  hidden: { display: "none" },
  tree: {
    display: "block",
    flex: 1,
    width: "100%",
    minHeight: 0,
    paddingBlockStart: space.s1,
    "--trees-border-radius-override": radius.indicator,
    "--trees-item-margin-x-override": "0px",
    "--trees-item-padding-x-override": "5px",
    "--trees-item-row-gap-override": "4px",
    "--trees-level-gap-override": "5px",
    "--trees-padding-inline-override": "6px",
  },
});
