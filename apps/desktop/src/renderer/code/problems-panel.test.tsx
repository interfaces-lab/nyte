// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProblemsPanel } from "./problems-panel.tsx";
import type { Problem } from "./problems.ts";
import { runProblems } from "./run-problems.ts";

const quiet = runProblems({ files: [] }, [], new Set());

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a render with the same open files and diagnostics works nothing out again, and one with another diagnostic does", async () => {
  let read = 0;
  const found = (line: number): Problem => ({
    path: "a.ts",
    line,
    column: 1,
    severity: "error",
    get message() {
      read += 1;

      return "undefined: gone";
    },
  });
  const calls: unknown[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call the panel makes
  const connection = {
    supports: () => true,
    call: (...asked: readonly unknown[]) => {
      calls.push(asked);

      return Promise.resolve({ diagnostics: [], checkers: [], answer: { state: "complete" } });
    },
  } as unknown as Connection;
  const root = createRoot(document.createElement("div"));
  const render = async (...diagnostics: readonly Problem[]): Promise<void> => {
    await act(async () => {
      root.render(
        <ProblemsPanel
          connection={connection}
          folder="/repo"
          paths={["a.ts"]}
          diagnostics={diagnostics}
          runs={quiet}
          onSelect={() => undefined}
          onClose={() => undefined}
        />,
      );
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));
  };
  const held = found(1);

  await render(held);
  expect(calls).toHaveLength(1);
  const before = read;

  await render(held);
  expect(read).toBe(before);
  await render(held, found(2));
  expect(read).toBeGreaterThan(before);
  await act(async () => root.unmount());
});

test.each([
  [
    { state: "unavailable", reason: "pyright is not installed" },
    0,
    "Unavailable: pyright is not installed",
    "",
  ],
  [
    { state: "partial", unchecked: [{ what: "b.py", why: "pyright is not installed" }] },
    1,
    "Partial. Not checked: b.py (pyright is not installed).",
    "No problems in the files that were checked.",
  ],
  [{ state: "complete" }, 1, "", "No problems in open files."],
])("an empty list after %o says what of the files is clean", async (answer, files, note, says) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call the panel makes
  const connection = {
    supports: () => true,
    call: () => Promise.resolve({ diagnostics: [], checkers: [{ name: "fake", files }], answer }),
  } as unknown as Connection;
  const host = document.createElement("div");
  const root = createRoot(host);

  await act(async () => {
    root.render(
      <ProblemsPanel
        connection={connection}
        folder="/repo"
        paths={["a.py", "b.py"]}
        diagnostics={[]}
        runs={quiet}
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    );
  });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(host.querySelector('[role="note"]')?.textContent ?? "").toBe(note);
  expect(host.querySelector("[aria-busy]")?.textContent).toBe(says);
  await act(async () => root.unmount());
});

test("a problem that appeared during a run is under its chat, out of the counts, until the run ends", async () => {
  const at = (line: number, message: string): Record<string, unknown> => ({
    range: { start: { line, character: 0 }, end: { line, character: 1 } },
    severity: 1,
    source: "compiler",
    message,
  });
  const files = (during?: `chat_${string}`[]): Parameters<typeof runProblems>[0]["files"] => [
    { path: "mine.go", problems: [{ diagnostic: at(40, "declared and not used: discount") }] },
    {
      path: "shop/checkout.go",
      problems: [{ diagnostic: at(87, "undefined: cart.Total"), during, older: true }],
    },
  ];
  const chats = [{ id: "chat_1" as const, title: "Split the cart service" }];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a server without code.check is asked nothing
  const connection = { supports: () => false } as unknown as Connection;
  const host = document.createElement("div");
  const root = createRoot(host);
  const show = async (runs: ReturnType<typeof runProblems>): Promise<void> =>
    act(async () =>
      root.render(
        <ProblemsPanel
          connection={connection}
          folder="/repo"
          paths={[]}
          diagnostics={[]}
          runs={runs}
          onSelect={() => undefined}
          onClose={() => undefined}
        />,
      ),
    );
  const errors = (): string | undefined =>
    [...host.querySelectorAll("button")].find((button) => button.textContent.startsWith("Errors"))
      ?.textContent;
  const during = (): string | undefined =>
    host.querySelector('[aria-label^="Appeared during a run"]')?.textContent;

  await show(runProblems({ files: files(["chat_1"]) }, chats, new Set()));
  expect(errors()).toBe("Errors1");
  expect(during()).toContain("Appeared during a run (1)Split the cart service · still working");
  expect(during()).toContain("undefined: cart.TotalcompilerMay be oldercheckout.go:88");

  await show(runProblems({ files: files(["chat_1"]) }, chats, new Set(["chat_1"])));
  expect(during()).toContain("Split the cart service · waiting for your answer");

  await show(runProblems({ files: files() }, chats, new Set()));
  expect(errors()).toBe("Errors2");
  expect(during()).toBeUndefined();
  expect(host.textContent).toContain("undefined: cart.Total");
  await act(async () => root.unmount());
});
