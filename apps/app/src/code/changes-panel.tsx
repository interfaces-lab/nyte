import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceFile, WorkspaceRepository } from "@nyte-ai/sdk/server";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { Checkbox } from "@nyte-ai/ui/checkbox";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Textarea } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent, surfaceTheme } from "@nyte-ai/ui/surface-theme";
import type { Tint } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { baseName, errorMessage } from "./format.ts";
import { branchLabel, createPushId, formatSyncSummary, pushFailure, toRepoPath } from "./git.ts";
import type { WorkspaceFeed } from "./workspace-feed.ts";

export interface ChangesPanelProps {
  readonly connection: Connection;
  readonly feed: WorkspaceFeed;
  readonly folder: string;
  readonly activePath: string | null;
  readonly onOpenDiff: (
    path: string,
    options: { readonly inSplit: boolean; readonly preview: boolean },
  ) => void;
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

function fileStaged(file: WorkspaceFile): boolean {
  return file.index !== undefined && file.index !== "" && file.index !== " " && file.index !== "?";
}

async function runCommit(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly repository: WorkspaceRepository | null;
  readonly message: string;
  readonly changes: readonly WorkspaceFile[];
  readonly stagedCount: number;
}): Promise<void> {
  if (input.stagedCount === 0) {
    await input.connection.call("git.stage", {
      folder: input.folder,
      paths: input.changes.map((file) => toRepoPath(file.path, input.folder, input.repository)),
    });
  }
  await input.connection.call("git.commit", { folder: input.folder, message: input.message });
}

export function ChangesPanel({
  connection,
  feed,
  folder,
  activePath,
  onOpenDiff,
}: ChangesPanelProps): ReactElement {
  const snapshot = useSyncExternalStore(feed.subscribe, feed.get);
  const [message, setMessage] = useState("");
  const [committing, setCommitting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discardDialog] = useState(() => createConfirmHandle<WorkspaceFile>());
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);

  const repository = snapshot.repository;
  const changes = snapshot.changes;
  const stagedCount = changes.filter(fileStaged).length;
  const ahead = repository?.upstream?.ahead ?? 0;
  const behind = repository?.upstream?.behind ?? 0;
  const canCommit = message.trim().length > 0 && changes.length > 0 && !committing;
  const branchName = repository === null ? undefined : branchLabel(repository);

  const toggleStage = (file: WorkspaceFile, next: boolean): void => {
    setError(null);
    void connection
      .call(next ? "git.stage" : "git.unstage", {
        folder,
        paths: [toRepoPath(file.path, folder, repository)],
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause));
      });
  };

  const commit = (): void => {
    const trimmed = message.trim();

    if (trimmed.length === 0 || changes.length === 0 || committing) return;
    setCommitting(true);
    setError(null);

    void runCommit({
      connection,
      folder,
      repository,
      message: trimmed,
      changes,
      stagedCount,
    }).then(
      () => {
        setMessage("");
        setCommitting(false);
      },
      (cause: unknown) => {
        setError(errorMessage(cause));
        setCommitting(false);
      },
    );
  };

  const push = (): void => {
    if (pushing || ahead <= 0) return;
    setPushing(true);
    setError(null);

    void connection.call("git.push", { folder, id: createPushId() }).then(
      (result) => {
        setPushing(false);
        const failure = pushFailure(result);

        if (failure !== null) setError(failure);
      },
      (cause: unknown) => {
        setPushing(false);
        setError(errorMessage(cause));
      },
    );
  };

  const confirmDiscard = (file: WorkspaceFile): void => {
    setDiscarding(true);
    setDiscardError(null);

    void connection
      .call("git.discard", {
        folder,
        paths: [toRepoPath(file.path, folder, repository)],
      })
      .then(
        () => {
          setDiscarding(false);
          discardDialog.close();
        },
        (cause: unknown) => {
          setDiscarding(false);
          setDiscardError(errorMessage(cause));
        },
      );
  };

  if (repository === null && changes.length === 0) {
    return <p {...props(styles.empty)}>Not a git repository.</p>;
  }

  const syncSummary = formatSyncSummary(ahead, behind);

  return (
    <div {...props(styles.root)}>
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
            {ahead > 0 && (
              <Button size="sm" variant="outline" icon="arrow-up" loading={pushing} onClick={push}>
                Push ↑{ahead}
              </Button>
            )}
          </div>
        </div>
      )}

      <div {...props(styles.commitBox)}>
        <Textarea
          aria-label="Commit message"
          placeholder="Message (⌘↵ to commit)"
          value={message}
          size="sm"
          readOnly={committing}
          spellCheck
          onChange={(event) => setMessage(event.currentTarget.value)}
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
          loading={committing}
          onClick={commit}
          xstyle={styles.commitButton}
        >
          {stagedCount > 0
            ? `Commit ${String(stagedCount)} staged`
            : `Commit ${String(changes.length)} ${changes.length === 1 ? "file" : "files"}`}
        </Button>
      </div>
      {error !== null && (
        <div role="alert" {...props(text.sm, intent.danger, styles.error)}>
          {error}
        </div>
      )}
      <div {...props(styles.sectionHeader)}>
        <span>Changes</span>
        <span {...props(styles.count)}>{changes.length}</span>
      </div>
      {changes.length === 0 ? (
        <p {...props(styles.empty)}>Working tree clean.</p>
      ) : (
        <div {...props(styles.list)}>
          {changes.map((file) => {
            const staged = fileStaged(file);
            const badge = statusBadge(file);
            const selected = file.path === activePath;

            return (
              <Row key={file.path} interactive revealActions selected={selected} title={file.path}>
                <Row.Leading>
                  <Checkbox
                    aria-label={`Stage ${file.path}`}
                    checked={staged}
                    onCheckedChange={(checked) => toggleStage(file, checked)}
                  />
                </Row.Leading>
                <Row.Primary
                  aria-label={`Open diff for ${file.path}`}
                  onClick={(event) =>
                    onOpenDiff(file.path, { inSplit: event.altKey, preview: !event.altKey })
                  }
                  onDoubleClick={(event) =>
                    onOpenDiff(file.path, { inSplit: event.altKey, preview: false })
                  }
                >
                  <FileTypeIcon path={file.path} />
                  <Row.Label>{baseName(file.path)}</Row.Label>
                  <Row.Meta>
                    <span {...props(surfaceTheme[badge.tint], styles.badge)}>{badge.letter}</span>
                  </Row.Meta>
                </Row.Primary>
                <Row.Actions>
                  <Button
                    size="sm"
                    variant="ghost"
                    iconOnly
                    icon="eraser"
                    aria-label={`Discard changes in ${file.path}`}
                    onClick={() => {
                      setDiscardError(null);
                      discardDialog.openWithPayload(file);
                    }}
                  />
                </Row.Actions>
              </Row>
            );
          })}
        </div>
      )}

      <ConfirmDialog handle={discardDialog} pending={discarding} error={discardError ?? undefined}>
        {(file) =>
          file.status === "untracked"
            ? {
                title: "Delete untracked file?",
                description: `Remove untracked file ${file.path} from disk?`,
                confirmLabel: "Delete File",
                onConfirm: () => confirmDiscard(file),
              }
            : {
                title: "Discard changes?",
                description: `Discard uncommitted changes in ${file.path}?`,
                confirmLabel: "Discard Changes",
                onConfirm: () => confirmDiscard(file),
              }
        }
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
    paddingInline: space.s2,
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
    paddingInline: space.s3,
    paddingBlockStart: space.s1,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontWeight: type.weightMedium,
  },
  count: { fontVariantNumeric: "tabular-nums" },
  list: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    paddingInline: space.s1_5,
    paddingBlockEnd: space.s2,
    gap: space.px,
  },
  badge: {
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
  error: {
    paddingInline: space.s2,
    color: role.contentAccent,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    overflowWrap: "break-word",
    textWrap: "pretty",
  },
});
