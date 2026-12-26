import type { WebContents } from "electron";
import { expect, test } from "vitest";
import type { BrowserEvent } from "../../shared/browser-contract.ts";
import { agentBrowserPages, NO_WINDOW } from "./agent-pages.ts";
import type { AgentSurfaces, BrowserPages } from "./agent-pages.ts";

type Act = BrowserPages["act"];

function fakePages(guest: () => Promise<WebContents | undefined>) {
  const open = new Map<string, { id: string; address?: string }>();
  const events: BrowserEvent[] = [];
  const loaded: string[] = [];
  const shared: {
    id: string;
    shared: string;
    address: string;
    operations: number;
    design?: { on: boolean };
    pressed?: unknown[];
  }[] = [];
  const owners: unknown[] = [];
  const driven: string[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a registry with only what opening and closing a page use, and no window
  const surfaces = {
    emit: (event: BrowserEvent) => events.push(event),
    retain: (id: string, _holder: unknown, owner: unknown) => {
      owners.push(owner);
      const page = open.get(id) ?? { id, operations: 0, holders: new Map(), dialogs: {} };

      open.set(id, page);

      return page;
    },
    load: (page: { id: string; address?: string }, url: string) => {
      page.address = url;
      loaded.push(`${page.id} ${url}`);
    },
    place: () => undefined,
    surface: (id: string) => open.get(id),
    release: (id: string) => open.delete(id),
    sharedWith: (folder: string) => (folder === "/repo" ? shared : []),
    guest,
    reclaimIdle: () => undefined,
    touch: () => undefined,
    driven: (page: { id: string }, chat: string) => driven.push(`${page.id} ${chat}`),
  } as unknown as AgentSurfaces;
  const pages = agentBrowserPages({
    nyteHome: "/tmp/nyte-test",
    surfaces,
    folder: () => Promise.resolve("/repo"),
  });
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a step reads only the signal
  const answering = { signal: new AbortController().signal } as unknown as Parameters<Act>[1];
  const act = (action: Parameters<Act>[0]["action"], args: Parameters<Act>[0]["args"]) =>
    pages.act({ chat: "chat_a", run: "run_a", action, args }, answering);

  return { pages, act, events, loaded, shared, owners, driven };
}

const noWindow = () => Promise.resolve(undefined);

test("with no window to host the page, a step fails and says to open one", async () => {
  const { pages, act } = fakePages(noWindow);

  await expect(act("open", { url: "https://example.com" })).rejects.toThrow(NO_WINDOW);
  expect(pages.chats()).toEqual([]);
});

test("open takes the page opened last, and only new or an open under way makes another", async () => {
  const { act, loaded } = fakePages(noWindow);
  const open = (url: string, another = false) =>
    act("open", { url, new: another }).catch(() => undefined);

  await open("https://a.test/");
  await open("https://b.test/");
  await open("https://c.test/", true);
  await Promise.all([open("https://d.test/"), open("https://e.test/")]);

  expect(loaded).toEqual([
    "agent:chat_a:p1 https://a.test/",
    "agent:chat_a:p1 https://b.test/",
    "agent:chat_a:p2 https://c.test/",
    "agent:chat_a:p2 https://d.test/",
    "agent:chat_a:p3 https://e.test/",
  ]);
});

test("close lets a page go and tells the windows, says what is left, and all closes the rest", async () => {
  const { act, events } = fakePages(noWindow);
  const open = (url: string) => act("open", { url, new: true }).catch(() => undefined);

  await open("https://a.test/");
  await open("https://b.test/");
  await open("https://c.test/");
  events.length = 0;

  expect(await act("close", { page: "p3" })).toEqual({
    text: "Closed p3. Open pages: p1 https://a.test/, p2 https://b.test/.",
  });
  await expect(act("close", { page: "p3" })).rejects.toThrow("Open pages: p1");
  expect(await act("close", { all: true })).toEqual({
    text: "Closed p1, p2. No pages are open.",
  });
  expect(events).toEqual(
    ["p3", "p1", "p2"].map((page) => ({
      kind: "browser_agent_closed",
      surface: `agent:chat_a:${page}`,
    })),
  );
});

test("an agent finds the tabs its folder shares, can't close them, and loses them once unshared", async () => {
  const { act, events, shared } = fakePages(noWindow);
  const tab = { id: "tab", shared: "t1", address: "https://mine.test/", operations: 0 };

  expect(await act("pages", {})).toEqual({ text: "No pages are open." });
  shared.push(tab);
  expect(await act("pages", {})).toEqual({
    text: "No pages are open. Tabs the owner shares: t1 https://mine.test/.",
  });
  await expect(act("snapshot", {})).rejects.toThrow("Tabs the owner shares: t1");
  await expect(act("close", { page: "t1" })).rejects.toThrow("Only they can close it");
  expect(await act("close", { all: true })).toEqual({
    text: "Closed nothing. No pages are open. Tabs the owner shares: t1 https://mine.test/.",
  });
  expect(events).toEqual([]);

  shared.length = 0;
  await expect(act("snapshot", { page: "t1" })).rejects.toThrow('"t1" was not found');
});

test("a page an agent opens belongs to its chat's folder", async () => {
  const { act, owners } = fakePages(noWindow);

  await act("open", { url: "https://a.test/" }).catch(() => undefined);
  expect(owners).toEqual([{ kind: "project", path: "/repo" }]);
});

test("a shared tab names the chat that uses it, and Design Mode turns the agent's clicks away", async () => {
  const { act, shared, driven } = fakePages(noWindow);
  const design = { on: true };

  shared.push({
    id: "tab",
    shared: "t1",
    address: "https://mine.test/",
    operations: 0,
    design,
    pressed: [],
  });
  await expect(act("click", { page: "t1", ref: "r1" })).rejects.toThrow("Design Mode");
  expect(driven).toEqual(["tab chat_a"]);

  design.on = false;
  await expect(act("click", { page: "t1", ref: "r1" })).rejects.toThrow(NO_WINDOW);
});
