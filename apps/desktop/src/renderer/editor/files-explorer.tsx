import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { FileTree } from "@nyte-ai/ui/trees/react";
import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { selectionWithin } from "@nyte-ai/ui/selection";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type { WorktreeFile } from "../workbench/change-scopes.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { workspaceFile } from "../workbench/paths.ts";
import { fileRow } from "../workbench/tree-paths.ts";
import { treeStatus } from "../workbench/tree-theme.ts";
import { workbenchStyles } from "../workbench/workbench.stylex.ts";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";
import { treePaths, useShownPaths } from "./explorer-paths.ts";
import type { Scope } from "./explorer-paths.ts";
import { useExplorerTree } from "./explorer-tree.ts";
import { fileActions, useFileTabs } from "./file-store.ts";
import type { FolderListing } from "./folder-listing.ts";

/** The chat folder's files as a tree: a click previews a file, a double-click keeps it open. */
export function FilesExplorer({
  viewKey,
  workspace,
  files,
  changes,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly workspace: SelectedWorkspace;
  readonly files: FolderListing;
  readonly changes: readonly WorktreeFile[];
}): ReactElement {
  const tabs = useFileTabs(viewKey);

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

  const { model } = useExplorerTree();

  const openFromTree = (event: Event, preview: boolean): void => {
    const row = fileRow(event);

    if (row === undefined || selectionWithin(row)) return;
    const file = files.data?.find((candidate) => candidate.displayPath === row.dataset.itemPath);

    if (file?.kind === "file") fileActions.open(viewKey, { path: file.path, preview });
  };

  const activePath =
    tabs.active === undefined
      ? undefined
      : workspaceFile(tabs.active.path, [workspace.path])?.relative;

  const { collapseFolders } = useShownPaths({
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

          if (event.key === "Enter") openFromTree(event.nativeEvent, true);
        }}
        {...props(workbenchStyles.treeTheme, styles.tree, unmatched && styles.hidden)}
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
