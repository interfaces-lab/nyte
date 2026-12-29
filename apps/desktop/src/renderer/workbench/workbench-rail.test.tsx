// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsUsageList, IdChat, WorkspaceChange } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { usePublishedChatStage } from "../shared/published-stage.ts";
import type { ChatStage } from "../shared/published-stage.ts";
import { SideChatHostContext } from "../side-chat/side-chats.ts";
import type { SideChatHost } from "../side-chat/side-chats.ts";
import { toggleWorkbench } from "./commands.ts";
import { workbench } from "./store.ts";
import "../shell/workbench-tabs.ts";
import { WorkbenchRailSeat, WorkbenchStage } from "./workbench-stage.tsx";
import { settle } from "../../../test/settle.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const CHAT: IdChat = "chat_00000001-0000-4000-8000-000000000000";

const USAGE: ChatsUsageList = {
  chats: [],
  entries: [
    {
      day: "2026-01-01",
      chat: CHAT,
      model: { provider: "anthropic", id: "opus" },
      usage: { input: 1200, output: 300, cache_read: 40_000, cost: 0.4 },
    },
    {
      day: "2026-01-02",
      chat: CHAT,
      model: { provider: "anthropic", id: "haiku" },
      usage: { input: 800, output: 200, cost: 0.02 },
    },
    {
      day: "2026-01-02",
      chat: "chat_00000002-0000-4000-8000-000000000000",
      model: { provider: "anthropic", id: "opus" },
      usage: { input: 9000, output: 9000, cost: 9 },
    },
  ],
};

const REPOSITORY: WorkspaceChange = {
  cursor: "c1",
  repository: {
    root: "/work/repo",
    head: "0123456789abcdef",
    branch: "main",
    upstream: { name: "origin/main", ahead: 2, behind: 1 },
  },
  files: [{ id: "a", path: "src/a.ts", status: "modified" }],
};

const NO_REPOSITORY: WorkspaceChange = { cursor: "c1", files: [] };

function once<T>(value: T, signal: AbortSignal | undefined): AsyncIterable<T> {
  let sent = false;

  return {
    [Symbol.asyncIterator]: () => ({
      next: () => {
        if (!sent) {
          sent = true;

          return Promise.resolve({ value, done: false });
        }

        return new Promise<IteratorResult<T>>((resolve) =>
          signal?.addEventListener("abort", () => resolve({ value: undefined, done: true })),
        );
      },
    }),
  };
}

const STARTED: ChatStage = {
  folder: undefined,
  runs: [],
  parent: undefined,
  context: { tokens: 84_000, window: 200_000 },
};

let published: Root | undefined;

function Publisher({ stage }: { readonly stage: ChatStage }): null {
  usePublishedChatStage(CHAT, stage);

  return null;
}

function publish(stage: Partial<ChatStage>): void {
  published ??= createRoot(document.createElement("div"));
  act(() => published?.render(<Publisher stage={{ ...STARTED, ...stage }} />));
}

function fakeConnection(
  git: WorkspaceChange,
  usage: (params: unknown) => Promise<ChatsUsageList> = () => Promise.resolve(USAGE),
  supported = false,
): Connection {
  const stub = {
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    supports: () => supported,
    watch: (_method: string, _params: unknown, call?: { signal?: AbortSignal }) =>
      once(git, call?.signal),
    call: (method: string, params: unknown) =>
      method === "usage.list"
        ? usage(params)
        : Promise.resolve(
            method === "git.changes"
              ? {
                  files: [{ id: "a", path: "src/a.ts", status: "modified", added: 12, removed: 3 }],
                }
              : { patches: [], commits: [] },
          ),
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Stands in for the watches and reads the rail makes.
  return stub as unknown as Connection;
}

let root: ReturnType<typeof createRoot> | undefined;

let folders = 0;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
});

afterEach(() => {
  act(() => published?.unmount());
  published = undefined;
  vi.unstubAllGlobals();
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

async function renderStage(connection: Connection, chat: IdChat | undefined): Promise<string> {
  folders += 1;
  const folder = `/work/rail-${String(folders)}`;
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The rail reads only the chat on screen from the host.
  const host = (chat === undefined ? undefined : { parent: chat }) as SideChatHost | undefined;
  const container = document.createElement("div");

  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <SideChatHostContext value={host}>
        <WorkbenchStage
          connection={connection}
          folder={folder}
          chat={host?.parent}
          runs={undefined}
          mac
        >
          <p>chat</p>
        </WorkbenchStage>
      </SideChatHostContext>,
    ),
  );
  await settle();

  return folder;
}

function rows(): string[] {
  return [...document.querySelectorAll('nav [data-slot="row"]')].map((row) =>
    [
      ...row.querySelectorAll(
        '[data-slot="row-label"], [data-slot="row-label"] ~ span:not([data-slot="row-actions"])',
      ),
    ]
      .map((part) => part.getAttribute("aria-label") ?? part.textContent)
      .join(" | "),
  );
}

function press(label: string): void {
  const control =
    document.querySelector<HTMLElement>(`nav [aria-label="${label}"]`) ??
    [...document.querySelectorAll<HTMLElement>('nav [data-slot="row-primary"]')].find(
      (row) => row.querySelector('[data-slot="row-label"]')?.textContent === label,
    );

  if (control === undefined) throw new Error(`no ${label}`);
  act(() => control.click());
}

test("the rail stands in for the closed panel: what the chat cost, its context, the branch, the changes and what to open", async () => {
  publish({});
  const folder = await renderStage(fakeConnection(REPOSITORY), CHAT);

  expect(workbench.getView(folder)).toMatchObject({ expanded: false, tabs: [] });
  expect(rows()).toEqual([
    "$0.42",
    "42% used | 84K / 200K",
    "main | ↑2 ↓1",
    "Changes | 12 added, 3 removed",
    "Editor",
    "Terminal",
    "Side Chat",
  ]);
  expect(document.querySelector("nav")?.textContent).toContain("On rail-");
});

test("a folder that is no repository has no branch or changes rows, and offers Changes among what to open", async () => {
  publish({});
  await renderStage(fakeConnection(NO_REPOSITORY), CHAT);

  expect(rows()).toEqual([
    "$0.42",
    "42% used | 84K / 200K",
    "Editor",
    "Changes",
    "Terminal",
    "Side Chat",
  ]);
});

test("a subagent's rail adds up its own runs, and a chat that spent nothing says so", async () => {
  publish({
    parent: { chat: "chat_parent", run: "run_parent", call: "call" },
    runs: [
      { id: "run_1", created_at: "2026-01-01T00:00:00Z", usage: { input: 900, output: 600 } },
      { id: "run_2", created_at: "2026-01-01T00:01:00Z", usage: { input: 400, output: 100 } },
    ],
  });
  await renderStage(fakeConnection(NO_REPOSITORY), CHAT);
  expect(rows()[0]).toBe("2.0K tokens");

  act(() => root?.unmount());
  publish({ context: undefined, parent: { chat: "chat_parent", run: "run_parent", call: "c" } });
  await renderStage(fakeConnection(NO_REPOSITORY), CHAT);
  expect(rows()).toEqual(["No usage yet", "Editor", "Changes", "Terminal", "Side Chat"]);
});

test("a chat whose usage can't be read, or hasn't been yet, isn't said to have spent nothing", async () => {
  publish({ context: undefined });
  await renderStage(
    fakeConnection(NO_REPOSITORY, () => Promise.reject(new Error("no usage"))),
    CHAT,
  );
  expect(rows()[0]).toBe("Couldn't read usage");

  act(() => root?.unmount());
  await renderStage(
    fakeConnection(NO_REPOSITORY, () => new Promise(() => undefined)),
    CHAT,
  );
  expect(document.querySelector("nav")?.textContent).not.toContain("No usage yet");
});

test("the rail reads what its own chat spent, not every chat", async () => {
  publish({});
  const asked: unknown[] = [];

  await renderStage(
    fakeConnection(
      NO_REPOSITORY,
      (params) => {
        asked.push(params);

        return Promise.resolve(USAGE);
      },
      true,
    ),
    CHAT,
  );
  expect(asked).toEqual([{ chat: CHAT }]);
  expect(rows()[0]).toBe("$0.42");
});

test("the rail collapses to the icon rail and back, and the toggle opens the panel in its place", async () => {
  const folder = await renderStage(fakeConnection(REPOSITORY), undefined);

  expect(rows()).toEqual([
    "main | ↑2 ↓1",
    "Changes | 12 added, 3 removed",
    "Editor",
    "Terminal",
    "Side Chat",
  ]);

  press("Collapse workbench");
  expect(rows()).toEqual([]);
  expect(
    [...document.querySelectorAll("nav button")].map((button) => button.getAttribute("aria-label")),
  ).toEqual(["Expand workbench", "Open Editor", "Open Changes", "Open Terminal", "Open Side Chat"]);

  press("Expand workbench");
  await settle();
  expect(rows()).toHaveLength(5);

  act(() => toggleWorkbench(folder));
  expect(document.querySelector('nav[aria-label="Workbench navigation"]')).toBeNull();
  expect(document.querySelector("[data-nyte-workbench]")).not.toBeNull();
  expect(
    [...document.querySelectorAll('nav[aria-label="Open in workbench"] button')].map(
      (button) => button.textContent,
    ),
  ).toEqual(["Editor", "Changes", "Terminal", "Side Chat"]);

  act(() => document.querySelector<HTMLElement>('[aria-label="Close workbench"]')?.click());
  await settle();
  expect(document.querySelector("[data-nyte-workbench]")).toBeNull();
  expect(rows()).toHaveLength(5);
});

test("the changes row opens Changes on Uncommitted, and the panel takes the rail's place", async () => {
  const folder = await renderStage(fakeConnection(REPOSITORY), undefined);

  press("Changes");
  await settle();

  expect(workbench.getView(folder).tabs).toMatchObject([
    { kind: "changes", scope: { kind: "uncommitted" } },
  ]);
  expect(document.querySelector('nav[aria-label="Workbench navigation"]')).toBeNull();
  expect(document.querySelector("[data-nyte-workbench]")).not.toBeNull();
});

test("in a stage of cards the closed rail sits inside the pane that has the focus, moves with it, and leaves when the panel opens", async () => {
  folders += 1;
  const folder = `/work/rail-${String(folders)}`;
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The rail reads only the chat on screen from the host.
  const host = { parent: CHAT } as SideChatHost;
  const container = document.createElement("div");
  const connection = fakeConnection(REPOSITORY);
  publish({});
  let draws = 0;
  let watching = 0;
  const Observer = globalThis.ResizeObserver;

  class CountedObserver extends Observer {
    override observe(target: Element): void {
      if (target.parentElement?.matches("[data-pane]") === true) watching += 1;
      super.observe(target);
    }
  }

  vi.stubGlobal("ResizeObserver", CountedObserver);
  const draw = (focused: "left" | "right"): void =>
    act(() =>
      root?.render(
        <SideChatHostContext value={host}>
          <WorkbenchStage
            connection={connection}
            folder={folder}
            chat={host?.parent}
            runs={undefined}
            mac
            card
          >
            <SideChatHostContext value={undefined}>
              <span data-draw={draws} />
              <article data-pane="left">
                <WorkbenchRailSeat taken={focused === "left"}>left chat</WorkbenchRailSeat>
              </article>
              <article data-pane="right">
                <WorkbenchRailSeat taken={focused === "right"}>right chat</WorkbenchRailSeat>
              </article>
            </SideChatHostContext>
          </WorkbenchStage>
        </SideChatHostContext>,
      ),
    );
  const seated = (): (string | undefined)[] =>
    [...document.querySelectorAll('nav[aria-label="Workbench navigation"]')].map(
      (rail) => rail.closest<HTMLElement>("[data-pane]")?.dataset.pane,
    );

  document.body.append(container);
  root = createRoot(container);
  draw("left");
  await settle();

  expect(seated()).toEqual(["left"]);
  expect(rows().slice(0, 2)).toEqual(["$0.42", "42% used | 84K / 200K"]);
  expect(watching).toBe(1);

  for (draws = 1; draws < 4; draws += 1) draw("left");
  expect(watching).toBe(1);

  draw("right");
  await settle();
  expect(seated()).toEqual(["right"]);

  act(() => toggleWorkbench(folder));
  expect(seated()).toEqual([]);
  expect(document.querySelector("section[data-nyte-workbench]")?.closest("[data-pane]")).toBeNull();
  expect(document.querySelector("section[data-nyte-workbench]")).not.toBeNull();

  act(() => document.querySelector<HTMLElement>('[aria-label="Close workbench"]')?.click());
  await settle();
  expect(seated()).toEqual(["right"]);
});
