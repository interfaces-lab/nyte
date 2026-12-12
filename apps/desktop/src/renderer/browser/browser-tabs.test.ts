import { expect, test } from "vitest";
import { createWorkbenchStore } from "../workbench/store.ts";
import { reduceView } from "../workbench/view-reducer.ts";
import { DEFAULT_VIEW } from "../workbench/model.ts";
import type { WorkbenchViewState } from "../workbench/model.ts";
import { agentDriving, rememberAgentParent, setWorkingChats } from "./browser-agents.ts";
import { applyBrowserAgentOpened } from "./browser-surfaces.ts";

const FOLDER = "/repo";

const opened = (page: string, url: string) =>
  ({ kind: "browser_agent_opened", chat: "chat_a", surface: `agent:chat_a:${page}`, url }) as const;

test("an agent's page opens a Browser tab that the closed workbench shows, and the open one keeps behind", () => {
  const store = createWorkbenchStore();

  applyBrowserAgentOpened(store, FOLDER, opened("p1", "https://a.test/"));
  const first = store.getView(FOLDER);

  expect(first.expanded).toBe(true);
  expect(first.tabs).toMatchObject([
    { kind: "browser", url: "https://a.test/", surface: "agent:chat_a:p1" },
  ]);
  expect(first.active).toBe(first.tabs[0]?.id);

  applyBrowserAgentOpened(store, FOLDER, opened("p2", "https://b.test/"));
  const second = store.getView(FOLDER);

  expect(second.tabs).toHaveLength(2);
  expect(second.active).toBe(first.active);

  applyBrowserAgentOpened(store, FOLDER, opened("p1", "https://a.test/again"));
  expect(store.getView(FOLDER).tabs).toHaveLength(2);
});

test("a link opens in the Browser tab already on that address, else in a new one", () => {
  const open = (state: WorkbenchViewState, id: string, url: string): WorkbenchViewState =>
    reduceView(state, {
      kind: "open",
      tab: { id, kind: "browser", url, surface: null },
      activate: true,
    });

  const one = open(DEFAULT_VIEW, "t1", "https://a.test/");
  const again = open(one, "t2", "https://a.test/");
  const other = open(again, "t3", "https://b.test/");

  expect(again.tabs.map((tab) => tab.id)).toEqual(["t1"]);
  expect(other.tabs.map((tab) => tab.id)).toEqual(["t1", "t3"]);
  expect(other.active).toBe("t3");

  const moved = reduceView(other, {
    kind: "patch",
    id: "t1",
    change: { kind: "browser", patch: { url: "https://a.test/next" } },
  });

  expect(moved.tabs[0]).toMatchObject({ url: "https://a.test/next" });
});

test("a page shows its agent at work while the chat, or the parent its side chat serves, runs", () => {
  setWorkingChats(new Set());
  expect(agentDriving("agent:chat_a:p1")).toBe(false);

  setWorkingChats(new Set(["chat_a"]));
  expect(agentDriving("agent:chat_a:p1")).toBe(true);
  expect(agentDriving("tab-id")).toBe(false);

  rememberAgentParent("chat_side", "chat_a");
  expect(agentDriving("agent:chat_side:p2")).toBe(true);

  setWorkingChats(new Set());
  expect(agentDriving("agent:chat_side:p2")).toBe(false);
});
