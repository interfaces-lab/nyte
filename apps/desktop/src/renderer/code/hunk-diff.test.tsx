// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { DiffDocumentView } from "./diff-document.tsx";
import type { DiffScope } from "./split-layout.ts";
import { deviceSettings } from "./settings/device.ts";
import { createWorkspaceFeed } from "./workspace-feed.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const FIRST = "@@ -1,5 +1,5 @@\n 1\n-2\n+two\n 3\n 4\n 5\n";

const SECOND = "@@ -16,5 +16,6 @@ end\n 16\n 17\n 18\n-19\n+nineteen\n+nineteen and a half\n 20\n";

const PATCH = `diff --git a/a.txt b/a.txt\nindex 1111111..2222222 100644\n--- a/a.txt\n+++ b/a.txt\n${FIRST}${SECOND}`;

const unmounts: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("requestIdleCallback", () => 0);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(4000);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ width: 1000, height: 20 }),
  );
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

type Answer = (params: Record<string, unknown>) => unknown;

async function openDiff(
  scope: DiffScope,
  answers: Record<string, Answer> = {},
  supportsHunks = true,
) {
  const calls: { readonly method: string; readonly params: Record<string, unknown> }[] = [];
  const changes = [
    {
      done: false,
      value: {
        cursor: "1",
        repository: { root: "/repo", head: "abc1234", branch: "main" },
        files: [
          { id: "f1", path: "a.txt", status: "modified", index: "modified", worktree: "modified" },
        ],
      },
    },
  ];
  const connection = {
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    supports: (method: string, param?: string) => supportsHunks || param !== "hunk",
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });

      return (
        answers[method]?.(params) ??
        (method === "git.patches"
          ? { patches: [{ id: "p1", path: "a.txt", status: "modified", patch: PATCH }] }
          : { cursor: "2" })
      );
    },
    watch: (method: string) => ({
      [Symbol.asyncIterator]: () => ({
        next: async () =>
          (method === "git.watch" ? changes.shift() : undefined) ?? new Promise(() => undefined),
      }),
    }),
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls a diff makes.
  const server = connection as unknown as Connection;
  const feed = createWorkspaceFeed(server, "/repo");
  unmounts.push(feed.start());
  await settle();

  const root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() =>
    root.render(
      <DiffDocumentView
        connection={server}
        feed={feed}
        folder="/repo"
        path="a.txt"
        scope={scope}
        diffStyle="unified"
        settings={deviceSettings}
        onOpenFile={() => undefined}
      />,
    ),
  );
  unmounts.push(() => act(() => root.unmount()));
  await vi.waitFor(
    async () => {
      await settle();
      expect(
        document.querySelector(supportsHunks ? "[aria-checked]" : "diffs-container"),
      ).not.toBeNull();
    },
    { timeout: 4000 },
  );

  const sent = (method: string) => calls.filter((call) => call.method === method);

  return { sent };
}

function control(name: string): HTMLElement {
  const found =
    document.querySelector<HTMLElement>(`[aria-label="${name}"]`) ??
    [...document.querySelectorAll<HTMLElement>("button")].find(
      (candidate) => candidate.textContent === name,
    );

  if (found === undefined || found === null) throw new Error(`no control ${name}`);

  return found;
}

async function press(name: string): Promise<void> {
  await act(async () => control(name).click());
  await settle();
}

async function clickLineNumber(
  hunk: number,
  type: string,
  line: number,
  shiftKey = false,
): Promise<void> {
  const shadow = [...document.querySelectorAll("diffs-container")][hunk]?.shadowRoot;
  const number = shadow?.querySelector(
    `[data-gutter] [data-line-type="${type}"][data-column-number="${String(line)}"]`,
  );

  if (number === null || number === undefined) throw new Error(`no line ${String(line)}`);
  await act(async () => {
    for (const kind of ["pointerdown", "pointerup", "click"]) {
      number.dispatchEvent(
        new PointerEvent(kind, { bubbles: true, composed: true, button: 0, shiftKey }),
      );
    }
  });
  await settle();
}

test("ticking a hunk stages git's own text of it under the file's id", async () => {
  const { sent } = await openDiff("unstaged");

  expect(sent("git.patches").map((call) => call.params)).toEqual([
    { folder: "/repo", old: "index", new: "worktree", paths: ["a.txt"] },
  ]);
  expect(control("Stage lines 1–5").getAttribute("aria-checked")).toBe("false");
  await press("Stage lines 16–21");
  expect(sent("git.stage").map((call) => call.params)).toEqual([
    { folder: "/repo", paths: ["a.txt"], hunk: { id: "p1", text: SECOND } },
  ]);
});

test("selected line numbers stage only those lines, by their place in the hunk", async () => {
  const { sent } = await openDiff("unstaged");

  await clickLineNumber(1, "change-deletion", 19);
  await clickLineNumber(1, "change-addition", 19, true);
  await press("Stage 2 Lines");
  expect(sent("git.stage").map((call) => call.params)).toEqual([
    { folder: "/repo", paths: ["a.txt"], hunk: { id: "p1", text: SECOND, lines: [4, 5] } },
  ]);
});

test("unticking a staged hunk unstages it", async () => {
  const { sent } = await openDiff("staged");

  expect(sent("git.patches").map((call) => call.params)).toEqual([
    { folder: "/repo", old: "HEAD", new: "index", paths: ["a.txt"] },
  ]);
  expect(() => control("Discard lines 1–5")).toThrow();
  await press("Unstage lines 1–5");
  expect(sent("git.unstage").map((call) => call.params)).toEqual([
    { folder: "/repo", paths: ["a.txt"], hunk: { id: "p1", text: FIRST } },
  ]);
});

test("a hunk is discarded only once the dialog is confirmed", async () => {
  const { sent } = await openDiff("unstaged");

  await press("Discard lines 1–5");
  expect(document.body.textContent).toContain(
    "The changes in lines 1–5 of a.txt go back to what is staged and are lost.",
  );
  expect(sent("git.discard")).toEqual([]);
  await press("Discard Hunk");
  expect(sent("git.discard").map((call) => call.params)).toEqual([
    { folder: "/repo", paths: ["a.txt"], hunk: { id: "p1", text: FIRST } },
  ]);
});

test("a file that changed since says so and is read again, and a refusal shows the server's words", async () => {
  let refusal = new ServerError("conflict", "a.txt changed since its patch was read");
  const { sent } = await openDiff("unstaged", {
    "git.stage": () => {
      throw refusal;
    },
  });

  await press("Stage lines 1–5");
  expect(document.querySelector('[role="status"]')?.textContent).toContain(
    "a.txt changed after its diff was shown, so nothing was staged.",
  );
  expect(sent("git.patches")).toHaveLength(2);

  refusal = new ServerError("bad_request", "take the change to the last line too");
  await press("Stage lines 1–5");
  expect(document.querySelector('[role="status"]')?.textContent).toContain(
    "take the change to the last line too",
  );
});

test("a server without hunk staging draws the diff without hunk controls", async () => {
  await openDiff("unstaged", {}, false);

  expect(document.querySelectorAll("diffs-container")).toHaveLength(1);
  expect(() => control("Stage lines 1–5")).toThrow();
});
