import type { Connection } from "../connect/index.ts";
import type { CommitTrust } from "./commit-trust.ts";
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
  /** The trust the action waits for. */
  readonly trust?: CommitTrust;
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
 * unstaged again when the commit is refused. With expect, nothing is committed once git.check_commit
 * would answer another state.
 */
export async function commitChanges(
  connection: Pick<Connection, "call">,
  folder: string,
  message: string,
  stage?: readonly string[],
  expect?: string,
): Promise<GitActionResult> {
  try {
    await connection.call("git.commit", {
      folder,
      message,
      ...(stage === undefined ? {} : { stage: [...stage] }),
      ...(expect === undefined ? {} : { expect }),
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

/**
 * Why the branch HEAD is on can't be pushed for a pull request, which may go to no branch but its own.
 * `remote` is the one the pull request goes into. `git.refs` names the default branch of one remote only,
 * so git.push asks the remote itself when it is given `pull_request`.
 */
export function pullRequestPushBlocker(
  refs: Result<"git.refs">,
  remote: string | undefined,
): string | undefined {
  const { branch, branches, remotes } = refs;

  if (branch === undefined) return undefined;

  const split = (ref: string) => {
    const on = remotes
      .filter((name) => ref.startsWith(`${name}/`))
      .reduce((longest, name) => (name.length > longest.length ? name : longest), "");

    return on === "" ? undefined : { remote: on, name: ref.slice(on.length + 1) };
  };

  const upstream = branches.find((known) => known.name === branch)?.upstream;
  const tracked = upstream === undefined ? undefined : split(upstream);
  const tracksLocal = tracked === undefined && branches.some((known) => known.name === upstream);

  if (upstream !== undefined && !tracksLocal && tracked?.name !== branch) {
    return `${branch} tracks ${upstream}, so a pull request would push to that branch. Run git branch --unset-upstream to give ${branch} a branch of its own.`;
  }

  const target = tracked?.remote ?? (remotes.length === 1 ? remotes[0] : undefined) ?? "origin";
  const base = refs.default === undefined ? undefined : split(refs.default);

  if (base === undefined) {
    const unknown = remote ?? target;

    return `Git doesn’t know the default branch of ${unknown}. Run git remote set-head ${unknown} --auto in the repository.`;
  }

  return branch === base.name && (target === base.remote || target === remote)
    ? `This branch pushes to ${branch}, the default branch. Create a branch to open a pull request.`
    : undefined;
}

export interface PullRequestPush {
  readonly folder: string;
  /** The branch the user means, which has to be the one checked out. */
  readonly branch: string;
  /** The remote the pull request goes into. */
  readonly remote: string | undefined;
}

const nothingPushed = (detail: string): GitActionResult => ({
  tone: "error",
  text: "Nothing was pushed.",
  detail,
});

/** Why the branch isn't pushed for the pull request, as far as the repository's own refs tell. */
export async function refusePullRequestBranch(
  connection: Pick<Connection, "call">,
  { folder, branch, remote }: PullRequestPush,
): Promise<GitActionResult | undefined> {
  const blocker = await connection
    .call("git.refs", { folder }, { waits: false })
    .then(
      (refs) =>
        refs.branch === branch
          ? pullRequestPushBlocker(refs, remote)
          : `${branch} is no longer checked out.`,
      errorMessage,
    );

  return blocker === undefined ? undefined : nothingPushed(blocker);
}

/** Why git.push would refuse the pull request's branch. Asks before a commit that is only wanted with it. */
export async function refusePullRequestPush(
  connection: Pick<Connection, "call" | "supports">,
  { folder, branch }: PullRequestPush,
): Promise<GitActionResult | undefined> {
  if (!connection.supports("git.check_push")) return undefined;

  return connection.call("git.check_push", { folder, pull_request: branch }, { waits: false }).then(
    () => undefined,
    (cause: unknown) => nothingPushed(errorMessage(cause)),
  );
}

/** Pushes the branch of a pull request, or nothing when that would change another branch. */
export async function pushForPullRequest(
  connection: Pick<Connection, "call" | "supports">,
  push: PullRequestPush & { readonly id: IdPush },
): Promise<GitActionResult> {
  return (
    (await refusePullRequestBranch(connection, push)) ??
    pushBranch(
      connection,
      push.folder,
      push.id,
      connection.supports("git.push", "pull_request") ? push.branch : undefined,
    )
  );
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
  pullRequest?: string,
): Promise<GitActionResult> {
  const params =
    pullRequest === undefined ? { folder, id } : { folder, id, pull_request: pullRequest };
  const pushed = await connection.call("git.push", params).then(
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

  if (
    pullRequest !== undefined &&
    pushed.cause instanceof ServerError &&
    pushed.cause.code === "conflict"
  ) {
    return nothingPushed(pushed.cause.message);
  }

  return pushed.result === undefined
    ? (refusedMessage(pushed.cause, "The push") ?? actionFailureMessage(pushed.cause))
    : pushResultMessage(pushed.result);
}

export async function openPullRequest(
  connection: Pick<Connection, "call" | "supports">,
  {
    branch,
    ...input
  }: {
    readonly folder: string;
    readonly branch: string;
    readonly title?: string;
    readonly body?: string;
    readonly draft?: boolean;
  },
): Promise<GitActionResult> {
  try {
    return pullRequestResultMessage(
      await connection.call(
        "github.create_pull_request",
        connection.supports("github.create_pull_request", "branch") ? { ...input, branch } : input,
      ),
    );
  } catch (cause) {
    if (cause instanceof ServerError && cause.code === "conflict") {
      return { tone: "error", text: "Couldn’t open the pull request.", detail: cause.message };
    }

    throw cause;
  }
}
