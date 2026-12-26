import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { Icon, PanelToggleIcon } from "@nyte-ai/ui/icon";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import type { IconName } from "@nyte-ai/ui/icon";
import { Button } from "@nyte-ai/ui/button";
import { Toggle } from "@nyte-ai/ui/toggle";
import { useDefaultBranch, useVcsChanges, useVcsLog } from "./git.ts";
import type { GitStatus } from "./git.ts";
import type { GitComparison } from "@nyte-ai/sdk/view";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { menu, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { workbenchStyles } from "./workbench.stylex.ts";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { ChangeStats } from "../shared/change-stats.tsx";
import { ChangesCommitBar, readsWorkingTree } from "./changes-commit-bar.tsx";
import { useWorkbenchWorkspace } from "./workbench-workspace.tsx";
import { changeRows, changeTotals } from "./changes-model.ts";
import {
  branchScopeOption,
  commitScopeOptions,
  visibleTurnOptions,
  workingTreeScopeOptions,
} from "./change-scopes.ts";
import type {
  BranchReadout,
  ChangeScopeRead,
  ChangesRepository,
  ChangeScopeStats,
  ChangesScopeOption,
  TurnChangeOption,
} from "./change-scopes.ts";
import type { ChangesViewOptions } from "./changes-view-options.ts";
import { changesScopeValue } from "./model.ts";
import type { WorkbenchChangesScope } from "./model.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";

const COMMIT_PAGE_SIZE = 20;

const MAX_COMMIT_PAGES = 10;

type ChangesShortcutAction = "filter-files" | "ignore-whitespace" | "refresh";

type ShortcutEvent = Pick<
  KeyboardEvent,
  | "key"
  | "code"
  | "metaKey"
  | "ctrlKey"
  | "altKey"
  | "shiftKey"
  | "defaultPrevented"
  | "isComposing"
>;

export function changesShortcutAction(
  event: ShortcutEvent,
  mac: boolean,
): ChangesShortcutAction | undefined {
  if (event.isComposing || event.defaultPrevented) return undefined;

  if (event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey) {
    return event.code === "Semicolon" ? "ignore-whitespace" : undefined;
  }

  if (event.altKey || event.shiftKey) return undefined;

  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return undefined;
  const key = event.key.toLowerCase();

  if (key === "f") return "filter-files";

  return key === "r" ? "refresh" : undefined;
}

function changesShortcutLabel(action: ChangesShortcutAction, mac: boolean): string {
  switch (action) {
    case "filter-files":
      return mac ? "⌘F" : "Ctrl+F";
    case "ignore-whitespace":
      return mac ? "⌃⇧;" : "Ctrl+Shift+;";
    case "refresh":
      return mac ? "⌘R" : "Ctrl+R";
  }
}

const styles = create({
  scopeTriggerLayout: {
    minWidth: 0,
    maxWidth: "calc(100% - 120px)",
  },
  shrink: { minWidth: 0 },
  scopeCount: {
    color: role.contentSecondary,
    whiteSpace: "nowrap",
    fontVariantNumeric: "tabular-nums",
  },
  scopeDetail: {
    maxWidth: 160,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  scopeChevron: { display: "inline-flex", flexShrink: 0, color: role.contentQuaternary },
  scopeMenu: {
    maxHeight: `min(${menu.maxHeight}, var(--available-height))`,
  },
  branch: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
    paddingInline: space.s1_5,
    color: role.contentSecondary,
  },
  branchTag: {
    flexShrink: 0,
    paddingInline: space.s1,
    borderRadius: radius.indicator,
    backgroundColor: role.bgMutedTranslucent,
  },
  folderBadge: {
    borderRadius: radius.pill,
    backgroundColor: role.fillTertiary,
    color: role.contentPrimary,
  },
  branchCount: { flexShrink: 0, fontVariantNumeric: "tabular-nums" },
  spacer: { flex: 1, minWidth: 0 },
});

function ScopeMeta({
  stats,
  fileCount,
}: {
  readonly stats: ChangeScopeStats | undefined;
  readonly fileCount: number | undefined;
}): ReactElement | null {
  if (stats !== undefined && (stats.added > 0 || stats.removed > 0)) {
    return <ChangeStats {...stats} />;
  }

  if (fileCount === undefined) return null;

  return (
    <span {...props(styles.scopeCount)}>
      {String(fileCount)} {fileCount === 1 ? "file" : "files"}
    </span>
  );
}

function scopeIcon(scope: WorkbenchChangesScope): IconName {
  switch (scope.kind) {
    case "thread":
    case "turn":
    case "branch":
      return "git-branch";
    case "commit":
      return "git";
    default:
      return "file";
  }
}

function ScopeRadioItem({ option }: { readonly option: ChangesScopeOption }): ReactElement {
  return (
    <MenuRadioItem
      data-change-stats-control=""
      value={changesScopeValue(option.scope)}
      icon={scopeIcon(option.scope)}
      label={option.label}
      meta={
        <>
          {option.detail !== undefined && (
            <span {...props(truncate, styles.scopeDetail)}>{option.detail}</span>
          )}
          {option.read.kind !== "pending" && (
            <ScopeMeta
              stats={option.read.kind === "ready" ? option.read.stats : undefined}
              fileCount={option.read.fileCount}
            />
          )}
        </>
      }
    >
      {option.label}
    </MenuRadioItem>
  );
}

function useRecordedTotals(comparison: GitComparison | undefined, enabled: boolean) {
  const browsed = useWorkbenchWorkspace();

  const recorded = useVcsChanges(
    browsed.kind === "ready" ? browsed.connection : undefined,
    browsed.kind === "ready" ? browsed.workspace.path : undefined,
    comparison,
    false,
    undefined,
    enabled,
  );

  return changeTotals(changeRows("recorded", [], undefined, recorded.data), undefined);
}

function TurnScopeItem({ option }: { readonly option: TurnChangeOption }): ReactElement {
  const changed = option.files.length > 0;
  const totals = useRecordedTotals(option.comparison, changed);

  return (
    <MenuRadioItem
      data-change-stats-control=""
      value={changesScopeValue(option.scope)}
      icon={changed ? "git-branch" : undefined}
      meta={totals.stats === undefined ? null : <ChangeStats {...totals.stats} />}
    >
      {option.label}
    </MenuRadioItem>
  );
}

function SessionScopeItem({
  option,
  comparison,
}: {
  readonly option: ChangesScopeOption;
  readonly comparison: GitComparison | undefined;
}): ReactElement {
  const totals = useRecordedTotals(comparison, true);

  return (
    <ScopeRadioItem
      option={
        totals.stats === undefined
          ? option
          : { ...option, read: { kind: "ready", stats: totals.stats, fileCount: totals.fileCount } }
      }
    />
  );
}

function CommitScopeItems({
  repository,
  head,
  readByOid,
  cursor,
  page,
}: {
  readonly repository: ChangesRepository | undefined;
  readonly head: string | undefined;
  readonly readByOid: ReadonlyMap<string, ChangeScopeRead>;
  readonly cursor: number | undefined;
  readonly page: number;
}): ReactElement {
  const [showNextPage, setShowNextPage] = useState(false);
  const browsed = useWorkbenchWorkspace();

  const log = useVcsLog(
    browsed.kind === "ready" ? browsed.connection : undefined,
    browsed.kind === "ready" ? browsed.workspace.path : undefined,
    { limit: COMMIT_PAGE_SIZE, skip: cursor ?? 0 },
    head,
    repository !== undefined,
  );

  const commits = log.data?.items ?? [];
  const next = log.data?.next ?? null;
  const hasMore = next !== null && page < MAX_COMMIT_PAGES;

  return (
    <>
      {page === 1 && commits.length === 0 && (
        <MenuItem disabled>{log.isPending ? "Reading history…" : "No commits yet"}</MenuItem>
      )}
      {commitScopeOptions(commits, readByOid).map((option) => (
        <ScopeRadioItem key={changesScopeValue(option.scope)} option={option} />
      ))}
      {hasMore &&
        (showNextPage ? (
          <CommitScopeItems
            repository={repository}
            head={head}
            readByOid={readByOid}
            cursor={next}
            page={page + 1}
          />
        ) : (
          <MenuItem icon="clock" closeOnClick={false} onClick={() => setShowNextPage(true)}>
            Load Older Commits
          </MenuItem>
        ))}
    </>
  );
}

function branchDescription(branch: BranchReadout): string {
  switch (branch.kind) {
    case "detached":
      return `Detached at ${branch.label}`;
    case "unborn":
      return `On branch ${branch.label}, no commits yet`;
    case "attached": {
      const parts = [`On branch ${branch.label}`];

      if (branch.upstream !== null) parts.push(`tracking ${branch.upstream}`);

      if (branch.ahead > 0) parts.push(`${String(branch.ahead)} ahead`);

      if (branch.behind > 0) parts.push(`${String(branch.behind)} behind`);

      return parts.join(", ");
    }

    default: {
      const _exhaustive: never = branch;

      return _exhaustive;
    }
  }
}

function BranchReadoutChip({
  branch,
  folder,
}: {
  readonly branch: BranchReadout;
  readonly folder: string | undefined;
}): ReactElement {
  const description =
    folder === undefined ? branchDescription(branch) : `In ${folder}: ${branchDescription(branch)}`;

  return (
    <span
      aria-label={description}
      title={description}
      {...props(text.sm, styles.branch, folder !== undefined && styles.folderBadge)}
    >
      <Icon
        name={folder !== undefined ? "folder" : branch.kind === "detached" ? "git" : "git-branch"}
        size="xs"
      />
      <span {...props(truncate, styles.shrink)}>
        {folder === undefined ? branch.label : `${folder} · ${branch.label}`}
      </span>
      {branch.kind === "detached" && <span {...props(text.xs, styles.branchTag)}>detached</span>}
      {branch.kind === "unborn" && <span {...props(text.xs, styles.branchTag)}>no commits</span>}
      {branch.kind === "attached" && branch.ahead > 0 && (
        <span aria-hidden="true" {...props(styles.branchCount)}>
          ↑{String(branch.ahead)}
        </span>
      )}
      {branch.kind === "attached" && branch.behind > 0 && (
        <span aria-hidden="true" {...props(styles.branchCount)}>
          ↓{String(branch.behind)}
        </span>
      )}
    </span>
  );
}

interface ChangesToolbarProps {
  readonly scope: WorkbenchChangesScope;
  readonly scopeLabel: string;
  readonly scopeStats: ChangeScopeStats | undefined;
  readonly scopeFileCount: number | undefined;
  readonly snapshot: GitStatus | undefined;
  readonly repository: ChangesRepository | undefined;
  readonly branch: BranchReadout | undefined;
  readonly sessionOption: ChangesScopeOption | undefined;
  readonly threadComparison: GitComparison | undefined;
  readonly turnOptions: readonly TurnChangeOption[];
  readonly viewOptions: ChangesViewOptions;
  readonly fileTreeVisible: boolean;
  readonly onScopeChange: (scope: WorkbenchChangesScope) => void;
  readonly onViewOptionsChange: (changes: Partial<ChangesViewOptions>) => void;
  readonly onToggleFileTree: () => void;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  readonly onFilterFiles: () => void;
  readonly allFilesCollapsed: boolean;
  readonly onToggleCollapseAll: () => void;
  readonly onOpenLink?: (url: string) => void;
}

export function ChangesToolbar({
  scope,
  scopeLabel,
  scopeStats,
  scopeFileCount,
  snapshot,
  repository,
  branch,
  sessionOption,
  threadComparison,
  turnOptions,
  viewOptions,
  fileTreeVisible,
  onScopeChange,
  onViewOptionsChange,
  onToggleFileTree,
  onRefresh,
  refreshing,
  onFilterFiles,
  allFilesCollapsed,
  onToggleCollapseAll,
  onOpenLink,
}: ChangesToolbarProps): ReactElement {
  const [showAllTurns, setShowAllTurns] = useState(false);
  const browsed = useWorkbenchWorkspace();
  const mac = getShellBridge().platform === "darwin";
  const scopeKey = changesScopeValue(scope);
  const selectedTurnId = scope.kind === "turn" ? scope.turnId : undefined;
  const visibleTurns = visibleTurnOptions(turnOptions, showAllTurns, selectedTurnId);
  const hasEmptyTurns = turnOptions.some((option) => option.files.length === 0);

  const checkedOut = snapshot?.repository?.branch;
  const defaultBranch = useDefaultBranch(
    browsed.kind === "ready" ? browsed.connection : undefined,
    browsed.kind === "ready" ? browsed.workspace.path : undefined,
    checkedOut,
    snapshot?.repository?.head !== undefined,
  );
  const branchOption = branchScopeOption(
    scope.kind === "branch" ? scope.base : defaultBranch,
    checkedOut,
  );

  const commitReads: ReadonlyMap<string, ChangeScopeRead> =
    scope.kind === "commit" && scopeStats !== undefined
      ? new Map([
          [scope.oid, { kind: "ready", stats: scopeStats, fileCount: scopeFileCount } as const],
        ])
      : new Map();

  const selectScope = (value: string): void => {
    for (const candidate of [
      ...workingTreeScopeOptions(snapshot).map((option) => option.scope),
      ...(branchOption === undefined ? [] : [branchOption.scope]),
      ...(sessionOption === undefined ? [] : [sessionOption.scope]),
      ...turnOptions.map((option) => option.scope),
    ]) {
      if (changesScopeValue(candidate) === value) {
        onScopeChange(candidate);

        return;
      }
    }

    const [kind, oid, base] = value.split(":");

    if (kind === "commit" && oid !== undefined && oid !== "" && base !== undefined && base !== "") {
      onScopeChange({ kind: "commit", oid, base });
    }
  };

  return (
    <>
      <div {...props(workbenchStyles.toolbar, hairline.blockEnd)}>
        <Menu>
          <MenuTrigger
            render={
              <Button
                icon={scopeIcon(scope)}
                data-change-stats-control=""
                xstyle={styles.scopeTriggerLayout}
              >
                <span {...props(truncate, styles.shrink)}>{scopeLabel}</span>
                <ScopeMeta key={scopeKey} stats={scopeStats} fileCount={scopeFileCount} />
                <span {...props(styles.scopeChevron)}>
                  <Icon name="chevron-down" size="2xs" />
                </span>
              </Button>
            }
          />
          <MenuContent
            alignOffset={-4}
            xstyle={styles.scopeMenu}
            footer={
              hasEmptyTurns ? (
                <MenuCheckboxItem
                  checked={showAllTurns}
                  closeOnClick={false}
                  onCheckedChange={setShowAllTurns}
                >
                  Show All Turns
                </MenuCheckboxItem>
              ) : undefined
            }
          >
            <MenuRadioGroup value={scopeKey} onValueChange={selectScope}>
              {workingTreeScopeOptions(snapshot).map((option) => (
                <ScopeRadioItem key={changesScopeValue(option.scope)} option={option} />
              ))}
              {branchOption !== undefined && <ScopeRadioItem option={branchOption} />}
              {repository !== undefined && (
                <MenuSub>
                  <MenuSubTrigger
                    icon="git"
                    value={scope.kind === "commit" ? scopeLabel : undefined}
                  >
                    Commits
                  </MenuSubTrigger>
                  <MenuSubContent xstyle={styles.scopeMenu}>
                    <MenuRadioGroup value={scopeKey} onValueChange={selectScope}>
                      <CommitScopeItems
                        repository={repository}
                        head={snapshot?.repository?.head}
                        readByOid={commitReads}
                        cursor={undefined}
                        page={1}
                      />
                    </MenuRadioGroup>
                  </MenuSubContent>
                </MenuSub>
              )}
              {(sessionOption !== undefined || visibleTurns.length > 0) && <MenuSeparator />}
              {sessionOption !== undefined && (
                <SessionScopeItem option={sessionOption} comparison={threadComparison} />
              )}
              {visibleTurns.map((option) => (
                <TurnScopeItem key={option.scope.turnId} option={option} />
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
        {branch !== undefined && (
          <BranchReadoutChip
            branch={branch}
            folder={
              browsed.kind === "ready" && !browsed.isChatFolder ? browsed.workspace.name : undefined
            }
          />
        )}
        <span {...props(styles.spacer)} />
        <Button
          iconOnly
          icon="refresh"
          aria-label="Refresh changes"
          loading={refreshing}
          onClick={onRefresh}
        />
        <Menu>
          <MenuTrigger
            render={<Button iconOnly icon="more-horizontal" aria-label="More changes options" />}
          />
          <MenuContent align="end">
            <MenuSub>
              <MenuSubTrigger
                icon="split-right"
                value={viewOptions.layout === "split" ? "Split" : "Unified"}
              >
                Layout
              </MenuSubTrigger>
              <MenuSubContent>
                <MenuRadioGroup
                  value={viewOptions.layout}
                  onValueChange={(value) =>
                    onViewOptionsChange({ layout: value === "split" ? "split" : "unified" })
                  }
                >
                  <MenuRadioItem value="unified" icon="list">
                    Unified
                  </MenuRadioItem>
                  <MenuRadioItem value="split" icon="split-right">
                    Split
                  </MenuRadioItem>
                </MenuRadioGroup>
              </MenuSubContent>
            </MenuSub>
            <MenuCheckboxItem
              checked={viewOptions.ignoreWhitespace}
              meta={changesShortcutLabel("ignore-whitespace", mac)}
              onCheckedChange={(checked) => onViewOptionsChange({ ignoreWhitespace: checked })}
            >
              Ignore Whitespace
            </MenuCheckboxItem>
            <MenuCheckboxItem
              checked={viewOptions.wordWrap}
              onCheckedChange={(checked) => onViewOptionsChange({ wordWrap: checked })}
            >
              Word Wrap
            </MenuCheckboxItem>
            <MenuSeparator />
            <MenuItem
              icon="search"
              meta={changesShortcutLabel("filter-files", mac)}
              onClick={onFilterFiles}
            >
              Filter Files
            </MenuItem>
            <MenuItem
              icon={allFilesCollapsed ? "chevron-down" : "chevron-right"}
              onClick={onToggleCollapseAll}
            >
              {allFilesCollapsed ? "Expand All Files" : "Collapse All Files"}
            </MenuItem>
            <MenuItem
              icon="refresh"
              meta={changesShortcutLabel("refresh", mac)}
              onClick={onRefresh}
            >
              Refresh Changes
            </MenuItem>
          </MenuContent>
        </Menu>
        <Toggle
          iconOnly
          indicator="glyph"
          aria-label={fileTreeVisible ? "Hide file tree" : "Show file tree"}
          pressed={fileTreeVisible}
          onPressedChange={onToggleFileTree}
        >
          <PanelToggleIcon side="right" visible={fileTreeVisible} />
        </Toggle>
      </div>
      {repository !== undefined && readsWorkingTree(scope) && (
        <ChangesCommitBar
          scope={scope}
          branch={branch}
          fileCount={scopeFileCount ?? 0}
          snapshot={snapshot}
          onOpenLink={onOpenLink}
        />
      )}
    </>
  );
}
