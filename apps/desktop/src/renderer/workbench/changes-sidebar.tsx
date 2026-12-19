import { space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { FileTree, useFileTree } from "@nyte-ai/ui/trees/react";
import { create, props } from "@stylexjs/stylex";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { Input } from "@nyte-ai/ui/input";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { Button } from "@nyte-ai/ui/button";
import { Checkbox } from "@nyte-ai/ui/checkbox";
import { workbench } from "./tokens.stylex.ts";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { changeSelectionSummary, filesChangedLabel, filterChangePaths } from "./change-tree.ts";
import type { ChangeStatus } from "./change-tree.ts";
import type { ViewedState } from "./changes-viewed.ts";
import type { LineStat } from "@nyte-ai/sdk/view";
import { PIERRE_TREE_CSS } from "@nyte-ai/ui/worker-pool";
import { TreePaths } from "./tree-paths.ts";
import { treeItemHeight, treeStatus, useTreeStatusTheme } from "./tree-theme.ts";
import { workbenchStyles } from "./workbench.stylex.ts";
import { SidePanel } from "./side-panel.tsx";

export interface ChangesSidebarFile {
  readonly path: string;
  readonly status?: ChangeStatus;
  readonly stat: LineStat;
  readonly viewed: ViewedState;
}

type ViewedFilterMode = "all" | "viewed" | "not-viewed";

const STATUS_FILTERS: readonly { readonly value: ChangeStatus; readonly label: string }[] = [
  { value: "added", label: "Added" },
  { value: "modified", label: "Modified" },
  { value: "deleted", label: "Deleted" },
  { value: "untracked", label: "Untracked" },
  { value: "conflicted", label: "Conflicted" },
];

const VIEWED_FILTERS: readonly { readonly value: ViewedFilterMode; readonly label: string }[] = [
  { value: "all", label: "All Files" },
  { value: "viewed", label: "Viewed" },
  { value: "not-viewed", label: "Not Viewed" },
];

const styles = create({
  search: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    boxSizing: "border-box",
    minHeight: workbench.headerHeight,
    paddingBlock: workbench.headerPaddingBlock,
    flexShrink: 0,
    paddingInline: space.s1,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: role.strokeQuaternary,
  },
  field: { flex: 1 },
  filterMenu: { minWidth: 0 },
  overviewTitle: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minHeight: target.min,
    paddingInline: space.s1_5,
    color: role.contentSecondary,
    fontWeight: type.weightSemibold,
  },
  overviewLabel: {
    flex: 1,
    minWidth: 0,
    overflow: "clip",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  checkbox: { marginInlineStart: space.s1 },
  tree: {
    display: "block",
    flex: 1,
    minHeight: 0,
    width: "100%",
  },
  empty: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: space.s5,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    textAlign: "center",
    textWrap: "pretty",
  },
});

type ReviewCheckboxState = "unviewed" | "viewed" | "changed" | "unknown" | "mixed";

export function ReviewCheckbox({
  state,
  label,
  onChange,
}: {
  readonly state: ReviewCheckboxState;
  readonly label: string;
  readonly onChange: (viewed: boolean) => void;
}): ReactElement {
  return (
    <Checkbox
      checked={state === "viewed"}
      indeterminate={state === "mixed"}
      aria-label={label}
      title={label}
      data-viewed-state={state}
      attention={state === "changed"}
      xstyle={styles.checkbox}
      onClick={(event) => event.stopPropagation()}
      onCheckedChange={onChange}
    />
  );
}

/**
 * The Changes view's file tree: every changed file with its status and line counts, and a
 * checkbox that marks all the shown files viewed. The user can filter it by name, by status and by
 * whether files were viewed. Clicking a file reveals it with `onRevealPath`.
 */
export function ChangesSidebar({
  files,
  activePath,
  filterInputRef,
  onRevealPath,
  onAllViewedChange,
}: {
  readonly files: readonly ChangesSidebarFile[];
  readonly activePath: string | undefined;
  readonly filterInputRef?: RefObject<HTMLInputElement | null>;
  readonly onRevealPath: (path: string) => void;
  readonly onAllViewedChange: (paths: readonly string[], viewed: boolean) => void;
}): ReactElement {
  const treeStatusTheme = useTreeStatusTheme();
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [statuses, setStatuses] = useState<readonly ChangeStatus[]>([]);
  const [viewedMode, setViewedMode] = useState<ViewedFilterMode>("all");
  const fileByPath = new Map(files.map((file) => [file.path, file]));
  const current = useRef({ fileByPath, onRevealPath });
  // oxlint-disable-next-line nyte-code/no-direct-effect -- latest files and callback for tree callbacks, which run outside render
  useLayoutEffect(() => {
    current.current = { fileByPath, onRevealPath };
  });
  const syncing = useRef(false);
  const [paths] = useState(() => new TreePaths());

  const [itemHeight] = useState(treeItemHeight);

  const { model } = useFileTree({
    paths: [],
    density: "compact",
    itemHeight,
    unsafeCSS: `${PIERRE_TREE_CSS}:host { color-scheme: inherit; }`,
    initialExpansion: "open",
    onSelectionChange: (selected) => {
      if (syncing.current) return;
      const path = selected.findLast((path) => current.current.fileByPath.has(path));

      if (path !== undefined) current.current.onRevealPath(path);
    },
    renderRowDecoration: ({ item }) => {
      const file = current.current.fileByPath.get(item.path);

      if (file?.stat.kind !== "text") return null;
      const { added, removed } = file.stat;

      return {
        text: [added > 0 ? `+${added}` : "", removed > 0 ? `-${removed}` : ""]
          .filter(Boolean)
          .join(" "),
      };
    },
  });

  const filtering = query.trim() !== "" || statuses.length > 0 || viewedMode !== "all";

  const shownPaths = filterChangePaths(files, {
    query,
    statuses,
    viewed:
      viewedMode === "all"
        ? { mode: "all" }
        : { mode: viewedMode, isViewed: (path) => fileByPath.get(path)?.viewed === "viewed" },
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- applies path changes to the imperative Pierre tree
  useLayoutEffect(() => {
    syncing.current = true;
    paths.sync(model, shownPaths);
    syncing.current = false;
  }, [model, paths, shownPaths]);
  // oxlint-disable-next-line nyte-code/no-direct-effect -- selects the active path in the imperative Pierre tree
  useLayoutEffect(() => {
    syncing.current = true;

    for (const selected of model.getSelectedPaths()) {
      if (selected !== activePath) model.getItem(selected)?.deselect();
    }

    if (activePath !== undefined) model.getItem(activePath)?.select();
    syncing.current = false;
  }, [model, shownPaths, activePath]);
  // oxlint-disable-next-line nyte-code/no-direct-effect -- pushes change statuses into the imperative Pierre tree
  useLayoutEffect(() => {
    model.setGitStatus(
      files.map((file) => {
        const added = file.stat.kind === "text" ? file.stat.added : 0;
        const removed = file.stat.kind === "text" ? file.stat.removed : 0;

        const status =
          file.status ??
          (added > 0 && removed === 0
            ? "added"
            : removed > 0 && added === 0
              ? "deleted"
              : "modified");

        return { path: file.path, status: treeStatus(status) };
      }),
    );
  }, [model, files]);

  const summary = changeSelectionSummary(
    shownPaths,
    (path) => fileByPath.get(path)?.viewed === "viewed",
  );

  return (
    <SidePanel>
      <div {...props(styles.search)}>
        <Input
          ref={filterInputRef}
          id={searchId}
          type="text"
          aria-label="Filter changed files"
          placeholder="Filter files"
          autoComplete="off"
          spellCheck={false}
          value={query}
          xstyle={styles.field}
          onValueChange={setQuery}
        />
        <Menu>
          <MenuTrigger
            render={
              <Button
                iconOnly
                icon="filters"
                aria-label="Change file filters"
                aria-pressed={filtering}
              />
            }
          />
          <MenuContent align="end" xstyle={styles.filterMenu}>
            {STATUS_FILTERS.map((option) => (
              <MenuCheckboxItem
                key={option.value}
                layout="plain"
                checked={statuses.includes(option.value)}
                closeOnClick={false}
                onCheckedChange={(checked) => {
                  setStatuses((current) =>
                    checked
                      ? [...current, option.value]
                      : current.filter((status) => status !== option.value),
                  );
                }}
              >
                {option.label}
              </MenuCheckboxItem>
            ))}
            <MenuSeparator />
            <MenuRadioGroup
              value={viewedMode}
              onValueChange={(value) => {
                const found = VIEWED_FILTERS.find((option) => option.value === value);

                if (found !== undefined) setViewedMode(found.value);
              }}
            >
              {VIEWED_FILTERS.map((option) => (
                <MenuRadioItem key={option.value} value={option.value} layout="plain">
                  {option.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      </div>
      <div {...props(text.sm, styles.overviewTitle)}>
        <span {...props(styles.overviewLabel)}>
          {filtering && shownPaths.length !== files.length
            ? `${String(shownPaths.length)} of ${filesChangedLabel(files.length)}`
            : filesChangedLabel(files.length)}
        </span>
        <ReviewCheckbox
          state={summary === "all" ? "viewed" : summary === "some" ? "mixed" : "unviewed"}
          label={summary === "all" ? "Mark all files not viewed" : "Mark all files viewed"}
          onChange={(viewed) => onAllViewedChange(shownPaths, viewed)}
        />
      </div>
      {shownPaths.length === 0 && (
        <div role="status" {...props(styles.empty)}>
          No files match this filter
        </div>
      )}
      <FileTree
        model={model}
        aria-label="Changed files"
        {...props(workbenchStyles.treeTheme, treeStatusTheme, styles.tree)}
      />
    </SidePanel>
  );
}
