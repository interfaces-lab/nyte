import { expect, test } from "vitest";
import { createWorkbenchStore } from "../workbench/store.ts";
import { agentDriving, rememberAgentParent, setWorkingChats } from "./browser-agents.ts";
import {
  applyBrowserAgentClosed,
  applyBrowserAgentOpened,
  closeBrowserTabs,
} from "./browser-surfaces.ts";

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

test("a page its agent closes takes its tab along, and closing all Browser tabs leaves the others", () => {
  const store = createWorkbenchStore();

  store.dispatch(FOLDER, {
    kind: "open",
    tab: { id: "mine", kind: "browser", url: "https://mine.test/", surface: null },
    activate: true,
  });
  applyBrowserAgentOpened(store, FOLDER, opened("p1", "https://a.test/"));
  applyBrowserAgentOpened(store, FOLDER, opened("p2", "https://b.test/"));

  applyBrowserAgentClosed(store, "agent:chat_a:p1");
  expect(store.getView(FOLDER).tabs).toMatchObject([
    { id: "mine" },
    { surface: "agent:chat_a:p2" },
  ]);

  applyBrowserAgentClosed(store, "agent:chat_a:p1");
  expect(store.getView(FOLDER).tabs).toHaveLength(2);

  store.dispatch(FOLDER, {
    kind: "open",
    tab: { id: "pinned", kind: "canvas", chat: "chat_a", canvas: "cv_1", version: 1 },
    activate: false,
  });
  closeBrowserTabs(store, FOLDER);
  expect(store.getView(FOLDER).tabs.map((tab) => tab.id)).toEqual(["pinned"]);
});

test("a link opens in the Browser tab already on that address, else in a new one", () => {
  const store = createWorkbenchStore();
  const open = (id: string, url: string) => {
    store.dispatch(FOLDER, {
      kind: "open",
      tab: { id, kind: "browser", url, surface: null },
      activate: true,
    });

    return store.getView(FOLDER);
  };

  open("t1", "https://a.test/");
  const again = open("t2", "https://a.test/");
  const other = open("t3", "https://b.test/");

  expect(again.tabs.map((tab) => tab.id)).toEqual(["t1"]);
  expect(other.tabs.map((tab) => tab.id)).toEqual(["t1", "t3"]);
  expect(other.active).toBe("t3");

  store.dispatch(FOLDER, {
    kind: "patch",
    id: "t1",
    change: (tab) => (tab.kind === "browser" ? { ...tab, url: "https://a.test/next" } : tab),
  });

  expect(store.getView(FOLDER).tabs[0]).toMatchObject({ url: "https://a.test/next" });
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

test("a shared tab shows the agent that used it at work until that chat's run ends", () => {
  setWorkingChats(new Set(["chat_b"]));
  expect(agentDriving("tab-id", "chat_b")).toBe(true);
  expect(agentDriving("tab-id", undefined)).toBe(false);

  setWorkingChats(new Set());
  expect(agentDriving("tab-id", "chat_b")).toBe(false);
});
