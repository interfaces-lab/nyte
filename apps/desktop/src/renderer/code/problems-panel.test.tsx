// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProblemsPanel } from "./problems-panel.tsx";
import type { Problem } from "./problems.ts";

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
