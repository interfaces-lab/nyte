import { create, props } from "@stylexjs/stylex";
import { Fragment, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceGitHub } from "@nyte-ai/sdk/server";
import {
  actionFailureMessage,
  commitChanges,
  hasStagedChanges,
  offerTrust,
  openPullRequest,
  pullRequestBlocker,
  pullRequestInput,
  pushBranch,
  pushForPullRequest,
  refusePullRequestBranch,
  refusePullRequestPush,
  refusedMessage,
  trustForCommit,
} from "@nyte-ai/sdk/view";
import type { CommitTrust, GitActionResult } from "@nyte-ai/sdk/view";
import {
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { Button, SplitButton } from "@nyte-ai/ui/button";
import { Input, Textarea } from "@nyte-ai/ui/input";
import { openExternal } from "../lib/open-external.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import {
  conflictNote,
  namePaths,
  runGitAction,
  setCommitMessage,
  showGitResult,
  useGitWork,
} from "../shared/git-actions.ts";
import { GitResult, gitResultShows } from "../shared/git-result.tsx";
import { refreshVcs, usePullRequestPushBlocker } from "./git.ts";
import type { GitStatus } from "./git.ts";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import type { BranchReadout } from "./change-scopes.ts";
import { ChangesPullRequest } from "./changes-pull-request.tsx";
import { useGitHubStatus } from "./github.ts";
import type { WorkbenchChangesScope } from "./model.ts";
import { useWorkbenchWorkspace } from "./workbench-workspace.tsx";
import {
  COMMIT_ACTIONS,
  DEFAULT_COMMIT_ACTION,
  storedCommitAction,
} from "./changes-view-options.ts";
import type { CommitAction } from "./changes-view-options.ts";

interface CommitActionPlan {
  readonly branch: boolean;
  readonly commit: boolean;
  readonly push: boolean;
  readonly pullRequest: boolean;
}

function commitActionPlan(action: CommitAction): CommitActionPlan {
  const steps = { branch: false, commit: false, push: false, pullRequest: false };

  switch (action) {
    case "branch-commit":
      return { ...steps, branch: true, commit: true };
    case "branch-commit-push":
      return { ...steps, branch: true, commit: true, push: true };
    case "branch":
      return { ...steps, branch: true };
    case "commit":
      return { ...steps, commit: true };
    case "commit-push":
      return { ...steps, commit: true, push: true };
    case "commit-pull-request":
      return { ...steps, commit: true, push: true, pullRequest: true };
    case "push":
      return { ...steps, push: true };
    case "pull-request":
      return { ...steps, push: true, pullRequest: true };
  }
}

function commitActions(pullRequests: boolean): readonly CommitAction[] {
  return pullRequests
    ? COMMIT_ACTIONS
    : COMMIT_ACTIONS.filter((action) => !commitActionPlan(action).pullRequest);
}

function commitActionGroup(action: CommitAction): "branch" | "commit" | "push" {
  const plan = commitActionPlan(action);

  if (plan.branch) return "branch";

  return plan.commit ? "commit" : "push";
}

function commitActionLabel(action: CommitAction, what: string): string {
  switch (action) {
    case "branch-commit":
      return `Create Branch and Commit ${what}…`;
    case "branch-commit-push":
      return "Create Branch, Commit and Push…";
    case "branch":
      return "Create Branch…";
    case "commit":
      return `Commit ${what}`;
    case "commit-push":
      return `Commit and Push ${what}`;
    case "commit-pull-request":
      return "Commit and Create Pull Request";
    case "push":
      return "Push Branch";
    case "pull-request":
      return "Create Pull Request";
  }
}

export function readsWorkingTree(scope: WorkbenchChangesScope): boolean {
  return scope.kind === "uncommitted" || scope.kind === "staged" || scope.kind === "unstaged";
}

export interface CommitBarState {
  readonly scope: WorkbenchChangesScope;
  readonly fileCount: number;
  readonly message: string;
  readonly branch: BranchReadout | undefined;
  readonly github: WorkspaceGitHub | undefined;
  readonly conflicted: readonly string[];
  /** Why the branch can't be pushed for a pull request. */
  readonly pushBlocker: string | undefined;
  /** The server is too old to stage and commit in one step. */
  readonly stagesFirst: boolean;
}

export function commitActionDisabledReason(
  action: CommitAction,
  state: CommitBarState,
): string | undefined {
  const plan = commitActionPlan(action);

  if (plan.pullRequest && !readsWorkingTree(state.scope)) {
    return "Pull requests apply to the working tree";
  }

  const blocker = plan.pullRequest ? pullRequestBlocker(state.github) : undefined;

  if (blocker !== undefined) return blocker;

  if (plan.commit && state.conflicted.length > 0) {
    return `Resolve and stage ${namePaths(state.conflicted)} first`;
  }

  if (plan.commit && state.stagesFirst) {
    return "Committing everything needs a newer Nyte server. Stage the files to commit them.";
  }

  if (plan.branch) return undefined;

  if (plan.pullRequest && state.pushBlocker !== undefined) return state.pushBlocker;

  if (plan.push && state.branch?.kind === "detached") {
    return "HEAD is detached, so there is no branch";
  }

  if (plan.push && !plan.commit && state.branch?.kind === "unborn") {
    return "This branch has no commits yet";
  }

  return undefined;
}

function commitActionDisabled(action: CommitAction, state: CommitBarState): boolean {
  return (
    (commitActionPlan(action).commit && (state.fileCount === 0 || state.message.trim() === "")) ||
    commitActionDisabledReason(action, state) !== undefined
  );
}

type GitCommitFiles = { readonly kind: "staged" } | { readonly kind: "all" };

/** Under Uncommitted, files staged with their boxes are the ones to commit. */
export function commitTargetFor(scope: WorkbenchChangesScope, anyStaged: boolean): GitCommitFiles {
  return scope.kind === "staged" || (scope.kind === "uncommitted" && anyStaged)
    ? { kind: "staged" }
    : { kind: "all" };
}

const OPERATIONS: Readonly<Record<string, string>> = {
  merge: "Merge",
  rebase: "Rebase",
  "cherry-pick": "Cherry-pick",
  revert: "Revert",
  bisect: "Bisect",
};

function operationNote(
  operation: string | undefined,
  conflicted: readonly string[],
): string | undefined {
  const going =
    operation === undefined ? undefined : `${OPERATIONS[operation] ?? operation} in progress.`;
  const parts = [going, conflictNote(conflicted)].filter((part) => part !== undefined);

  return parts.length === 0 ? undefined : parts.join(" ");
}

const styles = create({
  bar: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    flexShrink: 0,
    padding: space.s2,
  },
  actions: { display: "flex", alignItems: "center", gap: space.s2, minWidth: 0 },
  branchField: { flex: 1 },
  primary: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  note: {
    margin: 0,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
    textWrap: "pretty",
  },
});

interface RunOptions {
  readonly branchName?: string;
  readonly setUpstream?: boolean;
  readonly skipBranch?: boolean;
  readonly skipCommit?: boolean;
}

interface CommitRun {
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly branch: string | undefined;
  /** The remote a pull request goes into. */
  readonly remote: string | undefined;
  readonly action: CommitAction;
  readonly options: RunOptions;
  readonly message: string;
  readonly files: GitCommitFiles;
  /** The trust the same run waited for, which the user has now given. */
  readonly trust?: CommitTrust | undefined;
  readonly onBranchCreated: () => void;
  readonly onCommitted: () => void;
}

export async function runCommitAction(run: CommitRun): Promise<GitActionResult> {
  const { options, connection } = run;
  const plan = commitActionPlan(run.action);
  const reported: string[] = [];

  const settle = (outcome: GitActionResult): GitActionResult =>
    reported.length === 0 ? outcome : { ...outcome, text: `${reported.join(" ")} ${outcome.text}` };

  try {
    const folder = run.folder;

    if (folder === undefined) throw new Error("Open a folder to read its repository");

    if (plan.pullRequest && run.branch === undefined) {
      return { tone: "error", text: "HEAD is detached, so there is no branch to push." };
    }

    const pullRequest =
      plan.pullRequest && run.branch !== undefined
        ? { folder, branch: run.branch, remote: run.remote }
        : undefined;

    const stage = run.files.kind === "all" ? ["."] : undefined;
    const commit = { folder, stage, push: plan.push };

    const offer = async (
      refused: GitActionResult,
      by: "commit" | "push",
    ): Promise<GitActionResult> =>
      plan.commit && run.trust === undefined
        ? offerTrust(connection, commit, by, refused)
        : refused;

    if (run.trust !== undefined) {
      const refused = await trustForCommit(connection, commit, run.trust);

      if (refused !== undefined) return refused;
    }

    if (pullRequest !== undefined) {
      const nothing = plan.commit ? { text: "Nothing was committed or pushed." } : {};
      const branchRefused = await refusePullRequestBranch(connection, pullRequest);

      if (branchRefused !== undefined) return { ...branchRefused, ...nothing };
      const pushRefused = await refusePullRequestPush(connection, pullRequest);

      if (pushRefused !== undefined) return await offer({ ...pushRefused, ...nothing }, "push");
    }

    if (plan.branch && options.skipBranch !== true) {
      const name = options.branchName ?? "";

      try {
        await connection.call("git.branch", { folder, name });
      } catch (cause) {
        const refused = refusedMessage(cause, `Creating ${name}`);

        if (refused === undefined) throw cause;

        return settle(refused);
      }

      run.onBranchCreated();
      reported.push(`Created branch ${name} and switched to it.`);
    }

    if (plan.commit && options.skipCommit !== true) {
      const committed = await commitChanges(
        connection,
        folder,
        run.message,
        stage,
        run.trust?.state,
      );

      if (committed.tone === "error") return settle(await offer(committed, "commit"));

      run.onCommitted();
      reported.push(committed.text);
    }

    if (plan.push) {
      const id = `push_${crypto.randomUUID()}` as const;

      const outcome =
        pullRequest === undefined
          ? await pushBranch(connection, folder, id)
          : await pushForPullRequest(connection, { ...pullRequest, id });

      if (outcome.tone === "error") return settle(outcome);

      reported.push(outcome.text);
    }

    if (pullRequest !== undefined) {
      const { branch } = pullRequest;

      return settle(
        await openPullRequest(connection, { folder, branch, ...pullRequestInput(run.message) }),
      );
    }

    return settle({ tone: "success", text: "" });
  } catch (cause) {
    return settle(actionFailureMessage(cause));
  } finally {
    refreshVcs(run.folder);
  }
}

function primaryLabel(
  action: CommitAction,
  what: string,
  folder: string | undefined,
  keepEllipsis: boolean,
): string {
  const label = commitActionLabel(action, what);
  const bare = label.replace(/…$/u, "");
  const named = folder === undefined ? bare : `${bare} in ${folder}`;

  return keepEllipsis && label !== bare ? `${named}…` : named;
}

interface ChangesCommitBarProps {
  readonly scope: WorkbenchChangesScope;
  readonly branch: BranchReadout | undefined;
  readonly fileCount: number;
  readonly snapshot: GitStatus | undefined;
  readonly onOpenLink?: (url: string) => void;
}

const NO_SUBSCRIBE = (): (() => void) => () => undefined;

export function ChangesCommitBar({
  scope,
  branch,
  fileCount,
  snapshot,
  onOpenLink = openExternal,
}: ChangesCommitBarProps): ReactElement {
  const browsed = useWorkbenchWorkspace();
  const folder = browsed.kind === "ready" ? browsed.workspace.path : undefined;
  const connection = browsed.kind === "ready" ? browsed.connection : undefined;

  const github = useGitHubStatus(connection, folder, JSON.stringify(branch ?? null));
  const remote = github.data?.repository?.remote;
  const pushBlocker = usePullRequestPushBlocker(
    connection,
    folder,
    JSON.stringify(branch ?? null),
    remote,
  );

  const commitsWithStage = useSyncExternalStore(
    connection === undefined ? NO_SUBSCRIBE : connection.state.subscribe,
    () => connection === undefined || connection.supports("git.commit", "stage"),
  );
  const actions = commitActions(github.data !== undefined);
  const { message, running: runningAction, result, trustAndRun } = useGitWork(folder);
  const [chosenAction, setAction] = useState<CommitAction>(storedCommitAction.get);
  const action = actions.includes(chosenAction) ? chosenAction : DEFAULT_COMMIT_ACTION;
  const [branchName, setBranchName] = useState("");
  const [branchPrompt, setBranchPrompt] = useState<CommitAction | undefined>(undefined);
  const branchField = useRef<HTMLInputElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const running = runningAction !== undefined;
  const dirty = snapshot?.files ?? [];
  const target = commitTargetFor(
    scope,
    dirty.some(hasStagedChanges) || (snapshot?.more_staged ?? 0) > 0,
  );
  const more = snapshot?.more ?? 0;
  const conflicted = dirty.filter((file) => file.conflict !== undefined).map((file) => file.path);
  const note = operationNote(snapshot?.repository?.operation, conflicted);

  const what =
    target.kind === "staged"
      ? "Staged Changes"
      : more > 0
        ? `${String(dirty.length + more)} Files`
        : "Changes";

  const state: CommitBarState = {
    scope,
    fileCount,
    message,
    branch,
    github: github.data,
    conflicted,
    pushBlocker,
    stagesFirst: target.kind === "all" && !commitsWithStage,
  };
  const pullRequest = github.data?.pull_request;

  const primaryDisabled =
    commitActionDisabled(action, state) || (branchPrompt !== undefined && branchName.trim() === "");

  const run = async (chosen: CommitAction, options: RunOptions = {}): Promise<void> => {
    if (connection === undefined || folder === undefined) return;
    const plan = commitActionPlan(chosen);
    const action = plan.commit ? "commit" : plan.push ? "push" : "create";
    let created = false;

    await runGitAction(folder, action, async (trust) =>
      runCommitAction({
        connection,
        folder,
        branch: snapshot?.repository?.branch,
        remote,
        action: chosen,
        options: created ? { ...options, skipBranch: true } : options,
        message,
        files: target,
        trust,
        onBranchCreated: () => {
          created = true;
          setBranchPrompt(undefined);
          setBranchName("");
        },
        onCommitted: () => setCommitMessage(folder, ""),
      }),
    );
  };

  const start = (chosen: CommitAction): void => {
    if (running || commitActionDisabled(chosen, state)) return;
    setAction(chosen);
    storedCommitAction.set(chosen);
    if (folder !== undefined) showGitResult(folder, undefined);

    if (commitActionPlan(chosen).branch) {
      setBranchPrompt(chosen);

      return;
    }

    setBranchPrompt(undefined);
    void run(chosen);
  };

  const confirmBranch = (): void => {
    const pending = branchPrompt;

    if (running || primaryDisabled || pending === undefined) return;
    void run(pending, { branchName: branchName.trim() });
  };

  const blocked = commitActionPlan(action).pullRequest
    ? (pullRequestBlocker(github.data) ?? pushBlocker)
    : commitActionPlan(action).commit && state.stagesFirst
      ? commitActionDisabledReason(action, state)
      : undefined;

  const showResult = gitResultShows(result);
  const mac = getShellBridge().platform === "darwin";

  return (
    <form
      {...props(styles.bar, hairline.blockEnd)}
      onSubmit={(event) => {
        event.preventDefault();

        if (running || primaryDisabled) return;

        if (branchPrompt === undefined) start(action);
        else confirmBranch();
      }}
    >
      {note !== undefined && <p {...props(text.sm, styles.note)}>{note}</p>}
      <Textarea
        ref={messageField}
        rows={1}
        aria-label="Commit message"
        placeholder={`Message (${mac ? "⌘↵" : "Ctrl+Enter"} to commit)`}
        spellCheck
        value={message}
        readOnly={running}
        onChange={(event) => {
          if (folder !== undefined) setCommitMessage(folder, event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }}
      />
      {branchPrompt !== undefined && (
        <div {...props(styles.actions)}>
          <Input
            ref={branchField}
            autoFocus
            type="text"
            aria-label="New branch name"
            placeholder="fix/tab-close"
            autoComplete="off"
            spellCheck={false}
            value={branchName}
            readOnly={running}
            xstyle={styles.branchField}
            onValueChange={setBranchName}
            onKeyDown={(event) => {
              if (!running && event.key === "Escape") setBranchPrompt(undefined);
            }}
          />
          <Button loading={running} onClick={() => setBranchPrompt(undefined)}>
            Cancel
          </Button>
        </div>
      )}
      <SplitButton.Root>
        <SplitButton.Main
          type="submit"
          variant="solid"
          disabled={primaryDisabled}
          disabledReason={commitActionDisabledReason(action, state)}
          loading={running}
          xstyle={styles.primary}
        >
          {primaryLabel(
            action,
            what,
            browsed.kind === "ready" && !browsed.isChatFolder ? browsed.workspace.name : undefined,
            branchPrompt === undefined,
          )}
        </SplitButton.Main>
        <Menu>
          <MenuTrigger
            render={
              <SplitButton.MenuTrigger
                variant="solid"
                aria-label="More commit actions"
                loading={running}
              />
            }
          />
          <MenuContent align="end" finalFocus={() => branchField.current ?? true}>
            <MenuRadioGroup value={action}>
              {actions.map((candidate, index) => {
                const previous = actions[index - 1];

                return (
                  <Fragment key={candidate}>
                    {previous !== undefined &&
                      commitActionGroup(previous) !== commitActionGroup(candidate) && (
                        <MenuSeparator />
                      )}
                    <MenuRadioItem
                      value={candidate}
                      layout="plain"
                      disabled={commitActionDisabled(candidate, state)}
                      title={commitActionDisabledReason(candidate, state)}
                      onClick={() => start(candidate)}
                    >
                      {commitActionLabel(candidate, what)}
                    </MenuRadioItem>
                  </Fragment>
                );
              })}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      </SplitButton.Root>
      {blocked !== undefined && !showResult && <p {...props(text.sm, styles.note)}>{blocked}</p>}
      {pullRequest !== undefined && (
        <ChangesPullRequest pullRequest={pullRequest} onOpenLink={onOpenLink} />
      )}
      {showResult && folder !== undefined && (
        <GitResult
          result={result}
          onDismiss={() => showGitResult(folder, undefined)}
          onOpenLink={onOpenLink}
          onTrustAndCommit={
            trustAndRun === undefined
              ? undefined
              : () => {
                  messageField.current?.focus();
                  void trustAndRun();
                }
          }
        />
      )}
    </form>
  );
}
