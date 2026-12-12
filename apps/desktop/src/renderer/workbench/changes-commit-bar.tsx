import { create, props } from "@stylexjs/stylex";
import { Fragment, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type {
  IdPush,
  WorkspaceGitHub,
  WorkspacePullRequestOpened,
  WorkspacePush,
} from "@nyte-ai/sdk/server";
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

function pullRequestBlocker(github: WorkspaceGitHub | undefined): string | undefined {
  switch (github?.gh) {
    case undefined:
      return undefined;
    case "missing":
      return "Install the GitHub CLI (gh) to open pull requests";
    case "signed_out":
      return "Sign in to the GitHub CLI to open pull requests";
    case "failed":
      return github.problem;
    case "ready":
      return github.repository === undefined ? "This repository has no GitHub remote" : undefined;
  }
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

export interface CommitBarResult {
  readonly tone: "success" | "error";
  readonly text: string;
  readonly detail?: string;
  readonly url?: string;
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function refusedMessage(cause: unknown, what: string): CommitBarResult | undefined {
  return cause instanceof ServerError && cause.code === "conflict"
    ? { tone: "error", text: `${what} didn’t go through.`, detail: cause.message }
    : undefined;
}

function pushResultMessage(result: WorkspacePush): CommitBarResult {
  switch (result.outcome) {
    case "pushed":
    case undefined:
      return { tone: "success", text: "Pushed." };
    case "up_to_date":
      return { tone: "success", text: "Nothing to push." };
    case "rejected":
    case "failed":
      return { tone: "error", text: "The push didn’t go through.", detail: result.detail };
    case "unknown":
      return {
        tone: "error",
        text: "The push may not have reached the remote. Check it, then push again.",
        detail: result.detail,
      };
  }
}

function pullRequestResultMessage(result: WorkspacePullRequestOpened): CommitBarResult {
  switch (result.outcome) {
    case "created":
      return { tone: "success", text: "Opened a pull request.", url: result.url };
    case "exists":
      return {
        tone: "success",
        text: `A pull request is already open for this branch: #${String(result.number)} ${result.title ?? ""}`,
        url: result.url,
      };
  }
}

function actionFailureMessage(cause: unknown): CommitBarResult {
  if (cause instanceof ServerError && cause.code === "denied") {
    return {
      tone: "error",
      text: "Trust this workspace to let Nyte write to Git, then try again.",
    };
  }

  return { tone: "error", text: "The action didn’t go through.", detail: errorMessage(cause) };
}

/** Which files a commit takes: what is staged, or every change, which is staged first. */
type GitCommitFiles = { readonly kind: "staged" } | { readonly kind: "all" };

function commitTargetFor(scope: WorkbenchChangesScope): GitCommitFiles {
  return scope.kind === "staged" ? { kind: "staged" } : { kind: "all" };
}

function pullRequestInput(message: string): { readonly title?: string; readonly body?: string } {
  const [first = "", ...rest] = message.split("\n");
  const title = first.trim();
  const body = rest.join("\n").trim();

  if (title === "") return {};

  return body === "" ? { title } : { title, body };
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

export async function runCommitAction(run: CommitRun): Promise<CommitBarResult> {
  const { options, connection } = run;
  const plan = commitActionPlan(run.action);
  const reported: string[] = [];

  const settle = (outcome: CommitBarResult): CommitBarResult =>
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
      const id: IdPush = `push_${crypto.randomUUID()}`;
      const pushed = await connection.call("git.push", { folder, id }).then(
        (result) => ({ result, cause: undefined }),
        (cause: unknown) => ({ result: undefined, cause }),
      );

      const refused =
        pushed.result === undefined ||
        pushed.result.outcome === "rejected" ||
        pushed.result.outcome === "failed";

      const outcome =
        refused && (await connection.call("git.refs", { folder })).remotes.length === 0
          ? {
              tone: "error" as const,
              text: "This repository has no remote to push to.",
              detail:
                "Add one with git remote add, or create the repository on GitHub with gh repo create.",
            }
          : pushed.result === undefined
            ? (refusedMessage(pushed.cause, "The push") ?? actionFailureMessage(pushed.cause))
            : pushResultMessage(pushed.result);

      if (outcome.tone === "error") return settle(outcome);

      reported.push(outcome.text);
    }

    if (plan.pullRequest) {
      let opened: WorkspacePullRequestOpened;

      try {
        opened = await connection.call("github.create_pull_request", {
          folder,
          ...pullRequestInput(run.message),
        });
      } catch (cause) {
        if (cause instanceof ServerError && cause.code === "conflict") {
          return settle({
            tone: "error",
            text: "Couldn’t open the pull request.",
            detail: cause.message,
          });
        }

        throw cause;
      }

      return settle(pullRequestResultMessage(opened));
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
  const [result, setResult] = useState<CommitBarResult | undefined>(undefined);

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
