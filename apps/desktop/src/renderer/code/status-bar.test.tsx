// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { LanguageStatus } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { StatusBar } from "./status-bar.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let unmount = (): void => undefined;

afterEach(() => {
  unmount();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const tsc = (progress?: LanguageStatus["progress"]): LanguageStatus => ({
  name: "typescript",
  root: "/repo",
  state: "ready",
  ...(progress === undefined ? {} : { progress }),
});

test("the status bar shows a server's work while it loads the project, and nothing once it's done", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  const loading = { title: "Loading", message: "Project 'tsconfig.json'" };
  const answers: (readonly LanguageStatus[])[] = [
    [tsc()],
    [tsc(loading)],
    [tsc(loading)],
    [tsc({ ...loading, done: true })],
  ];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call the status bar's language part makes
  const connection = {
    call: (method: string) =>
      method === "language.status"
        ? Promise.resolve({ servers: answers.shift() ?? [tsc({ ...loading, done: true })] })
        : new Promise(() => undefined),
    supports: () => true,
  } as unknown as Connection;
  const host = document.createElement("div");
  const root = createRoot(host);

  document.body.append(host);
  unmount = () => act(() => root.unmount());
  await act(async () => {
    root.render(
      <StatusBar
        connection={connection}
        folder="/repo"
        repository={null}
        activePath="src/a.tsx"
        filePath="src/a.tsx"
        languageOpen={false}
        onLanguageOpenChange={() => undefined}
        languageReturnFocus={() => true}
        problems={{ errors: 0, warnings: 0, during: 0 }}
        onToggleProblems={() => undefined}
        onToggleTerminal={() => undefined}
        onGoToLine={() => undefined}
        onOpenFile={() => undefined}
      />,
    );
  });
  const work = (): Element | undefined =>
    [...host.querySelectorAll('button[title="Language Tools"]')].find((button) =>
      button.textContent.includes("Loading"),
    );

  expect(work()).toBeUndefined();
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(work()?.textContent).toBe("Loading…");
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(work()?.textContent).toBe("Loading…");
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(work()).toBeUndefined();
  expect(host.textContent).toContain("TSX");
});
