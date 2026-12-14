import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { FileTree } from "@nyte-ai/ui/trees/react";
import { create, props } from "@stylexjs/stylex";
import { useImperativeHandle, useLayoutEffect, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement, RefObject } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { selectionWithin } from "@nyte-ai/ui/selection";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type { WorktreeFile } from "@nyte-ai/sdk/view";
import { setWorkbenchDrag } from "../composer/file-drop.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { workspaceFile } from "../workbench/paths.ts";
import { fileRow } from "../workbench/tree-paths.ts";
import { treeStatus } from "../workbench/tree-theme.ts";
import { workbenchStyles } from "../workbench/workbench.stylex.ts";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";
import { createEntry, drop, duplicate, remove, rename } from "./explorer-operations.ts";
import { treePaths, useShownPaths } from "./explorer-paths.ts";
import type { Scope } from "./explorer-paths.ts";
import { ExplorerRowMenu } from "./explorer-row-menu.tsx";
import type { RowMenuTarget } from "./explorer-row-menu.tsx";
import { useExplorerTree } from "./explorer-tree.ts";
import { FileOutline } from "./file-outline.tsx";
import { fileActions, useFileTabs } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import type { FolderListing } from "./folder-listing.ts";
import type { OutlineSymbol } from "./outline.ts";

/** What the editor asks of its explorer from outside it. */
export interface ExplorerHandle {
  /** Names a new file in the folder selected in the tree, or at the root. */
  readonly newFile: () => void;
}

/**
 * The chat folder's files as a tree: a click previews a file, a double-click keeps it open, and the
 * row menu and the header make, rename, duplicate, move and delete entries with `files.*`.
 */
export function FilesExplorer({
  connection,
  viewKey,
  workspace,
  files,
  changes,
  outline,
  handle,
  onSearch,
  onCopyPath,
}: {
  readonly connection: Connection;
  readonly viewKey: WorkbenchViewKey;
  readonly workspace: SelectedWorkspace;
  readonly files: FolderListing;
  readonly changes: readonly WorktreeFile[];
  /** The active file's outline, shown under the tree. */
  readonly outline: {
    readonly file: FileTab | undefined;
    readonly symbols: readonly OutlineSymbol[];
  };
  readonly handle: RefObject<ExplorerHandle | null>;
  readonly onSearch: () => void;
  readonly onCopyPath: (path: string) => void;
}): ReactElement {
  const tabs = useFileTabs(viewKey);
  const [rowMenu, setRowMenu] = useState<RowMenuTarget>();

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

  const { model, latest, startNaming } = useExplorerTree(
    { files: files.data, changes, workspace },
    {
      onCreate: (kind, path) => void createEntry(explorer, kind, path),
      onRename: (event) => void rename(explorer, event),
      onDrop: (event) => void drop(explorer, event),
      onRowMenu: (item, context) => {
        context.close({ restoreFocus: false });
        const at = context.anchorRect;

        setRowMenu({ item, anchor: new DOMRect(at.left, at.top, at.width, at.height) });
      },
    },
  );

  const explorer = { model, viewKey, latest, connection };

  const selectedFolder = (): string => {
    const path = model.getSelectedPaths().at(-1) ?? model.getFocusedPath();

    if (path === null || path === undefined) return "";

    return path.endsWith("/") ? path : path.slice(0, path.lastIndexOf("/") + 1);
  };

  useImperativeHandle(handle, () => ({ newFile: () => startNaming("file", selectedFolder()) }));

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
    const file = files.data?.find((candidate) => candidate.displayPath === row.dataset.itemPath);

    if (file?.kind === "file") fileActions.open(viewKey, { path: file.path, preview });
  };

  const activePath =
    tabs.active === undefined
      ? undefined
      : workspaceFile(tabs.active.path, [workspace.path])?.relative;

  const { collapseFolders, renameWhenShown } = useShownPaths({
    model,
    files: files.data,
    changes,
    scope,
    filter,
    revealPath: tabs.revealPath,
    revealRevision: tabs.revealRevision,
    activePath,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- pushes worktree statuses into the imperative Pierre tree
  useLayoutEffect(() => {
    model.setGitStatus(changes.map((file) => ({ path: file.path, status: treeStatus(file.kind) })));
  }, [model, changes]);
  const unmatched = filter !== "" && treePaths(files.data, changes, scope, filter).length === 0;

  return (
    <div {...props(styles.explorer)}>
      <div {...props(styles.header)}>
        <span title={workspace.path} {...props(truncate, styles.name)}>
          {workspace.name}
        </span>
        <div {...props(styles.actions)}>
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
          <Button
            iconOnly
            size="sm"
            icon="collapse"
            aria-label="Collapse Folders"
            onClick={collapseFolders}
          />
        </div>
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
        <div role="alert" {...props(styles.empty)}>
          Could not load files. {files.error.message}
        </div>
      )}
      {unmatched && (
        <div role="status" {...props(styles.empty)}>
          No files match {filter}
        </div>
      )}
      {scope === "changed" && changes.length === 0 && (
        <div role="status" {...props(styles.empty)}>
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
      <FileOutline viewKey={viewKey} file={outline.file} symbols={outline.symbols} />
      <ExplorerRowMenu
        target={rowMenu}
        explorer={explorer}
        startNaming={startNaming}
        duplicate={(entry) =>
          void duplicate(explorer, entry, (path) => {
            renameWhenShown(path);
            setSelection({ revision: tabs.revealRevision, scope: "all", filter: "" });
          })
        }
        remove={(entry) => void remove(explorer, entry)}
        onSearch={onSearch}
        onCopyPath={onCopyPath}
        onClose={() => setRowMenu(undefined)}
      />
    </div>
  );
}

const styles = create({
  explorer: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    flexShrink: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s2_5,
  },
  name: {
    minWidth: 0,
    color: role.contentPrimary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontWeight: type.weightMedium,
  },
  actions: { display: "flex", flexShrink: 0, gap: space.px, marginInlineStart: "auto" },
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
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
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
