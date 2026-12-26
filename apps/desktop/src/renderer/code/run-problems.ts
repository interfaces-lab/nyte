import type { ChatsRow, IdChat, ProblemsFound } from "@nyte-ai/sdk/server";
import type { Connection } from "@nyte-ai/sdk/connect";
import { useActivityFeed, useChatsFeed, useSnapshotFeed, useWatchLimit } from "@nyte-ai/sdk/react";
import { chatDisplayTitle } from "@nyte-ai/sdk/view";
import { createContext } from "react";
import type { DuringRun } from "../language/lsp.ts";
import { parseLspDiagnostics } from "../language/lsp.ts";
import type { Problem } from "./problems.ts";

export interface RunProblems {
  /** The runs a problem appeared during that still go on. Undefined for a problem like any other. */
  readonly during: (problem: Problem) => DuringRun | undefined;
  /** What is found in the files a run changed, open or not. */
  readonly found: readonly Problem[];
  /** Files a run changed whose problems are not known. */
  readonly unchecked: readonly string[];
}

const NONE: RunProblems = { during: () => undefined, found: [], unchecked: [] };

export const RunProblemsContext = createContext<RunProblems>(NONE);

function sameProblem(problem: Problem): string {
  return [problem.path, problem.source ?? "", problem.code ?? "", problem.message].join("\0");
}

/**
 * What `problems.watch` says of each problem, by its file and text. Its line can be a moment
 * behind or ahead of the one the problem is asked about at, so it only settles which of two alike
 * is meant.
 */
export function runProblems(
  { files, unchecked = [] }: ProblemsFound,
  chats: readonly Pick<ChatsRow, "id" | "title">[],
  waiting: ReadonlySet<IdChat>,
): RunProblems {
  const named = (id: IdChat): DuringRun["chats"][number] => ({
    title: chatDisplayTitle(chats.find((chat) => chat.id === id)),
    waiting: waiting.has(id),
  });
  const found: Problem[] = [];
  const known = new Map<string, { readonly line: number; readonly during?: DuringRun }[]>();

  for (const file of files) {
    for (const { diagnostic, during = [], older = false } of file.problems) {
      const item = parseLspDiagnostics([diagnostic], file.path).items[0];

      if (item === undefined) continue;
      const key = sameProblem(item);
      const alike = known.get(key) ?? [];

      found.push(item);
      known.set(key, alike);
      alike.push({
        line: item.line,
        ...(during.length === 0 ? {} : { during: { chats: during.map(named), older } }),
      });
    }
  }

  return {
    during: (problem) => {
      const alike = known.get(sameProblem(problem)) ?? [];

      return (alike.find(({ line }) => line === problem.line) ?? alike[0])?.during;
    },
    found,
    unchecked,
  };
}

export function useRunProblems(connection: Connection, folder: string): RunProblems {
  const watches = connection.supports("problems.watch");
  const problems = useSnapshotFeed(
    watches ? folder : undefined,
    (signal) => connection.watch("problems.watch", { folder }, { signal }),
    [connection],
  );
  const chats = useChatsFeed(connection, useWatchLimit().limit);
  const activity = useActivityFeed(connection);
  const found = problems.status === "ready" ? problems.data : undefined;
  const rows = chats.status === "ready" ? chats.data : undefined;
  const records = activity.status === "ready" ? activity.data.records : undefined;

  if (found === undefined) return NONE;
  const waiting = (records ?? []).flatMap(({ state, chat }) =>
    state === "blocked" && chat !== undefined ? [chat] : [],
  );

  return runProblems(found, [...(rows?.pinned ?? []), ...(rows?.chats ?? [])], new Set(waiting));
}

export interface ProblemCounts {
  readonly errors: number;
  readonly warnings: number;
  /** Problems that appeared during a run that goes on, which are in neither of the others. */
  readonly during: number;
}

export function countProblems(
  open: readonly Problem[],
  openPaths: ReadonlySet<string>,
  runs: RunProblems,
): ProblemCounts {
  const all = [...open, ...runs.found.filter(({ path }) => !openPaths.has(path))];
  const settled = all.filter((problem) => runs.during(problem) === undefined);

  return {
    errors: settled.filter(({ severity }) => severity === "error").length,
    warnings: settled.filter(({ severity }) => severity === "warning").length,
    during: all.length - settled.length,
  };
}
