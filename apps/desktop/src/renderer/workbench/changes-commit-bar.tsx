import { create, props } from "@stylexjs/stylex";
import { Fragment, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceGitHub } from "@nyte-ai/sdk/server";
import {
  actionFailureMessage,
  openPullRequest,
  pullRequestBlocker,
  pullRequestInput,
  pushBranch,
  refusedMessage,
} from "@nyte-ai/sdk/view";
import type { GitActionResult } from "@nyte-ai/sdk/view";
import {
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { Button, ButtonLink, SplitButton } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { openExternal } from "../lib/open-external.ts";
import { dirtyPaths, refreshVcs } from "./git.ts";
import { intent } from "@nyte-ai/ui/surface-theme";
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

function commitActionLabel(action: CommitAction): string {
  switch (action) {
    case "branch-commit":
      return "Create Branch and Commit Changes…";
    case "branch-commit-push":
      return "Create Branch, Commit and Push…";
    case "branch":
      return "Create Branch…";
    case "commit":
      return "Commit Changes";
    case "commit-push":
      return "Commit and Push Changes";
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

  if (plan.branch) return undefined;

  if (plan.push && state.branch?.kind === "detached") {
    return "HEAD is detached, so there is no branch";
  }

  if (plan.push && !plan.commit && state.branch?.kind === "unborn") {
    return "This branch has no commits yet";
  }

  return undefined;
}

export function commitActionDisabled(action: CommitAction, state: CommitBarState): boolean {
  return (
    (commitActionPlan(action).commit && (state.fileCount === 0 || state.message.trim() === "")) ||
    commitActionDisabledReason(action, state) !== undefined
  );
}

/** Which files a commit takes: what is staged, or every change, which is staged first. */
type GitCommitFiles = { readonly kind: "staged" } | { readonly kind: "all" };

function commitTargetFor(scope: WorkbenchChangesScope): GitCommitFiles {
  return scope.kind === "staged" ? { kind: "staged" } : { kind: "all" };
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
  result: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    color: role.contentSecondary,
    textWrap: "pretty",
  },
  blocked: { margin: 0 },
  resultActions: { display: "flex", alignItems: "center", gap: space.s2, flexWrap: "wrap" },
});

export interface RunOptions {
  readonly branchName?: string;
  readonly setUpstream?: boolean;
  readonly skipBranch?: boolean;
  readonly skipCommit?: boolean;
}

interface CommitRun {
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly action: CommitAction;
  readonly options: RunOptions;
  readonly message: string;
  readonly files: GitCommitFiles;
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
      try {
        if (run.files.kind === "all") {
          const paths = await dirtyPaths(connection, folder);

          if (paths.length === 0) return settle({ tone: "error", text: "Nothing to commit." });
          await connection.call("git.stage", { folder, paths });
        }

        await connection.call("git.commit", { folder, message: run.message });
      } catch (cause) {
        const refused = refusedMessage(cause, "The commit");

        if (refused === undefined) throw cause;

        return settle(refused);
      }

      run.onCommitted();
      reported.push("Committed.");
    }

    if (plan.push) {
      const outcome = await pushBranch(connection, folder, `push_${crypto.randomUUID()}`);

      if (outcome.tone === "error") return settle(outcome);

      reported.push(outcome.text);
    }

    if (plan.pullRequest) {
      return settle(await openPullRequest(connection, folder, pullRequestInput(run.message)));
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
  folder: string | undefined,
  keepEllipsis: boolean,
): string {
  const label = commitActionLabel(action);
  const bare = label.replace(/…$/u, "");
  const named = folder === undefined ? bare : `${bare} in ${folder}`;

  return keepEllipsis && label !== bare ? `${named}…` : named;
}

interface ChangesCommitBarProps {
  readonly scope: WorkbenchChangesScope;
  readonly branch: BranchReadout | undefined;
  readonly fileCount: number;
  readonly onOpenLink?: (url: string) => void;
}

export function ChangesCommitBar({
  scope,
  branch,
  fileCount,
  onOpenLink = openExternal,
}: ChangesCommitBarProps): ReactElement {
  const browsed = useWorkbenchWorkspace();
  const folder = browsed.kind === "ready" ? browsed.workspace.path : undefined;

  const github = useGitHubStatus(
    browsed.kind === "ready" ? browsed.connection : undefined,
    folder,
    JSON.stringify(branch ?? null),
  );

  const actions = commitActions(github.data !== undefined);
  const [message, setMessage] = useState("");
  const [chosenAction, setAction] = useState<CommitAction>(storedCommitAction.get);
  const action = actions.includes(chosenAction) ? chosenAction : DEFAULT_COMMIT_ACTION;
  const [branchName, setBranchName] = useState("");
  const [branchPrompt, setBranchPrompt] = useState<CommitAction | undefined>(undefined);
  const branchField = useRef<HTMLInputElement>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<GitActionResult | undefined>(undefined);

  const state: CommitBarState = { scope, fileCount, message, branch, github: github.data };
  const pullRequest = github.data?.pull_request;

  const primaryDisabled =
    commitActionDisabled(action, state) || (branchPrompt !== undefined && branchName.trim() === "");

  const run = async (chosen: CommitAction, options: RunOptions = {}): Promise<void> => {
    if (running || browsed.kind !== "ready") return;
    setRunning(true);
    setResult(undefined);

    const outcome = await runCommitAction({
      connection: browsed.connection,
      folder,
      action: chosen,
      options,
      message,
      files: commitTargetFor(scope),
      onBranchCreated: () => {
        setBranchPrompt(undefined);
        setBranchName("");
      },
      onCommitted: () => setMessage(""),
    });

    setResult(outcome);
    setRunning(false);
  };

  const start = (chosen: CommitAction): void => {
    if (running || commitActionDisabled(chosen, state)) return;
    setAction(chosen);
    storedCommitAction.set(chosen);
    setResult(undefined);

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
    ? pullRequestBlocker(github.data)
    : undefined;

  const successText = result?.tone === "success" ? result.text.trim() : "";
  const showResult = result !== undefined && (result.tone === "error" || successText !== "");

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
      <Input
        type="text"
        aria-label="Commit message"
        placeholder="Commit message"
        autoComplete="off"
        spellCheck
        value={message}
        readOnly={running}
        onValueChange={setMessage}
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
                      onClick={() => start(candidate)}
                    >
                      {commitActionLabel(candidate)}
                    </MenuRadioItem>
                  </Fragment>
                );
              })}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      </SplitButton.Root>
      {blocked !== undefined && !showResult && (
        <p {...props(text.sm, styles.result, styles.blocked)}>{blocked}</p>
      )}
      {pullRequest !== undefined && (
        <ChangesPullRequest pullRequest={pullRequest} onOpenLink={onOpenLink} />
      )}
      {showResult && (
        <div
          role={result.tone === "error" ? "alert" : "status"}
          {...props(text.sm, result.tone === "error" && intent.danger, styles.result)}
        >
          <span>{result.text.trim()}</span>
          {result.detail !== undefined && result.detail !== "" && (
            <span {...props(text.xs)}>{result.detail}</span>
          )}
          {result.url !== undefined && (
            <span {...props(styles.resultActions)}>
              <ButtonLink
                href={result.url}
                target="_blank"
                rel="noreferrer"
                variant="ghost"
                onClick={(event) => {
                  event.preventDefault();

                  if (result.url !== undefined) onOpenLink(result.url);
                }}
              >
                {result.url}
              </ButtonLink>
            </span>
          )}
        </div>
      )}
    </form>
  );
}
