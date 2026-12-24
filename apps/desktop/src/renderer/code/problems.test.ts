import type { Connection } from "@nyte-ai/sdk/connect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProblemsCheck } from "./problems.ts";
import type { Problem } from "./problems.ts";

const FOLDER = "/repo";

function problem(path: string, line: number, message: string): Problem {
  return { path, line, column: 5, severity: "error", message, source: "fake", code: "undefined" };
}

function row(found: Problem) {
  return {
    path: found.path,
    line: found.line,
    column: found.column,
    text: "",
    severity: found.severity,
    code: found.code,
    source: found.source,
    message: found.message,
  };
}

function server(answer: (paths: readonly string[]) => unknown) {
  const asked: (readonly string[])[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call a check makes, answered by the test
  const connection = {
    call: (method: string, params: { readonly paths: readonly string[] }) => {
      expect(method).toBe("code.check");
      expect(params).toEqual({ folder: FOLDER, paths: params.paths, severity: "hint" });
      asked.push(params.paths);

      return Promise.resolve().then(() => answer(params.paths));
    },
  } as unknown as Connection;

  return { connection, asked };
}

const complete = (found: readonly Problem[]) => ({
  diagnostics: found.map(row),
  counts: { errors: found.length, warnings: 0, information: 0, hints: 0 },
  checkers: [{ name: "typescript", files: 1 }],
  answer: { state: "complete", provider: "typescript", checked: "1 file" },
});

const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(1000);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("lists what code.check finds in the open files, and says what the check left unchecked", async () => {
  const gone = problem("app/main.ts", 3, "undefined: gone");
  const { connection, asked } = server(() => ({
    ...complete([gone]),
    answer: {
      state: "partial",
      checked: "1 file",
      unchecked: [{ what: "1 file in loose", why: "clangd finds errors building by guess" }],
    },
  }));
  const check = new ProblemsCheck(connection, FOLDER);
  const seen: unknown[] = [];

  check.subscribe(() => seen.push(check.get()));
  expect(check.get()).toBeUndefined();
  check.update(["loose/broken.h", "app/main.ts"], [gone, problem("loose/broken.h", 1, "guessed")]);
  await settle();

  expect(asked).toEqual([["app/main.ts", "loose/broken.h"]]);
  expect(check.get()).toEqual({
    problems: [gone],
    note: "Partial. Not checked: 1 file in loose (clangd finds errors building by guess).",
  });
  expect(seen).toHaveLength(1);

  check.update(["loose/broken.h", "app/main.ts"], [gone, problem("loose/broken.h", 1, "guessed")]);
  await settle();
  expect(asked).toHaveLength(1);
});

test("checks again when a file's language server reports what the check has not answered, and not for a report the check itself caused", async () => {
  const before = problem("lib/a.c", 2, "undefined: gone");
  const after = problem("lib/a.c", 4, "undefined: lost");
  let finds: readonly Problem[] = [before];
  const { connection, asked } = server(() => complete(finds));
  const check = new ProblemsCheck(connection, FOLDER);

  check.update(["lib/a.c"], [before]);
  await settle();
  expect(asked).toHaveLength(1);

  check.update(["lib/a.c"], []);
  await settle();
  expect(asked).toHaveLength(2);
  check.update(["lib/a.c"], [before]);
  await settle();
  check.update(["lib/a.c"], []);
  await settle();
  check.update(["lib/a.c"], [before]);
  await settle();
  expect(asked).toHaveLength(2);

  finds = [after];
  check.update(["lib/a.c"], [after]);
  await settle();
  expect(asked).toHaveLength(3);
  expect(check.get()?.problems).toEqual([after]);
});

test("checks again when a file opens or closes, and asks nothing with none open", async () => {
  const { connection, asked } = server(() => complete([]));
  const check = new ProblemsCheck(connection, FOLDER);

  check.update([], []);
  await settle();
  expect(asked).toEqual([]);
  expect(check.get()).toEqual({ problems: [], note: undefined });

  check.update(["a.ts"], []);
  await settle();
  check.update(["a.ts", "b.ts"], []);
  await settle();
  check.update(["b.ts"], []);
  await settle();
  expect(asked).toEqual([["a.ts"], ["a.ts", "b.ts"], ["b.ts"]]);
});

test("says why nothing was checked, and keeps the last list when a check fails", async () => {
  const gone = problem("a.rs", 1, "unresolved");
  let answer: () => unknown = () => complete([gone]);
  const { connection } = server(() => answer());
  const check = new ProblemsCheck(connection, FOLDER);

  check.update(["a.rs"], [gone]);
  await settle();
  expect(check.get()).toEqual({ problems: [gone], note: undefined });

  answer = () => {
    throw new Error("The connection to the server closed.");
  };
  check.update(["a.rs", "b.rs"], [gone]);
  await settle();
  expect(check.get()).toEqual({
    problems: [gone],
    note: "Can't check: The connection to the server closed.",
  });

  answer = () => ({
    ...complete([]),
    checkers: [],
    answer: {
      state: "unavailable",
      provider: "rust-analyzer",
      reason: "rust-analyzer has no diagnosticProvider",
    },
  });
  check.update(["a.rs"], [gone]);
  await settle();
  expect(check.get()).toEqual({
    problems: [],
    note: "Unavailable: rust-analyzer has no diagnosticProvider",
  });
});
