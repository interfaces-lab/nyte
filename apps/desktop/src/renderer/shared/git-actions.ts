import { useSyncExternalStore } from "react";
import { actionFailureMessage } from "@nyte-ai/sdk/view";
import type { CommitTrust, GitActionResult } from "@nyte-ai/sdk/view";
import { listenerSet } from "../lib/listener-set.ts";

export type GitAction = "commit" | "push" | "checkout" | "create";

/** A folder's commit message, and the one change to its repository that runs or ran last. */
export interface GitWork {
  readonly message: string;
  readonly running: GitAction | undefined;
  readonly result: GitActionResult | undefined;
  /** Trusts the folder the result names and runs the same action again. */
  readonly trustAndRun: (() => Promise<GitActionResult | undefined>) | undefined;
}

export function namePaths(paths: readonly string[]): string {
  const [first = "", ...rest] = paths;

  return rest.length === 0 ? first : `${first} and ${String(rest.length)} more`;
}

export function conflictNote(conflicted: readonly string[]): string | undefined {
  if (conflicted.length === 0) return undefined;
  const [has, them] =
    conflicted.length === 1 ? ["has a conflict", "it"] : ["have conflicts", "them"];

  return `${namePaths(conflicted)} ${has}. Resolve and stage ${them} to commit.`;
}

/** What to say of the changed files the server left out of its list, some of them staged. */
export function unlistedNote(count: number, staged: number): string {
  const listed = `${String(count)} more changed ${count === 1 ? "file isn’t" : "files aren’t"} listed`;

  return staged === 0 ? `${listed}.` : `${listed}, ${String(staged)} of them staged.`;
}

const MESSAGE_KEY = "nyte.commit-message:";

const works = new Map<string, GitWork>();

const listeners = listenerSet();

const NO_WORK: GitWork = {
  message: "",
  running: undefined,
  result: undefined,
  trustAndRun: undefined,
};

export function gitWork(folder: string | undefined): GitWork {
  if (folder === undefined) return NO_WORK;
  const held = works.get(folder);

  if (held !== undefined) return held;
  const message = sessionStorage.getItem(`${MESSAGE_KEY}${folder}`) ?? "";
  const work = message === "" ? NO_WORK : { ...NO_WORK, message };
  works.set(folder, work);

  return work;
}

function change(folder: string, changes: Partial<GitWork>): void {
  works.set(folder, { ...gitWork(folder), ...changes });
  listeners.notify();
}

export function useGitWork(folder: string | undefined): GitWork {
  const read = (): GitWork => gitWork(folder);

  return useSyncExternalStore(listeners.subscribe, read, read);
}

export function setCommitMessage(folder: string, message: string): void {
  change(folder, message === gitWork(folder).message ? {} : { message, trustAndRun: undefined });

  if (message === "") sessionStorage.removeItem(`${MESSAGE_KEY}${folder}`);
  else sessionStorage.setItem(`${MESSAGE_KEY}${folder}`, message);
}

export function showGitResult(folder: string, result: GitActionResult | undefined): void {
  change(folder, { result, trustAndRun: undefined });
}

/** Runs one change to the folder's repository at a time. It goes on when the view that began it is gone. */
export async function runGitAction(
  folder: string,
  action: GitAction,
  run: (trust: CommitTrust | undefined) => Promise<GitActionResult>,
  trust?: CommitTrust,
): Promise<GitActionResult | undefined> {
  if (gitWork(folder).running !== undefined) return undefined;
  change(folder, { running: action, result: undefined, trustAndRun: undefined });
  const result = await run(trust).catch(actionFailureMessage);
  const needed = result.trust;
  change(folder, {
    running: undefined,
    result,
    trustAndRun:
      needed === undefined ? undefined : async () => runGitAction(folder, action, run, needed),
  });

  return result;
}
