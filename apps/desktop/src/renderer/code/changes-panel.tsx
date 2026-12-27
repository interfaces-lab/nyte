import type { Connection } from "@nyte-ai/sdk/connect";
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
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Textarea } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { row, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { VirtualList } from "@nyte-ai/ui/virtual-list";
import type { Tint } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { baseName } from "./format.ts";
import { errorMessage } from "../../shared/error-message.ts";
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
  branchLabel,
  folderPathspec,
  formatSyncSummary,
  pushFolder,
  toLocalPath,
  toRepoPath,
} from "./git.ts";
import type { DiffScope, Tab } from "./split-layout.ts";
import type { GitReading, WorkspaceFeed } from "./workspace-feed.ts";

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
}

type ChangesRow =
  | { readonly kind: "section"; readonly title: string; readonly count: number }
  | { readonly kind: "file"; readonly file: WorkspaceFile; readonly scope: DiffScope };

function rowKey(entry: ChangesRow): string {
  return entry.kind === "section" ? entry.title : `${entry.scope}:${entry.file.path}`;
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

export interface CommitPlan {
  readonly label: string;
  /** What to stage first, or nothing to commit what is staged. */
  readonly stage: readonly string[] | undefined;
  readonly conflicted: readonly string[];
  readonly notes: readonly string[];
}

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

export function ChangesPanel({
  connection,
  feed,
  folder,
  active,
  onOpenDiff,
}: ChangesPanelProps): ReactElement {
  const { repository, changes, git } = useSyncExternalStore(feed.subscribe, feed.get);
  const { message, running, result, trustAndRun } = useGitWork(folder);
  const [discardDialog] = useState(() => createConfirmHandle<WorkspaceFile>());
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const focusAfterDiscard = useRef<string | undefined>(undefined);

  const plan = commitPlan({ folder, repository, changes, git });
  const conflict = conflictNote(plan.conflicted);
  const staleServer = plan.stage !== undefined && !connection.supports("git.commit", "stage");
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
  const rows: readonly ChangesRow[] = [
    ...(stagedCount === 0
      ? []
      : [
          { kind: "section", title: "Staged", count: stagedCount } satisfies ChangesRow,
          ...staged.map((file): ChangesRow => ({ kind: "file", file, scope: "staged" })),
        ]),
    {
      kind: "section",
      title: "Changes",
      count: unstaged.length + git.unlisted - git.unlistedStaged,
    },
    ...unstaged.map((file): ChangesRow => ({ kind: "file", file, scope: "unstaged" })),
  ];

  const canCommit =
    message.trim() !== "" &&
    changes.length > 0 &&
    conflict === undefined &&
    !staleServer &&
    running === undefined;

  const showFailure = (text: string, cause: unknown): void =>
    showGitResult(folder, { tone: "error", text, detail: errorMessage(cause) });

  const toggleStage = (file: WorkspaceFile, next: boolean): void => {
    showGitResult(folder, undefined);
    const path = toRepoPath(file.path, folder, repository);
    void connection
      .call(next ? "git.stage" : "git.unstage", {
        folder,
        paths: next ? [path] : [...revertPaths({ ...file, path })],
      })
      .catch((cause: unknown) =>
        showFailure(`Couldn’t ${next ? "stage" : "unstage"} ${file.path}.`, cause),
      );
  };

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

  const confirmDiscard = async (file: WorkspaceFile): Promise<void> => {
    setDiscarding(true);
    setDiscardError(null);
    const target = revertTarget(
      { ...file, path: toRepoPath(file.path, folder, repository) },
      "uncommitted",
    );
    const failure = await discardFile(connection, folder, revertPaths(target), target.staged);
    setDiscarding(false);

    if (failure !== undefined) {
      setDiscardError(failure);

      return;
    }

    const other = (entry: ChangesRow): boolean =>
      entry.kind === "file" && entry.file.path !== file.path;
    const at = rows.findIndex((entry) => rowKey(entry) === focusAfterDiscard.current);
    const next = rows.slice(at + 1).find(other) ?? rows.slice(0, at).findLast(other);
    focusAfterDiscard.current = next === undefined ? undefined : rowKey(next);
    discardDialog.close();
  };

  const rowToFocus = (): HTMLElement | null =>
    [...(root.current?.querySelectorAll<HTMLElement>("[data-change-key]") ?? [])]
      .find((element) => element.dataset.changeKey === focusAfterDiscard.current)
      ?.querySelector<HTMLElement>('[data-slot="row-primary"]') ?? messageField.current;

  const sectionHeader = (title: string, count: number): ReactElement => (
    <div {...props(styles.sectionHeader)}>
      <span>{title}</span>
      <span {...props(styles.count)}>{count}</span>
    </div>
  );

  if (!git.read && git.failure === null) return <div {...props(styles.root)} />;

  if (repository === null && git.failure === null) {
    return <p {...props(styles.empty)}>Not a Git repository</p>;
  }

  const syncSummary = formatSyncSummary(ahead, behind);

  return (
    <div ref={root} {...props(styles.root)}>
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
          disabledReason={
            conflict ??
            (staleServer
              ? "Committing everything needs a newer Nyte server. Stage the files to commit them."
              : undefined)
          }
          loading={running === "commit"}
          onClick={commit}
          xstyle={styles.commitButton}
        >
          {plan.label}
        </Button>
        {[...(conflict === undefined ? [] : [conflict]), ...plan.notes].map((note) => (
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
        <VirtualList
          aria-label="Changes"
          items={rows}
          getItemKey={rowKey}
          xstyle={styles.list}
          renderItem={(entry) => {
            if (entry.kind === "section") return sectionHeader(entry.title, entry.count);
            const { file, scope } = entry;
            const inIndex = scope === "staged";
            const badge = statusBadge(file);
            const nested = namesRepository(file.path);
            const selected = file.path === activePath && (activeScope ?? scope) === scope;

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
                data-change-key={rowKey(entry)}
              >
                <Row.Leading>
                  <Checkbox
                    aria-label={`${inIndex ? "Unstage" : "Stage"} ${file.path}`}
                    checked={inIndex}
                    onCheckedChange={(checked) => toggleStage(file, checked)}
                  />
                </Row.Leading>
                <Row.Primary
                  aria-label={`Open ${inIndex ? "staged" : "unstaged"} diff for ${file.path}`}
                  onClick={(event) =>
                    onOpenDiff(file.path, {
                      scope,
                      inSplit: event.altKey,
                      preview: !event.altKey,
                    })
                  }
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
                    disabled={nested}
                    disabledReason={
                      nested ? "This folder is a Git repository of its own" : undefined
                    }
                    aria-label={`Discard changes in ${file.path}`}
                    onClick={() => {
                      setDiscardError(null);
                      focusAfterDiscard.current = rowKey(entry);
                      discardDialog.openWithPayload(file);
                    }}
                  />
                </Row.Actions>
                <span {...props(surfaceTheme[badge.tint], styles.badge)}>{badge.letter}</span>
              </Row>
            );
          }}
        />
      )}

      <ConfirmDialog
        handle={discardDialog}
        pending={discarding}
        error={discardError ?? undefined}
        finalFocus={rowToFocus}
      >
        {(file) => ({
          ...revertConfirmation(revertTarget(file, "uncommitted")),
          onConfirm: () => void confirmDiscard(file),
        })}
      </ConfirmDialog>
    </div>
  );
}

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    gap: space.s1_5,
    paddingBlockStart: space.s1,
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
    gap: space.s1_5,
    height: row.heightMd,
    paddingInline: space.s1_5,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontWeight: type.weightMedium,
  },
  headerInset: { paddingInline: space.s1_5 },
  count: { fontVariantNumeric: "tabular-nums" },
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
