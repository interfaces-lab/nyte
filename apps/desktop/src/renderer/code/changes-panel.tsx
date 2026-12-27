import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import type { WorkspaceFile, WorkspaceRepository } from "@nyte-ai/sdk/server";
import {
  commitChanges,
  discardFile,
  hasStagedChanges,
  namesRepository,
  offerTrust,
  revertConfirmation,
  revertPaths,
  revertTarget,
  trustForCommit,
} from "@nyte-ai/sdk/view";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { Checkbox } from "@nyte-ai/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Textarea } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { row, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import type { Tint } from "@nyte-ai/ui/surface-theme";
import { VirtualList } from "@nyte-ai/ui/virtual-list";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState, useSyncExternalStore } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactElement,
} from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { primaryModifier } from "../lib/window-keys.ts";
import {
  conflictNote,
  runGitAction,
  setCommitMessage,
  showGitResult,
  unlistedNote,
  useGitWork,
} from "../shared/git-actions.ts";
import { GitResult } from "../shared/git-result.tsx";
import {
  EMPTY_SELECTION,
  batchDiscardConfirmation,
  pruneRowSelection,
  rowKey,
  scopeActionTargets,
  selectAllRows,
  selectRowRange,
  selectedFiles,
  stepRowSelection,
  toggleRowSelection,
} from "./changes-selection.ts";
import type { ChangesRow, ChangesSelection, FileChangeRow } from "./changes-selection.ts";
import { baseName } from "./format.ts";
import {
  branchLabel,
  folderPathspec,
  formatSyncSummary,
  pushFolder,
  toLocalPath,
  toRepoPath,
} from "./git.ts";
import type { DiffScope, Tab } from "./split-layout.ts";
import type { GitReading, WorkspaceFeed } from "./workspace-feed.ts";

/** Props for Nyte Code's Source Control sidebar panel. */
export interface ChangesPanelProps {
  readonly connection: Connection;
  readonly feed: WorkspaceFeed;
  readonly folder: string;
  /** The tab in front, whose rows are shown selected. */
  readonly active: Tab | undefined;
  readonly onOpenDiff: (
    path: string,
    options: { readonly scope: DiffScope; readonly inSplit: boolean; readonly preview: boolean },
  ) => void;
  readonly onOpenFile?: (
    path: string,
    options?: { readonly inSplit?: boolean; readonly preview?: boolean },
  ) => void;
}

/** Plan describing what the Commit button stages, warns about and labels itself as. */
export interface CommitPlan {
  readonly label: string;
  /** What to stage first, or nothing to commit what is staged. */
  readonly stage: readonly string[] | undefined;
  readonly conflicted: readonly string[];
  readonly notes: readonly string[];
}

type ChangesMenuTarget =
  | { readonly kind: "file"; readonly entry: FileChangeRow }
  | { readonly kind: "panel" };

const STALE_STAGE_NOTE =
  "Committing everything needs a newer Nyte server. Stage the files to commit them.";

const ROW_CONTROLS =
  '[data-slot="row-actions"], [role="checkbox"], input, button:not([data-slot="row-primary"])';

const TYPING_TARGET = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** Computes the commit button label, staging pathspec, conflicts and notices for a folder. */
export function commitPlan(input: {
  readonly folder: string;
  readonly repository: WorkspaceRepository | null;
  readonly changes: readonly WorkspaceFile[];
  readonly git: Pick<GitReading, "outside" | "unlisted" | "unlistedStaged">;
}): CommitPlan {
  const { changes, folder, repository } = input;
  const { outside, unlisted, unlistedStaged } = input.git;
  const staged = changes.filter(hasStagedChanges).length + unlistedStaged;
  const stagedOutside = outside.filter(hasStagedChanges).length;
  const pathspec = folderPathspec(folder, repository);
  const listsAll = pathspec === "." || unlisted === 0;

  const label =
    staged > 0
      ? unlisted > 0
        ? "Commit Staged Changes"
        : `Commit ${String(staged + stagedOutside)} Staged`
      : changes.length === 0
        ? "Commit"
        : listsAll
          ? `Commit ${files(changes.length + unlisted + stagedOutside)}`
          : "Commit All Changes";

  const notes: string[] = [];

  if (unlisted > 0) notes.push(unlistedNote(unlisted, unlistedStaged));

  if (stagedOutside > 0) {
    notes.push(
      `The commit includes ${String(stagedOutside)} staged ${stagedOutside === 1 ? "file" : "files"} outside ${baseName(folder)}.`,
    );
  } else if (changes.length === 0 && outside.length > 0) {
    notes.push(
      `${String(outside.length)} changed ${outside.length === 1 ? "file is" : "files are"} outside ${baseName(folder)}.`,
    );
  }

  return {
    label,
    stage: staged > 0 ? undefined : [pathspec],
    conflicted: [...changes, ...outside]
      .filter((file) => file.conflict !== undefined)
      .map((file) => file.path),
    notes,
  };
}

/** Source Control sidebar panel for staging, unstaging, discarding, committing and pushing changes. */
export function ChangesPanel({
  connection,
  feed,
  folder,
  active,
  onOpenDiff,
  onOpenFile,
}: ChangesPanelProps): ReactElement {
  const { repository, changes, git } = useSyncExternalStore(feed.subscribe, feed.get);
  const commitsWithStage = useConnectionState(connection, () =>
    connection.supports("git.commit", "stage"),
  );
  const { message, running, result, trustAndRun } = useGitWork(folder);
  const [discardDialog] = useState(() => createConfirmHandle<readonly WorkspaceFile[]>());
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const [rawSelection, setSelection] = useState<ChangesSelection>(EMPTY_SELECTION);
  const [menuTarget, setMenuTarget] = useState<ChangesMenuTarget>({ kind: "panel" });
  const root = useRef<HTMLDivElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const focusAfterDiscard = useRef<string | undefined>(undefined);
  const mac = getShellBridge().platform === "darwin";

  const plan = commitPlan({ folder, repository, changes, git });
  const conflict = conflictNote(plan.conflicted);
  const staleNote = plan.stage !== undefined && !commitsWithStage ? STALE_STAGE_NOTE : undefined;
  const ahead = repository?.upstream?.ahead ?? 0;
  const behind = repository?.upstream?.behind ?? 0;
  const branchName = repository === null ? undefined : branchLabel(repository);
  const activePath = active?.kind === "terminal" ? undefined : active?.path;
  const activeScope = active?.kind === "diff" ? active.scope : undefined;
  const staged = changes.filter((file) => hasStagedChanges(file) && file.conflict === undefined);
  const stagedCount = staged.length + git.unlistedStaged;
  const unstaged = changes.filter(
    (file) => (file.worktree ?? "") !== "" || file.conflict !== undefined,
  );
  const unstagedCount = unstaged.length + git.unlisted - git.unlistedStaged;
  const rows: readonly ChangesRow[] = [
    ...(stagedCount === 0
      ? []
      : [
          { kind: "section", title: "Staged", count: stagedCount } satisfies ChangesRow,
          ...staged.map((file): ChangesRow => ({ kind: "file", file, scope: "staged" })),
        ]),
    { kind: "section", title: "Changes", count: unstagedCount },
    ...unstaged.map((file): ChangesRow => ({ kind: "file", file, scope: "unstaged" })),
  ];
  const orderedKeys = rows.flatMap((entry) => (entry.kind === "file" ? [rowKey(entry)] : []));
  const selection = pruneRowSelection(rawSelection, orderedKeys);
  const activeRow = rows.find(
    (entry): entry is FileChangeRow =>
      entry.kind === "file" &&
      entry.file.path === activePath &&
      (activeScope ?? entry.scope) === entry.scope,
  );
  const activeRowKey = activeRow === undefined ? undefined : rowKey(activeRow);

  const canCommit =
    message.trim() !== "" &&
    changes.length > 0 &&
    conflict === undefined &&
    staleNote === undefined &&
    running === undefined;

  const runStage = (action: "stage" | "unstage", paths: readonly string[], label: string): void => {
    showGitResult(folder, undefined);
    void connection
      .call(action === "stage" ? "git.stage" : "git.unstage", { folder, paths: [...paths] })
      .catch((cause: unknown) =>
        showGitResult(folder, {
          tone: "error",
          text: `Couldn’t ${action} ${label}.`,
          detail: errorMessage(cause),
        }),
      );
  };

  const stageEntries = (entries: readonly FileChangeRow[], action: "stage" | "unstage"): void => {
    const label = entries.length === 1 ? entries[0].file.path : files(entries.length).toLowerCase();
    const paths = [
      ...new Set(
        entries.flatMap((entry) => {
          const path = toRepoPath(entry.file.path, folder, repository);

          return action === "stage" ? [path] : revertPaths({ ...entry.file, path });
        }),
      ),
    ];

    runStage(action, paths, label);
  };

  const stageFolder = (action: "stage" | "unstage"): void =>
    runStage(action, [folderPathspec(folder, repository)], "all changes");

  const rowPrimary = (key: string | undefined): HTMLElement | null =>
    key === undefined
      ? null
      : ([...(root.current?.querySelectorAll<HTMLElement>("[data-change-key]") ?? [])]
          .find((element) => element.dataset.changeKey === key)
          ?.querySelector<HTMLElement>('[data-slot="row-primary"]') ?? null);

  const focusMessage = (): void => {
    const focused = document.activeElement;

    if (focused === document.body || root.current?.contains(focused) === true) {
      messageField.current?.focus();
    }
  };

  const commit = (): void => {
    if (!canCommit) return;

    const words = message.trim();
    const checked = { folder, stage: plan.stage, push: false };

    void runGitAction(folder, "commit", async (trust) => {
      const stopped =
        trust === undefined ? undefined : await trustForCommit(connection, checked, trust);

      if (stopped !== undefined) return stopped;
      const committed = await commitChanges(connection, folder, words, plan.stage, trust?.state);

      if (committed.tone === "success") {
        setCommitMessage(folder, "");

        return committed;
      }

      return trust === undefined ? offerTrust(connection, checked, "commit", committed) : committed;
    }).then(focusMessage);
  };

  const push = (): void => {
    void runGitAction(folder, "push", async () => pushFolder(connection, folder));
  };

  const discardTargets = (entry: FileChangeRow): readonly WorkspaceFile[] =>
    selectedFiles(entry, selection, rows).filter((file) => !namesRepository(file.path));

  const openDiscard = (entry: FileChangeRow): void => {
    const targets = discardTargets(entry);

    if (targets.length === 0) return;
    setDiscardError(null);
    focusAfterDiscard.current = rowKey(entry);
    discardDialog.openWithPayload(targets);
  };

  const confirmDiscard = async (targets: readonly WorkspaceFile[]): Promise<void> => {
    setDiscarding(true);
    setDiscardError(null);
    const failure = await discardBatch(connection, folder, repository, targets);

    setDiscarding(false);

    if (failure !== undefined) {
      setDiscardError(failure);

      return;
    }

    const removed = new Set(targets.map((file) => file.path));
    const other = (entry: ChangesRow): boolean =>
      entry.kind === "file" && !removed.has(entry.file.path);
    const at = rows.findIndex((entry) => rowKey(entry) === focusAfterDiscard.current);
    const next = rows.slice(at + 1).find(other) ?? rows.slice(0, at).findLast(other);

    focusAfterDiscard.current = next === undefined ? undefined : rowKey(next);
    if (targets.length > 1) setSelection(EMPTY_SELECTION);
    discardDialog.close();
  };

  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.target instanceof HTMLElement && event.target.closest(TYPING_TARGET) !== null) return;

    if (
      primaryModifier(event, mac) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === "a"
    ) {
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      setSelection(selectAllRows(selection, orderedKeys));

      return;
    }

    if (event.key === "Escape" && selection.keys.size > 0) {
      event.preventDefault();
      setSelection(EMPTY_SELECTION);

      return;
    }

    if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      const next = stepRowSelection(
        selection,
        orderedKeys,
        event.key === "ArrowDown" ? 1 : -1,
        event.shiftKey ? "extend" : "replace",
        activeRowKey,
      );

      setSelection(next);
      rowPrimary(next.cursor)?.focus({ preventScroll: true });
    }
  };

  const handleListClickCapture = (event: ReactMouseEvent<HTMLElement>): void => {
    if (!(event.target instanceof Element)) return;
    const rowElement = event.target.closest<HTMLElement>("[data-change-key]");

    if (rowElement === null || event.target.closest(ROW_CONTROLS) !== null) return;
    const key = rowElement.dataset.changeKey;

    if (key === undefined) return;
    const next = primaryModifier(event, mac)
      ? toggleRowSelection(selection, key, activeRowKey)
      : event.shiftKey
        ? selectRowRange(selection, orderedKeys, key, activeRowKey)
        : undefined;

    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey) window.getSelection()?.removeAllRanges();
    setSelection(next);
    rowElement.querySelector<HTMLElement>('[data-slot="row-primary"]')?.focus({
      preventScroll: true,
    });
  };

  const handleContextMenu = (event: ReactMouseEvent<HTMLElement>): void => {
    const key =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-change-key]")?.dataset.changeKey
        : undefined;
    const entry =
      key === undefined
        ? undefined
        : rows.find(
            (candidate): candidate is FileChangeRow =>
              candidate.kind === "file" && rowKey(candidate) === key,
          );

    if (key === undefined || entry === undefined) {
      setMenuTarget({ kind: "panel" });

      return;
    }

    if (!selection.keys.has(key)) {
      setSelection({ keys: new Set([key]), anchor: key, cursor: key });
    }
    setMenuTarget({ kind: "file", entry });
  };

  const sectionHeader = (title: string, count: number): ReactElement => {
    const action = title === "Staged" ? "unstage" : "stage";

    return (
      <div {...props(styles.sectionHeader)}>
        <span {...props(styles.sectionTitle)}>
          <span>{title}</span>
          <span {...props(styles.count)}>{count}</span>
        </span>
        {count > 0 && (
          <Button size="2xs" variant="ghost" onClick={() => stageFolder(action)}>
            {action === "unstage" ? "Unstage All" : "Stage All"}
          </Button>
        )}
      </div>
    );
  };

  if (!git.read && git.failure === null) return <div {...props(styles.root)} />;

  if (repository === null && git.failure === null) {
    return <p {...props(styles.empty)}>Not a Git repository</p>;
  }

  const syncSummary = formatSyncSummary(ahead, behind);
  const notes = [
    ...(conflict === undefined ? [] : [conflict]),
    ...(staleNote === undefined ? [] : [staleNote]),
    ...plan.notes,
  ];
  const menuScopeTargets =
    menuTarget.kind === "file" ? scopeActionTargets(menuTarget.entry, selection, rows) : [];
  const menuDiscardTargets = menuTarget.kind === "file" ? discardTargets(menuTarget.entry) : [];
  const menuSelectedFiles =
    menuTarget.kind === "file" ? selectedFiles(menuTarget.entry, selection, rows) : [];

  return (
    <div ref={root} tabIndex={-1} onKeyDown={handlePanelKeyDown} {...props(styles.root)}>
      {repository !== null && (
        <div {...props(styles.repoBar)}>
          <div {...props(styles.repoInfo)}>
            <Icon name="git-branch" size="xs" />
            {branchName !== undefined && (
              <span title={branchName} {...props(text.sm, styles.branchName, truncate)}>
                {branchName}
              </span>
            )}
            {syncSummary.length > 0 && <span {...props(styles.syncBadge)}>{syncSummary}</span>}
          </div>
          <div {...props(styles.repoActions)}>
            {(ahead > 0 || git.unpublished) && (
              <Button
                size="sm"
                variant="outline"
                icon="arrow-up"
                loading={running === "push"}
                disabled={running !== undefined && running !== "push"}
                onClick={push}
              >
                {ahead > 0 ? `Push ↑${String(ahead)}` : "Push"}
              </Button>
            )}
          </div>
        </div>
      )}

      <div {...props(styles.commitBox)}>
        <Textarea
          ref={messageField}
          aria-label="Commit message"
          placeholder="Message (⌘↵ to commit)"
          value={message}
          size="sm"
          readOnly={running === "commit"}
          spellCheck
          onChange={(event) => setCommitMessage(folder, event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              commit();
            }
          }}
        />
        <Button
          size="sm"
          variant="solid"
          disabled={!canCommit}
          disabledReason={conflict ?? staleNote}
          loading={running === "commit"}
          onClick={commit}
          xstyle={styles.commitButton}
        >
          {plan.label}
        </Button>
        {notes.map((note) => (
          <p key={note} {...props(text.sm, styles.note)}>
            {note}
          </p>
        ))}
        {result?.tone === "error" && (
          <GitResult
            result={result}
            onDismiss={() => showGitResult(folder, undefined)}
            onTrustAndCommit={
              trustAndRun === undefined ? undefined : () => void trustAndRun().then(focusMessage)
            }
          />
        )}
        {git.failure !== null && (
          <GitResult
            result={{
              tone: "error",
              text: "Couldn’t read the repository. Nyte keeps trying.",
              detail: git.failure,
            }}
          />
        )}
      </div>
      {changes.length === 0 ? (
        <>
          <div {...props(styles.headerInset)}>{sectionHeader("Changes", git.unlisted)}</div>
          {git.failure === null && (
            <p {...props(styles.empty)}>
              {git.outside.length === 0
                ? "Working tree is clean"
                : `No changes in ${baseName(folder)}`}
            </p>
          )}
        </>
      ) : (
        <ContextMenu>
          <ContextMenuTrigger
            render={<div {...props(styles.listRegion)} />}
            onContextMenu={handleContextMenu}
          >
            <VirtualList
              aria-label="Changes"
              items={rows}
              getItemKey={rowKey}
              onClickCapture={handleListClickCapture}
              xstyle={styles.list}
              renderItem={(entry) => {
                if (entry.kind === "section") return sectionHeader(entry.title, entry.count);
                const { file, scope } = entry;
                const key = rowKey(entry);
                const inIndex = scope === "staged";
                const badge = statusBadge(file);
                const nested = namesRepository(file.path);
                const selected =
                  selection.keys.size > 0
                    ? selection.keys.has(key)
                    : file.path === activePath && (activeScope ?? scope) === scope;
                const place = [
                  parentPath(file.path),
                  ...(file.from === undefined
                    ? []
                    : [`was ${toLocalPath(file.from, folder, repository) ?? file.from}`]),
                ]
                  .filter((part) => part !== "")
                  .join(" · ");

                return (
                  <Row
                    interactive
                    revealActions
                    selected={selected}
                    title={file.path}
                    data-change-key={key}
                  >
                    <Row.Leading>
                      <Checkbox
                        aria-label={`${inIndex ? "Unstage" : "Stage"} ${file.path}`}
                        checked={inIndex}
                        onCheckedChange={(checked) =>
                          stageEntries(
                            scopeActionTargets(entry, selection, rows),
                            checked ? "stage" : "unstage",
                          )
                        }
                      />
                    </Row.Leading>
                    <Row.Primary
                      aria-label={`Open ${inIndex ? "staged" : "unstaged"} diff for ${file.path}`}
                      onClick={(event) => {
                        setSelection({ keys: new Set(), anchor: key, cursor: key });
                        onOpenDiff(file.path, {
                          scope,
                          inSplit: event.altKey,
                          preview: !event.altKey,
                        });
                      }}
                      onDoubleClick={(event) =>
                        onOpenDiff(file.path, { scope, inSplit: event.altKey, preview: false })
                      }
                    >
                      <FileTypeIcon path={file.path} />
                      <Row.Label>
                        {baseName(file.path)}
                        {place !== "" && <span {...props(styles.place)}>{place}</span>}
                      </Row.Label>
                    </Row.Primary>
                    <Row.Actions>
                      <Button
                        size="sm"
                        variant="ghost"
                        iconOnly
                        icon="eraser"
                        disabled={discardTargets(entry).length === 0}
                        disabledReason={
                          nested ? "This folder is a Git repository of its own" : undefined
                        }
                        aria-label={`Discard changes in ${file.path}`}
                        onClick={() => openDiscard(entry)}
                      />
                    </Row.Actions>
                    <span {...props(surfaceTheme[badge.tint], styles.badge)}>{badge.letter}</span>
                  </Row>
                );
              }}
            />
          </ContextMenuTrigger>
          <ContextMenuContent aria-label="Changes actions">
            {menuTarget.kind === "file" ? (
              <>
                {menuSelectedFiles.length <= 1 && (
                  <>
                    <ContextMenuItem
                      icon="diff"
                      onClick={() =>
                        onOpenDiff(menuTarget.entry.file.path, {
                          scope: menuTarget.entry.scope,
                          inSplit: false,
                          preview: false,
                        })
                      }
                    >
                      Open Diff
                    </ContextMenuItem>
                    {onOpenFile !== undefined && menuTarget.entry.file.status !== "deleted" && (
                      <ContextMenuItem
                        icon="file-text"
                        onClick={() => onOpenFile(menuTarget.entry.file.path, { preview: false })}
                      >
                        Open File
                      </ContextMenuItem>
                    )}
                    <ContextMenuSeparator />
                  </>
                )}
                <ContextMenuItem
                  onClick={() =>
                    stageEntries(
                      menuScopeTargets,
                      menuTarget.entry.scope === "unstaged" ? "stage" : "unstage",
                    )
                  }
                >
                  {menuTarget.entry.scope === "unstaged"
                    ? menuScopeTargets.length > 1
                      ? `Stage ${files(menuScopeTargets.length)}`
                      : "Stage Changes"
                    : menuScopeTargets.length > 1
                      ? `Unstage ${files(menuScopeTargets.length)}`
                      : "Unstage Changes"}
                </ContextMenuItem>
                <ContextMenuItem
                  icon="eraser"
                  variant="danger"
                  disabled={menuDiscardTargets.length === 0}
                  onClick={() => openDiscard(menuTarget.entry)}
                >
                  {menuDiscardTargets.length > 1
                    ? `Discard ${files(menuDiscardTargets.length)}…`
                    : "Discard Changes…"}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  icon="copy"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(menuSelectedFiles.map((file) => file.path).join("\n"))
                      .catch(() => undefined)
                  }
                >
                  {menuSelectedFiles.length > 1 ? "Copy Relative Paths" : "Copy Relative Path"}
                </ContextMenuItem>
              </>
            ) : (
              <>
                {unstagedCount > 0 && (
                  <ContextMenuItem onClick={() => stageFolder("stage")}>
                    Stage All Changes
                  </ContextMenuItem>
                )}
                {stagedCount > 0 && (
                  <ContextMenuItem onClick={() => stageFolder("unstage")}>
                    Unstage All Changes
                  </ContextMenuItem>
                )}
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
      )}

      <ConfirmDialog
        handle={discardDialog}
        pending={discarding}
        error={discardError ?? undefined}
        finalFocus={() => rowPrimary(focusAfterDiscard.current) ?? messageField.current}
      >
        {(targets) => ({
          ...(targets.length === 1
            ? revertConfirmation(revertTarget(targets[0], "uncommitted"))
            : batchDiscardConfirmation(targets)),
          onConfirm: () => void confirmDiscard(targets),
        })}
      </ConfirmDialog>
    </div>
  );
}

function statusBadge(file: WorkspaceFile): { readonly letter: string; readonly tint: Tint } {
  switch (file.status) {
    case "added":
    case "untracked":
      return { letter: file.status === "untracked" ? "U" : "A", tint: "green" };
    case "deleted":
      return { letter: "D", tint: "red" };
    case "renamed":
      return { letter: "R", tint: "blue" };
    default:
      return { letter: "M", tint: "yellow" };
  }
}

function parentPath(path: string): string {
  const slash = path.replace(/\/$/u, "").lastIndexOf("/");

  return slash === -1 ? "" : path.slice(0, slash);
}

function files(count: number): string {
  return count === 1 ? "1 File" : `${String(count)} Files`;
}

async function discardBatch(
  connection: Connection,
  folder: string,
  repository: WorkspaceRepository | null,
  targets: readonly WorkspaceFile[],
): Promise<string | undefined> {
  const stagedPaths = new Set<string>();
  const unstagedPaths = new Set<string>();

  for (const file of targets) {
    const target = revertTarget(
      { ...file, path: toRepoPath(file.path, folder, repository) },
      "uncommitted",
    );
    const bucket = target.staged ? stagedPaths : unstagedPaths;

    for (const path of revertPaths(target)) bucket.add(path);
  }

  if (stagedPaths.size > 0) {
    const failure = await discardFile(connection, folder, [...stagedPaths], true);

    if (failure !== undefined) return failure;
  }

  if (unstagedPaths.size > 0) {
    return discardFile(connection, folder, [...unstagedPaths], false);
  }

  return undefined;
}

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    gap: space.s1_5,
    paddingBlockStart: space.s1,
    outlineStyle: "none",
    userSelect: "none",
  },
  repoBar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s1_5,
    paddingInline: space.s3,
    flexShrink: 0,
  },
  repoInfo: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
    color: role.contentSecondary,
  },
  branchName: {
    fontWeight: type.weightMedium,
    color: role.contentPrimary,
  },
  syncBadge: {
    flexShrink: 0,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
  },
  repoActions: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    flexShrink: 0,
  },
  commitBox: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    paddingInline: space.s2,
    flexShrink: 0,
  },
  commitButton: { width: "100%" },
  sectionHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s1_5,
    height: row.heightMd,
    paddingInline: space.s1_5,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontWeight: type.weightMedium,
  },
  sectionTitle: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
  },
  headerInset: { paddingInline: space.s1_5 },
  count: { fontVariantNumeric: "tabular-nums" },
  listRegion: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
  },
  list: { flex: 1, paddingInline: space.s1_5, paddingBlockEnd: space.s2 },
  badge: {
    flexShrink: 0,
    color: role.contentAccent,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontWeight: type.weightMedium,
  },
  empty: {
    margin: 0,
    paddingBlock: space.s3,
    paddingInline: space.s3,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    textWrap: "pretty",
  },
  note: {
    margin: 0,
    paddingInline: space.s1,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
    textWrap: "pretty",
  },
  place: {
    marginInlineStart: space.s1_5,
    color: role.contentTertiary,
    fontSize: type.fontSm,
  },
});
