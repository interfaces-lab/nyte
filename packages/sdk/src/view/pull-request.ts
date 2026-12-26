import type { Connection } from "../connect/index.ts";
import { ServerError } from "../server/client.ts";
import type {
  IdPush,
  Result,
  WorkspaceGitHub,
  WorkspacePullRequestOpened,
  WorkspacePush,
} from "../server/client.ts";

export interface GitActionResult {
  readonly tone: "success" | "error";
  readonly text: string;
  readonly detail?: string;
  readonly url?: string;
}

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

  if (answerLost(cause)) {
    return {
      tone: "error",
      text: "The connection dropped before the server answered, so this may have gone through. Check before you try again.",
    };
  }

  return { tone: "error", text: "The action didn’t go through.", detail: errorMessage(cause) };
}

function answerLost(cause: unknown): boolean {
  return cause instanceof ServerError && cause.code === "unknown";
}

/**
 * Commits what is staged. With stage, those paths are staged first, `.` for the whole repository, and
 * unstaged again when the commit is refused.
 */
export async function commitChanges(
  connection: Pick<Connection, "call">,
  folder: string,
  message: string,
  stage?: readonly string[],
): Promise<GitActionResult> {
  try {
    await connection.call("git.commit", {
      folder,
      message,
      ...(stage === undefined ? {} : { stage: [...stage] }),
    });

    return { tone: "success", text: "Committed." };
  } catch (cause) {
    const refused = refusedMessage(cause, "The commit");

    if (refused !== undefined) return refused;
    if (!answerLost(cause)) return actionFailureMessage(cause);

    const latest = await connection.call("git.log", { folder, limit: 1 }).then(
      (log) => log.commits[0],
      () => undefined,
    );

    return latest === undefined
      ? actionFailureMessage(cause)
      : {
          tone: "error",
          text: "The connection dropped before the server answered the commit.",
          detail: `The latest commit is now ${latest.id.slice(0, 7)}, “${latest.subject}”.`,
        };
  }
}

/** A pull request pushes its branch first, so a branch that pushes to the default one can't have one. */
export function defaultBranchBlocker(refs: Result<"git.refs">): string | undefined {
  const { branch, default: base } = refs;

  if (branch === undefined || base === undefined) return undefined;
  const named = (ref: string): string => ref.slice(ref.indexOf("/") + 1);
  const upstream = refs.branches.find((known) => known.name === branch)?.upstream;
  const remote = base.includes("/");

  const same =
    upstream === undefined
      ? branch === (remote ? named(base) : base)
      : remote
        ? upstream === base
        : named(upstream) === base;

  return same
    ? `This branch pushes to ${named(base)}, the default branch. Create a branch to open a pull request.`
    : undefined;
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
    ? await connection.call("git.refs", { folder }, { waits: false }).then(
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
