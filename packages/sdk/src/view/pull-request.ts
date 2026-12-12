import type { Connection } from "../connect/index.ts";
import { ServerError } from "../server/client.ts";
import type {
  IdPush,
  WorkspaceGitHub,
  WorkspacePullRequestOpened,
  WorkspacePush,
} from "../server/client.ts";

/** How a Git action ended, in words a person reads: what happened, why, and where to look. */
export interface GitActionResult {
  readonly tone: "success" | "error";
  readonly text: string;
  readonly detail?: string;
  readonly url?: string;
}

/** Why a pull request can't be opened from the folder's `github.status`, or undefined when it can. */
export function pullRequestBlocker(github: WorkspaceGitHub | undefined): string | undefined {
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

/** A pull request's title and body from a commit message: its first line, then the rest. */
export function pullRequestInput(message: string): {
  readonly title?: string;
  readonly body?: string;
} {
  const [first = "", ...rest] = message.split("\n");
  const title = first.trim();
  const body = rest.join("\n").trim();

  if (title === "") return {};

  return body === "" ? { title } : { title, body };
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** What `what` refused with, when the server refused it as a conflict Git reported. */
export function refusedMessage(cause: unknown, what: string): GitActionResult | undefined {
  return cause instanceof ServerError && cause.code === "conflict"
    ? { tone: "error", text: `${what} didn’t go through.`, detail: cause.message }
    : undefined;
}

export function actionFailureMessage(cause: unknown): GitActionResult {
  if (cause instanceof ServerError && cause.code === "denied") {
    return {
      tone: "error",
      text: "Trust this workspace to let Nyte write to Git, then try again.",
    };
  }

  return { tone: "error", text: "The action didn’t go through.", detail: errorMessage(cause) };
}

export function pushResultMessage(result: WorkspacePush): GitActionResult {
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

export function pullRequestResultMessage(result: WorkspacePullRequestOpened): GitActionResult {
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

/**
 * Pushes the folder's branch to its upstream. A refused push in a repository with no remote says
 * how to add one. Never rejects: a failure is an error result.
 */
export async function pushBranch(
  connection: Pick<Connection, "call">,
  folder: string,
  id: IdPush,
): Promise<GitActionResult> {
  const pushed = await connection.call("git.push", { folder, id }).then(
    (result) => ({ result, cause: undefined }),
    (cause: unknown) => ({ result: undefined, cause }),
  );

  const refused =
    pushed.result === undefined ||
    pushed.result.outcome === "rejected" ||
    pushed.result.outcome === "failed";

  const remotes = refused
    ? await connection.call("git.refs", { folder }).then(
        (refs) => refs.remotes.length,
        () => undefined,
      )
    : undefined;

  if (remotes === 0) {
    return {
      tone: "error",
      text: "This repository has no remote to push to.",
      detail:
        "Add one with git remote add, or create the repository on GitHub with gh repo create.",
    };
  }

  return pushed.result === undefined
    ? (refusedMessage(pushed.cause, "The push") ?? actionFailureMessage(pushed.cause))
    : pushResultMessage(pushed.result);
}

/**
 * Opens a pull request for the folder's branch with `gh`, or finds the one already open. A refusal
 * `gh` reported is an error result; any other failure rejects.
 */
export async function openPullRequest(
  connection: Pick<Connection, "call">,
  folder: string,
  input: { readonly title?: string; readonly body?: string; readonly draft?: boolean },
): Promise<GitActionResult> {
  try {
    return pullRequestResultMessage(
      await connection.call("github.create_pull_request", { folder, ...input }),
    );
  } catch (cause) {
    if (cause instanceof ServerError && cause.code === "conflict") {
      return { tone: "error", text: "Couldn’t open the pull request.", detail: cause.message };
    }

    throw cause;
  }
}
