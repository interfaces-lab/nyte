// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { LanguageStatus } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { LanguageTools } from "./language-tools.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let unmount = (): void => undefined;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  unmount();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const TYPESCRIPT: LanguageStatus = {
  name: "typescript",
  kind: "server",
  root: "/repo",
  state: "ready",
};

async function mount(
  servers: readonly LanguageStatus[],
  restarts = true,
): Promise<{ readonly calls: unknown[][]; readonly opened: string[] }> {
  const calls: unknown[][] = [];
  const opened: string[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls the language tools make
  const connection = {
    call: (method: string, params: unknown) => {
      calls.push([method, params]);

      return Promise.resolve(method === "language.status" ? { servers } : {});
    },
    supports: () => restarts,
  } as unknown as Connection;
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  unmount = () => act(() => root.unmount());
  act(() =>
    root.render(
      <LanguageTools
        connection={connection}
        folder="/repo"
        path="src/a.ts"
        onOpenFile={(path) => opened.push(path)}
      />,
    ),
  );
  await settle();

  return { calls, opened };
}

async function press(label: string): Promise<void> {
  const target = [...document.querySelectorAll("button")].find((button) =>
    button.textContent.includes(label),
  );

  if (target === undefined) throw new Error(`no button says ${label}`);
  act(() => target.click());
  await settle();
}

function rows(): string[] {
  return [...document.querySelectorAll('[role="dialog"] [data-slot="row"]')].map(
    (row) => row.textContent,
  );
}

test("lists a file's tools, with why one failed and the way to its config", async () => {
  const { opened } = await mount([
    TYPESCRIPT,
    { name: "oxlint", kind: "linter", root: "/repo", state: "ready" },
    {
      name: "oxfmt",
      kind: "formatter",
      root: "/repo",
      state: "failed",
      message: "Failed to load .oxfmtrc.json",
      config: "/repo/.oxfmtrc.json",
    },
  ]);

  await press("oxfmt failed");
  expect(rows()).toEqual([
    "typescriptLanguage server",
    "oxlintLinter",
    "oxfmtFailed",
    "Failed to load .oxfmtrc.json",
    "Open .oxfmtrc.json",
    "Restart All",
  ]);
  await press("Open .oxfmtrc.json");
  expect(opened).toEqual(["/repo/.oxfmtrc.json"]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test("restarts the tools and trusts the folder, and asks how they are again after each", async () => {
  const { calls } = await mount([
    { ...TYPESCRIPT, state: "untrusted", message: "the folder isn't trusted", untrusted: "/repo" },
  ]);
  const asked = (): number => calls.filter(([method]) => method === "language.status").length;

  await press("typescript off");
  expect(rows()).toEqual(["typescriptOff", "the folder isn't trusted", "Trust Folder"]);
  const before = asked();

  await press("Trust Folder");
  expect(calls).toContainEqual(["workspace.trust", { folder: "/repo", trusted: true }]);
  expect(asked()).toBeGreaterThan(before);
  unmount();

  const second = await mount([TYPESCRIPT]);

  act(() => document.querySelector<HTMLElement>('button[aria-label="Language Tools"]')?.click());
  await settle();
  await press("Restart typescript");
  expect(second.calls).toContainEqual(["language.restart", { folder: "/repo", path: "src/a.ts" }]);
});

test("offers no restart against a server that has none, and draws nothing for a file no tool serves", async () => {
  await mount([TYPESCRIPT], false);
  act(() => document.querySelector<HTMLElement>('button[aria-label="Language Tools"]')?.click());
  await settle();
  expect(rows()).toEqual(["typescriptLanguage server"]);
  unmount();

  await mount([]);
  expect(document.querySelector("button")).toBeNull();
});

test("the item says of a tool what its row says", async () => {
  await mount([{ name: "oxlint", kind: "linter", root: "/repo", state: "missing" }]);
  expect(document.querySelector("button")?.textContent).toBe("oxlint not installed");
  await press("oxlint not installed");
  expect(rows()).toEqual(["oxlintNot installed"]);
});

test("an action while an answer is awaited leaves one question in turn, and none after the file is closed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const awaited: (() => void)[] = [];
  let asked = 0;
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls the language tools make
  const connection = {
    call: (method: string) => {
      if (method !== "language.status") return Promise.resolve({});
      asked += 1;

      return new Promise((resolve) => {
        awaited.push(() => resolve({ servers: [{ ...TYPESCRIPT, state: "failed" }] }));
      });
    },
    supports: () => true,
  } as unknown as Connection;
  const answer = async (): Promise<void> => {
    for (const resolve of awaited.splice(0)) resolve();
    await act(() => vi.advanceTimersByTimeAsync(0));
  };
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  unmount = () => act(() => root.unmount());
  act(() =>
    root.render(
      <LanguageTools
        connection={connection}
        folder="/repo"
        path="src/a.ts"
        onOpenFile={() => undefined}
      />,
    ),
  );
  await answer();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  act(() => document.querySelector("button")?.click());
  await act(() => vi.advanceTimersByTimeAsync(0));
  act(() =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent.includes("Restart"))
      ?.click(),
  );
  await act(() => vi.advanceTimersByTimeAsync(0));
  await answer();
  const before = asked;

  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(asked - before).toBe(1);
  await answer();
  unmount();
  unmount = () => undefined;
  const closed = asked;

  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(asked).toBe(closed);
});
