import type { Connection } from "../connect/index.ts";
import type { Result } from "../server/client.ts";
import type { GitActionResult } from "./pull-request.ts";

/** What a refused commit needs: the folder to trust, and what of the repository's own would then run. */
export interface CommitTrust {
  readonly folder: string;
  readonly runs: readonly string[];
  /** The branch and files the commit was refused with. */
  readonly state: string;
}

export interface CheckedCommit {
  readonly folder: string;
  readonly stage: readonly string[] | undefined;
  /** The commit is pushed after. */
  readonly push: boolean;
}

function check(
  connection: Pick<Connection, "call">,
  { folder, stage, push }: CheckedCommit,
): Promise<Result<"git.check_commit">> {
  return connection.call("git.check_commit", {
    folder,
    ...(stage === undefined ? {} : { stage: [...stage] }),
    ...(push ? { push } : {}),
  });
}

function listRuns({ commit, push }: Result<"git.check_commit">): readonly string[] {
  return [...new Set([...commit, ...push])];
}

/**
 * The answer to a refused commit, with the trust it waits for. As it was when it was refused for something
 * else, or would run what the server can't check: then the folder is trusted by itself.
 */
export async function offerTrust(
  connection: Pick<Connection, "call" | "supports">,
  commit: CheckedCommit,
  refused: "commit" | "push",
  answer: GitActionResult,
): Promise<GitActionResult> {
  if (!connection.supports("git.check_commit")) return answer;
  const checked = await check(connection, commit).catch(() => undefined);

  if (checked?.folder === undefined || checked[refused].length === 0) return answer;
  const { folder, state } = checked;
  const runs = listRuns(checked);
  const names = runs.map((run) => `the ${run}`);
  const last = names.pop() ?? "";
  const listed = names.length === 0 ? last : `${names.join(", ")} and ${last}`;

  return {
    ...answer,
    detail: `Git would use ${listed} here, which the repository sets up. Nyte leaves that off until ${folder} is trusted.`,
    trust: { folder, runs, state },
  };
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

const CHANGED: GitActionResult = {
  tone: "error",
  text: "Nothing was committed.",
  detail: "The files, the branch or what Git would run changed since.",
};

/**
 * Trusts the folder a commit was refused for, unless the commit wouldn't be the same any more, and takes
 * the trust back when it changed while it was given. Answers why there is no commit to make.
 */
export async function trustForCommit(
  connection: Pick<Connection, "call">,
  commit: CheckedCommit,
  trust: CommitTrust,
): Promise<GitActionResult | undefined> {
  const now = await check(connection, commit).catch(errorMessage);

  if (typeof now === "string") return { ...CHANGED, detail: now };
  const trusted = now.folder === undefined;

  const same =
    now.state === trust.state &&
    (trusted ||
      (now.folder === trust.folder && listRuns(now).join("\n") === trust.runs.join("\n")));

  if (!same) return CHANGED;
  if (trusted) return undefined;
  const { folder } = trust;

  try {
    await connection.call("workspace.trust", { folder, trusted: true });
  } catch (cause) {
    return {
      tone: "error",
      text: `Couldn’t trust ${folder}, so nothing was committed.`,
      detail: errorMessage(cause),
    };
  }

  const after = await check(connection, commit).catch(() => undefined);

  if (after?.state === trust.state) return undefined;

  return connection.call("workspace.trust", { folder, trusted: false }).then(
    () => CHANGED,
    () => ({ ...CHANGED, detail: `${CHANGED.detail} ${folder} is still trusted.` }),
  );
}
