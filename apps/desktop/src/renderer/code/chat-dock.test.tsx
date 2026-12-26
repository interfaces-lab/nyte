// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsChange, ChatsRow } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import { nextDraft } from "@nyte-ai/sdk/view";
import { MotionGlobalConfig } from "motion/react";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { addToChat } from "../shared/add-to-chat.ts";
import type { ComposerFocus } from "../composer/composer.tsx";
import { composerDrafts } from "../composer/drafts.ts";
import type { MessageReference } from "../shared/message-references.ts";
import { CHAT, FOLDER, fakeConnection, settle, snapshot } from "../screens/chat-screen-kit.tsx";
import type { Fake } from "../screens/chat-screen-kit.tsx";
import { workbench } from "../workbench/store.ts";
import type { DockShows } from "./chat-dock-state.ts";
import { ChatDock } from "./chat-dock.tsx";
import type { ChatDockProps } from "./chat-dock.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const unmounts: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  composerDrafts.forget(`chat:${CHAT}`);
  document.body.innerHTML = "";
});

function row(id: string, title: string, change: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title,
    folder: FOLDER,
    created_at: "2026-12-12T00:00:00Z",
    updated_at: "2026-12-12T00:00:00Z",
    sequence: "1",
    ...change,
  };
}

const ROWS = [
  row(CHAT, "Clear viewed marks on rename", { updated_at: "2026-12-13T00:00:00Z" }),
  row("chat_other", "Older chat"),
  row("chat_elsewhere", "Another folder", { folder: "/work/other" }),
];

function changed(): ChatsChange {
  const base = snapshot(
    [],
    [
      {
        id: "entry_q",
        run: "run_q",
        created_at: "2026-12-12T00:00:00Z",
        sequence: "1",
        text: "Fix the rename.",
        work: {},
        steps: [],
        answer: { id: "entry_a", created_at: "2026-12-12T00:00:01Z", text: "Done." },
      },
    ],
  );

  return {
    ...base,
    runs: [
      {
        id: "run_q",
        status: "completed",
        created_at: "2026-12-12T00:00:00Z",
        ended_at: "2026-12-12T00:00:01Z",
        changes: {
          added: 2,
          removed: 1,
          files: [{ path: "src/changes-panel.tsx", added: 2, removed: 1 }],
        },
      },
    ],
  };
}

async function mount(
  fake: Fake,
  props: Partial<ChatDockProps> = {},
): Promise<{
  readonly host: HTMLElement;
  readonly render: (next: Partial<ChatDockProps>) => Promise<void>;
}> {
  const host = document.createElement("div");

  document.body.append(host);
  const root = createRoot(host);
  const base: ChatDockProps = {
    connection: fake.connection,
    folder: FOLDER,
    open: true,
    shows: { kind: "chat", chat: CHAT },
    recent: [],
    drafts: [],
    width: 448,
    onOpenFile: () => undefined,
    onShowSection: () => undefined,
    inputRef: createRef<ComposerFocus>(),
    onShow: () => undefined,
    onWidthChange: () => undefined,
    onClose: () => undefined,
  };
  const render = async (next: Partial<ChatDockProps>): Promise<void> => {
    act(() => root.render(<ChatDock {...base} {...props} {...next} />));
    await settle();
  };

  await render({});
  unmounts.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  return { host, render };
}

function button(host: ParentNode, name: string): HTMLButtonElement {
  const found = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.getAttribute("aria-label") === name || candidate.textContent === name,
  );

  if (found === undefined) throw new Error(`no button ${name}`);

  return found;
}

async function press(target: HTMLElement): Promise<void> {
  await act(async () => {
    target.click();
  });
  await settle();
}

const REFERENCE: MessageReference = {
  kind: "file",
  file: {
    kind: "file",
    path: `${FOLDER}/src/changes-panel.tsx`,
    url: `file://${FOLDER}/src/changes-panel.tsx`,
    displayPath: "src/changes-panel.tsx",
    label: "changes-panel.tsx",
  },
  lines: { start: 411, end: 411 },
};

test("the docked chat shows its title, folder, screen and window actions", async () => {
  const fake = fakeConnection({ snapshot: changed(), streams: { "chats.watch": { chats: ROWS } } });
  const onClose = vi.fn();
  const openNyte = vi.fn();
  const { host } = await mount(fake, { onClose, openNyte });
  const header = host.querySelector("[data-pane-header]");

  expect(header?.textContent).toContain("Clear viewed marks on rename");
  expect(header?.textContent).toContain("repo");
  expect(button(host, "Switch Chat")).toBeDefined();
  expect(host.querySelector('form[data-composer-frame="follow-up"]')).not.toBeNull();
  expect(host.textContent).toContain("1 File Changed");
  expect(
    fake.calls.some((call) => call.method === "chats.list" && call.params["side"] === true),
  ).toBe(false);

  await press(button(host, "Open in Nyte"));
  expect(openNyte).toHaveBeenCalledWith(CHAT);
  await press(button(host, "Close Chat"));
  expect(onClose).toHaveBeenCalledOnce();
});

test("Review and a changed file open in this window's editor, not the workbench", async () => {
  const fake = fakeConnection({ snapshot: changed(), streams: { "chats.watch": { chats: ROWS } } });
  const onOpenFile = vi.fn();
  const onShowSection = vi.fn();
  const before = workbench.getView(FOLDER);
  const { host } = await mount(fake, { onOpenFile, onShowSection });

  await press(button(host, "Review"));
  expect(onShowSection).toHaveBeenCalledWith("changes");

  const file = [...host.querySelectorAll<HTMLButtonElement>("section button")].find((candidate) =>
    candidate.textContent.includes("changes-panel.tsx"),
  );

  if (file === undefined) throw new Error("no changed file row");
  await press(file);
  expect(onOpenFile).toHaveBeenCalledWith("src/changes-panel.tsx", {});
  expect(workbench.getView(FOLDER)).toBe(before);
});

test("closed on a chat, what is added to the chat opens the dock and lands in its composer", async () => {
  const fake = fakeConnection({ snapshot: changed() });
  const onShow = vi.fn();
  const { host, render } = await mount(fake, { open: false, onShow });

  let added = false;

  await act(async () => {
    added = addToChat({ reference: REFERENCE });
  });

  expect(added).toBe(true);
  expect(onShow).toHaveBeenCalledWith();
  await render({ open: true, onShow });
  await vi.waitFor(() => {
    expect(host.querySelector('form[data-composer-frame="follow-up"]')?.textContent).toContain(
      "changes-panel.tsx",
    );
  });
});

test("with no chat docked, it offers the folder's chats and New Chat", async () => {
  const fake = fakeConnection({ snapshot: changed(), streams: { "chats.watch": { chats: ROWS } } });
  const onShow = vi.fn();
  const { host } = await mount(fake, { shows: { kind: "list" }, onShow });
  const list = host.querySelector('ul[aria-label="Chats in repo"]');

  expect(list?.textContent).toContain("Clear viewed marks on rename");
  expect(list?.textContent).toContain("Older chat");
  expect(list?.textContent).not.toContain("Another folder");

  const older = [...(list?.querySelectorAll("button") ?? [])].find((each) =>
    each.textContent.startsWith("Older chat"),
  );

  if (older === undefined) throw new Error("no row for the older chat");
  await press(older);
  expect(onShow).toHaveBeenLastCalledWith({ kind: "chat", chat: "chat_other" });

  await press(button(host, "New Chat"));
  expect(onShow).toHaveBeenLastCalledWith({ kind: "draft", draft: expect.any(String) });
});

test("the dock's menu lists the New Chats it left that have text, then its chats, latest shown first", async () => {
  const fake = fakeConnection({ snapshot: changed(), streams: { "chats.watch": { chats: ROWS } } });
  const onShow = vi.fn();

  composerDrafts.update("tab:draft_kept", (draft) =>
    nextDraft(draft, {
      kind: "typed",
      document: { text: "Add a test for the draft row", selectionStart: 0, selectionEnd: 0 },
    }),
  );
  unmounts.push(() => composerDrafts.forget("tab:draft_kept"));
  await vi.waitFor(() => expect(composerDrafts.listedDrafts().has("draft_kept")).toBe(true));
  const { host } = await mount(fake, {
    recent: ["chat_other", CHAT],
    drafts: ["draft_kept", "draft_empty"],
    onShow,
  });

  await press(button(host, "Switch Chat"));
  const items = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]'),
  ];

  expect(items.map((item) => item.textContent)).toEqual([
    "New Chat",
    "Add a test for the draft row",
    expect.stringMatching(/^Older chat/u),
    expect.stringMatching(/^Clear viewed marks on rename/u),
  ]);

  const draft = items.find((item) => item.textContent === "Add a test for the draft row");

  if (draft === undefined) throw new Error("no draft item");
  await press(draft);
  expect(onShow).toHaveBeenLastCalledWith({ kind: "draft", draft: "draft_kept" });
});

test("a docked chat that was deleted gives way to the folder's chats, and an archived one says so", async () => {
  const left = Promise.withResolvers<DockShows | undefined>();
  const gone = fakeConnection({
    snapshot: changed(),
    streams: { "chats.watch": { chats: ROWS.slice(1) } },
    answer: (method) =>
      method === "chats.read"
        ? Promise.reject(new ServerError("not_found", "There is no such chat."))
        : undefined,
  });

  await mount(gone, { onShow: left.resolve });
  await expect(left.promise).resolves.toEqual({ kind: "list" });

  const { chat, ...rest } = changed();
  const archived = fakeConnection({
    snapshot: changed(),
    streams: { "chats.watch": { chats: ROWS.slice(1) } },
    answer: (method) =>
      method === "chats.read"
        ? { ...rest, chat: { ...chat, title: "Clear viewed marks", archived: true } }
        : undefined,
  });
  const { host } = await mount(archived);
  const header = host.querySelector("[data-pane-header]");

  expect(header?.textContent).toContain("Clear viewed marks");
  expect(header?.textContent).toContain("Archived");
});

test("words for the chat land in the composer of a new chat that has no message yet", async () => {
  const fake = fakeConnection({ snapshot: changed() });
  const { host } = await mount(fake, { shows: { kind: "draft", draft: "draft_new" } });

  unmounts.push(() => composerDrafts.forget("tab:draft_new"));
  let added = false;

  await act(async () => {
    added = addToChat({ reference: REFERENCE });
  });
  expect(added).toBe(true);
  await vi.waitFor(() => expect(host.textContent).toContain("changes-panel.tsx"));
});

test("a new chat in a folder that isn't trusted asks once", async () => {
  const fake = fakeConnection({
    snapshot: changed(),
    catalog: { context_files: [], skills: [], trusted: false },
    answer: (method) => (method === "files.stat" ? { exists: true } : undefined),
  });

  await mount(fake, { shows: { kind: "draft", draft: "draft_trust" } });
  await vi.waitFor(() =>
    expect(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).toHaveLength(1),
  );
  await press(button(document, "Not Now"));
});

test("a docked chat its lists don't have names no folder and asks for no trust until it is read", async () => {
  const read = Promise.withResolvers<undefined>();
  const skill = { name: "lint", description: "", scope: "project", path: "/lint" } as const;
  const base = snapshot();
  const moved = { ...base, chat: { ...base.chat, folder: "/work/moved" } };
  const { host } = await mount(
    fakeConnection({
      snapshot: moved,
      read: read.promise,
      answer: (method) => (method === "chats.read" ? read.promise.then(() => moved) : undefined),
      catalog: { trusted: false, context_files: [], skills: [skill] },
      streams: { "chats.watch": { chats: [] } },
    }),
  );

  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.querySelector("[data-pane-header]")?.textContent).not.toContain("repo");

  read.resolve(undefined);
  await settle();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("/work/moved");
  expect(host.querySelector("[data-pane-header]")?.textContent).toContain("moved");
  await press(button(document, "Not Now"));
});
