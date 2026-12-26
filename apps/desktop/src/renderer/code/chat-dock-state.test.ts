import type { ChatsRow } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import {
  chatMarks,
  clampDockWidth,
  DOCK_DEFAULT,
  DOCK_MIN,
  fileInFolder,
  folderChats,
  openingDock,
  rememberDock,
  showInDock,
  switcherChats,
  windowDock,
} from "./chat-dock-state.ts";
import type { DockMemory, KeptDocks } from "./chat-dock-state.ts";

const FOLDER = "/work/repo";

function row(id: string, change: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title: id,
    folder: FOLDER,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    sequence: "1",
    ...change,
  };
}

test("the dock's width stays between its minimum and what leaves the editor its own", () => {
  expect(clampDockWidth(100)).toBe(DOCK_MIN);
  expect(clampDockWidth(500.4)).toBe(500);
  expect(clampDockWidth(900, 1000)).toBe(640);
  expect(clampDockWidth(900, 500)).toBe(DOCK_MIN);
});

test("openingDock restores a folder's dock, closes new folders, and clamps narrow widths", () => {
  const empty = openingDock({}, FOLDER);

  expect(empty).toEqual({
    open: false,
    width: DOCK_DEFAULT,
    shows: { kind: "list" },
    recent: [],
    drafts: [],
  });

  const withChat = rememberDock(
    {},
    FOLDER,
    { open: true, width: 512, shows: { kind: "chat", chat: "chat_a" }, recent: [], drafts: [] },
    1,
  );

  expect(openingDock(withChat, FOLDER)).toEqual({
    open: true,
    width: 512,
    shows: { kind: "chat", chat: "chat_a" },
    recent: ["chat_a"],
    drafts: [],
  });

  const withDraft = rememberDock(
    withChat,
    FOLDER,
    {
      open: false,
      width: 400,
      shows: { kind: "draft", draft: "d1" },
      recent: ["chat_a"],
      drafts: ["d0"],
    },
    2,
  );

  expect(openingDock(withDraft, FOLDER)).toEqual({
    open: false,
    width: 400,
    shows: { kind: "draft", draft: "d1" },
    recent: ["chat_a"],
    drafts: ["d0"],
  });
  expect(withDraft[FOLDER]).not.toHaveProperty("docked");

  expect(openingDock({ [FOLDER]: { width: 12, at: 1 } }, FOLDER).width).toBe(DOCK_MIN);
});

test("a chat picked in the dock replaces the dock's chat, and the replaced one is next in its menu", () => {
  const dock: DockMemory = {
    open: true,
    width: 448,
    shows: { kind: "chat", chat: "chat_a" },
    recent: ["chat_a", "chat_c"],
    drafts: [],
  };
  const shown = showInDock(dock, { kind: "chat", chat: "chat_b" });
  const rows = [row("chat_d"), row("chat_c"), row("chat_b"), row("chat_a")];

  expect(shown.shows).toEqual({ kind: "chat", chat: "chat_b" });
  expect(switcherChats(rows, shown.recent).map((chat) => chat.id)).toEqual([
    "chat_b",
    "chat_a",
    "chat_c",
    "chat_d",
  ]);
});

test("a New Chat the dock leaves stays among its drafts until the dock shows it again", () => {
  const closed: DockMemory = {
    open: false,
    width: 448,
    shows: { kind: "draft", draft: "d1" },
    recent: [],
    drafts: ["d0"],
  };
  const left = showInDock(closed, { kind: "chat", chat: "chat_a" });

  expect(left).toMatchObject({ open: true, drafts: ["d1", "d0"] });
  expect(showInDock(left, { kind: "draft", draft: "d1" }).drafts).toEqual(["d0"]);
  expect(showInDock(left, { kind: "list" }).drafts).toEqual(["d1", "d0"]);
});

test("only the folders changed last are kept", () => {
  let docks: KeptDocks = {};
  const dock = openingDock({}, FOLDER);

  for (let index = 0; index < 45; index += 1) {
    docks = rememberDock(docks, `/f/${String(index)}`, dock, index);
  }

  expect(Object.keys(docks)).toHaveLength(40);
  expect(Object.hasOwn(docks, "/f/44")).toBe(true);
  expect(Object.hasOwn(docks, "/f/4")).toBe(false);
  expect(Object.hasOwn(docks, "/f/5")).toBe(true);
});

test("the dock offers the folder's top-level chats, in it or below it, latest first", () => {
  const rows = [
    row("chat_old", { updated_at: "2026-01-01T00:00:00Z" }),
    row("chat_new", { updated_at: "2026-02-01T00:00:00Z" }),
    row("chat_below", { folder: `${FOLDER}/apps`, updated_at: "2026-01-15T00:00:00Z" }),
    row("chat_beside", { folder: "/work/repo-2" }),
    row("chat_home", { folder: undefined }),
    row("chat_child", { parent: "chat_new" }),
    row("chat_side", { side: true }),
    row("chat_archived", { archived: true }),
  ];

  expect(folderChats(rows, FOLDER).map((chat) => chat.id)).toEqual([
    "chat_new",
    "chat_below",
    "chat_old",
  ]);
});

test("a file a chat names opens by its path in the editor's folder, and not from outside it", () => {
  expect(fileInFolder(`${FOLDER}/src/a.ts`, FOLDER, FOLDER)).toBe("src/a.ts");
  expect(fileInFolder("src/a.ts", FOLDER, FOLDER)).toBe("src/a.ts");
  expect(fileInFolder("./src/a.ts", `${FOLDER}/apps`, FOLDER)).toBe("apps/src/a.ts");
  expect(fileInFolder("apps/web/x.ts", "/work", FOLDER)).toBeUndefined();
  expect(fileInFolder("repo/apps/x.ts", "/work", FOLDER)).toBe("apps/x.ts");
  expect(fileInFolder("/elsewhere/a.ts", FOLDER, FOLDER)).toBeUndefined();
  expect(fileInFolder(FOLDER, FOLDER, FOLDER)).toBeUndefined();
  expect(fileInFolder("src/", FOLDER, FOLDER)).toBe("src");
});

test("a window's own dock comes back, whatever another window of the folder docked since", () => {
  const area = new Map<string, string>();
  const storage = {
    getItem: (key: string) => area.get(key) ?? null,
    setItem: (key: string, value: string) => void area.set(key, value),
  };
  const dock = showInDock(openingDock({}, FOLDER), { kind: "chat", chat: "chat_a" });
  const own = windowDock(storage, FOLDER);

  expect(own.read()).toBeUndefined();
  own.write(dock, 1);
  expect(openingDock(own.read() ?? {}, FOLDER).shows).toEqual({ kind: "chat", chat: "chat_a" });
  expect(windowDock(storage, "/work/other").read()).toBeUndefined();
});

test("a chat is marked while it runs, waits, or has something unread, and not when it is read", () => {
  const rows = [
    row("chat_running", { status: "running" }),
    row("chat_asking", { status: "running" }),
    row("chat_done", { status: "completed", unread: true }),
    row("chat_read", { status: "failed" }),
  ];
  const mark = chatMarks(rows, [
    { id: "chat_asking", app: "agent", state: "blocked", chat: "chat_asking" },
  ]);

  expect(rows.map(({ id }) => mark(id)?.state)).toEqual([
    "working",
    "waiting",
    "done",
    undefined,
  ]);
});
