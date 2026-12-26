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
  const signals: AbortSignal[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call a check makes, answered by the test
  const connection = {
    call: (
      method: string,
      params: { readonly paths: readonly string[] },
      options: { readonly signal: AbortSignal },
    ) => {
      expect(method).toBe("code.check");
      expect(params).toEqual({ folder: FOLDER, paths: params.paths, severity: "hint" });
      asked.push(params.paths);
      signals.push(options.signal);

      return Promise.race([
        Promise.resolve().then(() => answer(params.paths)),
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      ]);
    },
  } as unknown as Connection;

  return { connection, asked, signals };
}

const never = (): Promise<never> => new Promise(() => {});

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
  expect(check.get()).toEqual({ checked: undefined, waiting: false });
  check.update(["loose/broken.h", "app/main.ts"], [gone, problem("loose/broken.h", 1, "guessed")]);
  await settle();

  expect(asked).toEqual([["app/main.ts", "loose/broken.h"]]);
  expect(check.get().checked).toEqual({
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
  expect(check.get().checked?.problems).toEqual([after]);
});

test("checks again when a file opens or closes, and asks nothing with none open", async () => {
  const { connection, asked } = server(() => complete([]));
  const check = new ProblemsCheck(connection, FOLDER);

  check.update([], []);
  await settle();
  expect(asked).toEqual([]);
  expect(check.get()).toEqual({ checked: { problems: [], note: undefined }, waiting: false });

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
  expect(check.get().checked).toEqual({ problems: [gone], note: undefined });

  answer = () => {
    throw new Error("The connection to the server closed.");
  };
  check.update(["a.rs", "b.rs"], [gone]);
  await settle();
  expect(check.get().checked).toEqual({
    problems: [gone],
    note: "Can’t check: The connection to the server closed.",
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
  expect(check.get().checked).toEqual({
    problems: [],
    note: "Unavailable: rust-analyzer can’t list problems when asked",
    nothing: true,
  });
});

test("says it is waiting once a check has run for a second, with nothing listed before the first answer and the last list kept after it", async () => {
  const gone = problem("a.ts", 1, "undefined: gone");
  let answer: () => unknown = never;
  const { connection } = server(() => answer());
  const check = new ProblemsCheck(connection, FOLDER);

  check.update(["a.ts"], [gone]);
  await vi.advanceTimersByTimeAsync(900);
  expect(check.get()).toEqual({ checked: undefined, waiting: false });
  await vi.advanceTimersByTimeAsync(100);
  expect(check.get()).toEqual({ checked: undefined, waiting: true });

  answer = () => complete([gone]);
  check.update(["a.ts", "b.ts"], [gone]);
  await vi.advanceTimersByTimeAsync(200);
  expect(check.get()).toEqual({ checked: { problems: [gone], note: undefined }, waiting: false });

  answer = never;
  check.update(["b.ts"], []);
  await vi.advanceTimersByTimeAsync(1100);
  expect(check.get()).toEqual({ checked: { problems: [gone], note: undefined }, waiting: false });
  await vi.advanceTimersByTimeAsync(100);
  expect(check.get()).toEqual({ checked: { problems: [gone], note: undefined }, waiting: true });
});

test("cancels a check in flight when a file opens or closes and when the panel closes, and not when a language server reports", async () => {
  const gone = problem("a.ts", 1, "undefined: gone");
  let answer: () => unknown = never;
  const { connection, asked, signals } = server(() => answer());
  const check = new ProblemsCheck(connection, FOLDER);

  check.update(["a.ts"], []);
  await vi.advanceTimersByTimeAsync(0);
  expect(asked).toEqual([["a.ts"]]);

  check.update(["a.ts"], [gone]);
  await vi.advanceTimersByTimeAsync(500);
  expect(signals[0]?.aborted).toBe(false);
  expect(asked).toHaveLength(1);

  check.update(["a.ts", "b.ts"], [gone]);
  expect(signals[0]?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(200);
  expect(asked).toEqual([["a.ts"], ["a.ts", "b.ts"]]);
  expect(signals[1]?.aborted).toBe(false);

  check.update(["a.ts"], [gone]);
  expect(signals[1]?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(200);
  expect(asked).toEqual([["a.ts"], ["a.ts", "b.ts"], ["a.ts"]]);

  check.stop();
  expect(signals[2]?.aborted).toBe(true);
  expect(check.get()).toEqual({ checked: undefined, waiting: false });
  answer = () => complete([gone]);
  await settle();
  expect(asked).toHaveLength(3);
  expect(check.get().checked).toBeUndefined();
});

test("lists what a server that can't be asked reports by itself, as it reports it, beside what the others answer", async () => {
  const typed = problem("a.ts", 1, "Cannot find name 'gone'.");
  const fixed = problem("a.ts", 9, "Cannot find name 'lost'.");
  const answered = problem("b.go", 2, "undefined: gone");
  const { connection, asked } = server((paths) => ({
    ...complete(paths.includes("b.go") ? [answered] : []),
    checkers: paths.includes("b.go") ? [{ name: "gopls", files: 1 }] : [],
    published: ["a.ts"],
    answer: paths.includes("b.go")
      ? {
          state: "partial",
          unchecked: [{ what: "a.ts", why: "typescript has no diagnosticProvider" }],
          declared:
            ".nyte/code.json declares how gopls starts, not used: the folder is not trusted",
        }
      : { state: "unavailable", reason: "typescript has no diagnosticProvider" },
  }));
  const check = new ProblemsCheck(connection, FOLDER);

  check.update(["a.ts"], [typed]);
  await settle();
  expect(check.get().checked).toEqual({ problems: [typed], note: undefined });
  check.update(["a.ts"], [fixed]);
  expect(check.get().checked).toEqual({ problems: [fixed], note: undefined });
  await settle();
  expect(asked).toEqual([["a.ts"]]);

  check.update(["a.ts", "b.go"], [fixed, answered]);
  await settle();
  expect(check.get().checked).toEqual({
    problems: [answered, fixed],
    note: ".nyte/code.json declares how gopls starts, not used: the folder is not trusted.",
  });
});
