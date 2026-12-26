import type { ChatsWithdrawn, StoreItem } from "@nyte-ai/sdk/server";
import { afterEach, expect, test, vi } from "vitest";
import type { ComposerAttachment } from "./composer.tsx";
import { ComposerDrafts } from "./drafts.ts";
import { keepSentText, sentView } from "./sent-views.ts";
import { nextDraft } from "@nyte-ai/sdk/view";
import type { ComposerDraftEvent } from "@nyte-ai/sdk/view";

function memoryArea() {
  const items = new Map<string, string>();

  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    key: (at: number) => [...items.keys()][at] ?? null,
    get length() {
      return items.size;
    },
    items,
  };
}

function openWindows(area: ReturnType<typeof memoryArea>) {
  const closed = new Set<string>();
  const waiting: { readonly id: string; readonly free: () => void }[] = [];
  const all: ComposerDrafts[] = [];
  let seen = new Map(area.items);

  return {
    open: (id: string): ComposerDrafts => {
      const drafts = new ComposerDrafts(area, {
        windows: {
          id,
          whenGone: (gone, then) => {
            if (closed.has(gone)) queueMicrotask(then);
            else waiting.push({ id: gone, free: then });
          },
        },
      });
      all.push(drafts);

      return drafts;
    },
    close: (id: string, drafts: ComposerDrafts): void => {
      drafts.persist();
      all.splice(all.indexOf(drafts), 1);
      closed.add(id);
      for (const each of waiting.splice(0)) {
        if (each.id === id) each.free();
        else waiting.push(each);
      }
    },
    pass: (): void => {
      vi.advanceTimersByTime(200);
      const before = seen;

      seen = new Map(area.items);
      for (const key of new Set([...before.keys(), ...seen.keys()])) {
        if (before.get(key) === seen.get(key)) continue;
        for (const drafts of all) drafts.adopt(key);
      }
    },
  };
}

const typed = (text: string): ComposerDraftEvent => ({
  kind: "typed",
  document: { text, selectionStart: 2, selectionEnd: 2 },
});

const file = (name: string, size: number) => ({
  path: `/srv/attachments/chat_a/u/${name}`,
  name,
  mime: name.endsWith(".png") ? "image/png" : "text/plain",
  size,
});

const queued: StoreItem = { id: "entry_q", delivery: "queue", text: "Queued." };

const small: ComposerAttachment = {
  kind: "image",
  id: "small",
  name: "small.png",
  previewUrl: "data:image/png;base64,AA==",
  upload: file("small.png", 3),
};

const large: ComposerAttachment = {
  kind: "image",
  id: "large",
  name: "large.png",
  previewUrl: "blob:large",
  upload: file("large.png", 4 * 1024 * 1024),
};

const notes: ComposerAttachment = {
  kind: "file",
  id: "notes",
  name: "notes.md",
  upload: file("notes.md", 10),
};

afterEach(() => {
  vi.useRealTimers();
});

test("a chat's draft comes back after a relaunch: text, caret, files and small image previews", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const drafts = new ComposerDrafts(area);

  drafts.update("chat:chat_a", (draft) =>
    [
      typed("Look at these"),
      { kind: "attached", attachments: [small, large, notes] } as const,
    ].reduce(nextDraft, draft),
  );
  vi.advanceTimersByTime(200);

  const restored = new ComposerDrafts(area).get("chat:chat_a").composer;

  expect(restored.document).toEqual({ text: "Look at these", selectionStart: 2, selectionEnd: 2 });
  expect(restored.attachments).toEqual([
    small,
    { kind: "file", id: "large", name: "large.png", upload: large.upload },
    notes,
  ]);
});

test("a New Chat's typed draft lists by its first line and stays once no pane shows it; an empty one goes", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const drafts = new ComposerDrafts(area);
  const chat = drafts.claimChat("tab:tab_1");

  drafts.update("tab:tab_1", (draft) =>
    nextDraft(draft, typed("\nRefactor the parser\nthen test")),
  );
  drafts.update("tab:tab_2", (draft) => nextDraft(draft, typed("Other")));
  drafts.claimChat("tab:tab_3");
  vi.advanceTimersByTime(200);

  expect(drafts.listedDrafts().get("tab_1")?.title).toBe("Refactor the parser");
  expect(new ComposerDrafts(area).read("tab:tab_1")?.chat).toBe(chat);

  drafts.keepDrafts(new Set(["tab_1"]));
  vi.advanceTimersByTime(200);

  expect([...drafts.listedDrafts().keys()]).toEqual(["tab_1", "tab_2"]);
  expect(drafts.read("tab:tab_3")).toBeUndefined();

  drafts.forget("tab:tab_2");
  vi.advanceTimersByTime(200);

  expect(new ComposerDrafts(area).read("tab:tab_2")).toBeUndefined();
});

test("a draft lists as the composer shows it: a skill, file or pasted chip by its label", () => {
  vi.useFakeTimers();
  const drafts = new ComposerDrafts(memoryArea());
  const pasted = `@clipboard/17:${JSON.stringify("one\ntwo\nthree")}`;

  drafts.update("tab:tab_1", (draft) =>
    nextDraft(
      draft,
      typed(`[$review](/home/me/.agents/skills/review/SKILL.md) the diff in @file:///work/a.ts`),
    ),
  );
  drafts.update("tab:tab_2", (draft) => nextDraft(draft, typed(`${pasted} explain`)));
  vi.advanceTimersByTime(200);

  expect(drafts.listedDrafts().get("tab_1")?.title).toBe("/review the diff in a.ts");
  expect(drafts.listedDrafts().get("tab_2")?.title).toBe("Clipboard (3 lines) explain");
});

test("a New Chat tab keeps the model and worktree picked for it, apart from every other tab, across a relaunch", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const drafts = new ComposerDrafts(area);
  const model = { provider: "anthropic", id: "opus" };

  drafts.update("tab:tab_a", (draft) => nextDraft(draft, typed("first")));
  drafts.update("tab:tab_b", (draft) => nextDraft(draft, typed("second")));
  drafts.choose("tab:tab_a", { model, thinking: "high" });
  drafts.choose("tab:tab_a", { answers: "chat", worktree: { from: "release" } });
  const chosen = { model, thinking: "high", answers: "chat", worktree: { from: "release" } };

  expect(drafts.start("tab:tab_a")).toEqual(chosen);
  expect(drafts.start("tab:tab_b")).toEqual({});

  drafts.persist();
  const relaunched = new ComposerDrafts(area);

  expect(relaunched.start("tab:tab_a")).toEqual(chosen);
  expect(relaunched.start("tab:tab_b")).toEqual({});

  relaunched.forget("tab:tab_a");
  expect(relaunched.start("tab:tab_a")).toEqual({});
});

test("an image taken out of the only draft that held it gives back its file and its stored preview", () => {
  vi.useFakeTimers();
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  const area = memoryArea();
  const drafts = new ComposerDrafts(area);

  drafts.update("chat:chat_a", (draft) =>
    [typed("Look"), { kind: "attached", attachments: [small, large] } as const].reduce(
      nextDraft,
      draft,
    ),
  );
  drafts.update("chat:chat_a", (draft) => nextDraft(draft, { kind: "detached", id: "large" }));
  expect(revoke.mock.calls).toEqual([["blob:large"]]);

  drafts.update("chat:chat_a", (draft) => nextDraft(draft, { kind: "detached", id: "small" }));
  vi.advanceTimersByTime(200);
  drafts.update("chat:chat_a", (draft) =>
    nextDraft(draft, { kind: "attached", attachments: [{ ...small, previewUrl: "blob:again" }] }),
  );
  vi.advanceTimersByTime(200);

  expect(JSON.stringify([...area.items.values()])).not.toContain("AA==");
  expect(revoke.mock.calls).toEqual([["blob:large"]]);
  revoke.mockRestore();
});

test("a forgotten draft gives back its images, but not one another draft still holds", () => {
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  const drafts = new ComposerDrafts();
  const attach = (owner: "chat:chat_a" | "chat:chat_b"): void => {
    drafts.update(owner, (draft) => nextDraft(draft, { kind: "attached", attachments: [large] }));
  };

  attach("chat:chat_a");
  attach("chat:chat_b");
  drafts.forget("chat:chat_a");
  expect(revoke).not.toHaveBeenCalled();

  drafts.forget("chat:chat_b");
  expect(revoke.mock.calls).toEqual([["blob:large"]]);
  revoke.mockRestore();
});

test("what another window types into the same draft shows here, and what is typed here since stays", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const here = new ComposerDrafts(area);
  const there = new ComposerDrafts(area);
  const adopt = (drafts: ComposerDrafts): void => {
    for (const key of ["nyte.desktop.drafts.v1:chat:chat_a", "nyte.desktop.drafts.v1"]) {
      drafts.adopt(key);
    }
  };
  const heard = vi.fn<() => void>();

  here.subscribeKey("chat:chat_a", heard);
  there.update("chat:chat_a", (draft) => nextDraft(draft, typed("From there")));
  vi.advanceTimersByTime(200);
  adopt(here);
  expect(here.get("chat:chat_a").composer.document.text).toBe("From there");
  expect(heard).toHaveBeenCalledOnce();

  here.update("chat:chat_b", (draft) => nextDraft(draft, typed("Another chat")));
  vi.advanceTimersByTime(200);
  expect(new ComposerDrafts(area).get("chat:chat_a").composer.document.text).toBe("From there");

  here.update("chat:chat_a", (draft) => nextDraft(draft, typed("From here")));
  adopt(here);
  expect(here.get("chat:chat_a").composer.document.text).toBe("From here");
  vi.advanceTimersByTime(200);
  adopt(there);
  expect(there.get("chat:chat_a").composer.document.text).toBe("From here");

  there.choose("chat:chat_a", { folder: "/work/beta" });
  vi.advanceTimersByTime(200);
  adopt(here);
  expect(here.start("chat:chat_a")).toEqual({ folder: "/work/beta" });

  there.update("chat:chat_a", (draft) => nextDraft(draft, { kind: "sent" }));
  vi.advanceTimersByTime(200);
  adopt(here);
  expect(here.read("chat:chat_a")).toBeUndefined();
});

test("a draft first written while storage was full is kept once there is room", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  let full = true;
  const drafts = new ComposerDrafts({
    ...area,
    setItem: (key, value) => {
      if (full) throw new Error("QuotaExceededError");
      area.setItem(key, value);
    },
  });

  drafts.update("tab:tab_1", (draft) => nextDraft(draft, typed("Refactor")));
  drafts.update("chat:chat_a", (draft) => nextDraft(draft, typed("Left as it is")));
  vi.advanceTimersByTime(200);
  full = false;
  drafts.update("tab:tab_1", (draft) => nextDraft(draft, typed("Refactor the parser")));
  vi.advanceTimersByTime(200);

  const restored = new ComposerDrafts(area);
  expect(restored.get("tab:tab_1").composer.document.text).toBe("Refactor the parser");
  expect(restored.get("chat:chat_a").composer.document.text).toBe("Left as it is");
});

test("a draft one window is sending waits in the others, and goes under the same ID when sent again", () => {
  vi.useFakeTimers();
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const there = windows.open("b");
  const tab = "tab:tab_1";
  const content = { text: "Fix the build", files: [] };

  here.update(tab, (draft) => nextDraft(draft, typed(content.text)));
  windows.pass();
  const id = here.beginSend(tab, content);

  expect(id).toMatch(/^entry_/u);
  expect(there.beginSend(tab, content)).toBeUndefined();
  expect(there.attempt(tab).starting).toBe(true);
  expect(there.claimChat(tab)).toBe(here.claimChat(tab));

  here.failSend(tab);
  windows.pass();
  expect(there.attempt(tab).starting).toBe(false);
  expect(there.beginSend(tab, content)).toBe(id);
  windows.pass();
  expect(here.beginSend(tab, content)).toBeUndefined();

  windows.close("b", there);
  expect(here.attempt(tab).starting).toBe(false);
  expect(here.beginSend(tab, { ...content, text: "Fix the build now" })).not.toBe(id);
  here.forget(tab);
  windows.pass();
  expect(here.read(tab)).toBeUndefined();
});

test("a draft put back after it was deleted returns in every window, but not over what was typed since", () => {
  vi.useFakeTimers({ now: 1000 });
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const there = windows.open("b");
  const tab = "tab:tab_1";
  const shown = (drafts: ComposerDrafts): string => drafts.get(tab).composer.document.text;

  here.update(tab, (draft) => nextDraft(draft, typed("Fix the build")));
  windows.pass();
  const deleted = here.read(tab);

  if (deleted === undefined) throw new Error("no draft to delete");
  here.forget(tab);
  windows.pass();
  expect(there.read(tab)).toBeUndefined();

  here.restoreDraft(tab, deleted);
  windows.pass();
  expect([here, there].map(shown)).toEqual(["Fix the build", "Fix the build"]);
  expect(there.read(tab)?.updatedAt).toBe(1000);

  here.forget(tab);
  windows.pass();
  there.update(tab, (draft) => nextDraft(draft, typed("Fix the build and its tests")));
  windows.pass();
  here.restoreDraft(tab, deleted);
  windows.pass();
  expect([here, there].map(shown)).toEqual(Array(2).fill("Fix the build and its tests"));
});

const DRAFT = "nyte.desktop.drafts.v1:";

const shownIn = (drafts: ComposerDrafts, owner: "chat:chat_a" | "tab:tab_1"): string =>
  drafts.get(owner).composer.document.text;

test("drafts two windows begin at the same moment are both there after a reload", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const here = new ComposerDrafts(area);
  const there = new ComposerDrafts(area);

  here.update("tab:tab_1", (draft) => nextDraft(draft, typed("Fix the build")));
  there.update("tab:tab_2", (draft) => nextDraft(draft, typed("Write the docs")));
  vi.advanceTimersByTime(200);

  expect([...new ComposerDrafts(area).listedDrafts().keys()].toSorted()).toEqual([
    "tab_1",
    "tab_2",
  ]);
});

test("a later text stays when another window writes an older one over it at the same moment", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const windows = openWindows(area);
  const here = windows.open("a");
  const there = windows.open("b");
  const chat = "chat:chat_a";

  here.update(chat, (draft) => nextDraft(draft, typed("Rewrite the")));
  windows.pass();
  const older = area.items.get(`${DRAFT}${chat}`) ?? "";
  there.update(chat, (draft) => nextDraft(draft, typed("Rewrite the whole parser")));
  windows.pass();
  area.setItem(`${DRAFT}${chat}`, older);
  windows.pass();
  windows.pass();

  expect([here, there, windows.open("c")].map((drafts) => shownIn(drafts, chat))).toEqual(
    Array(3).fill("Rewrite the whole parser"),
  );
});

test("a send that fails after another window changed the draft leaves it for either to send", () => {
  vi.useFakeTimers();
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const there = windows.open("b");
  const tab = "tab:tab_1";

  here.update(tab, (draft) => nextDraft(draft, typed("Fix")));
  windows.pass();
  here.beginSend(tab, { text: "Fix", files: [] });
  windows.pass();
  there.update(tab, (draft) => nextDraft(draft, typed("Fix the build")));
  vi.advanceTimersByTime(200);
  here.failSend(tab);
  windows.pass();
  windows.pass();

  expect([here, there].map((drafts) => shownIn(drafts, tab))).toEqual(
    Array(2).fill("Fix the build"),
  );
  expect([here, there].map((drafts) => drafts.attempt(tab).starting)).toEqual([false, false]);
  expect(windows.open("c").attempt(tab).starting).toBe(false);
  expect(there.beginSend(tab, { text: "Fix the build", files: [] })).toMatch(/^entry_/u);
});

test("a queued message open for editing is open again after a reload, and its text isn't in the draft", async () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const windows = openWindows(area);
  const drafts = windows.open("a");
  const item: StoreItem = { ...queued, files: [file("notes.md", 10), file("old.md", 10)] };

  drafts.update("chat:chat_a", (draft) =>
    [
      typed("mine"),
      { kind: "edit", item } as const,
      { kind: "removed-kept", file: item.files?.[1] ?? file("", 0) } as const,
      { kind: "attached", attachments: [notes] } as const,
      typed("Queued, edited."),
    ].reduce(nextDraft, draft),
  );
  drafts.update("chat:chat_b", (draft) => nextDraft(draft, typed("  ")));
  windows.close("a", drafts);
  const restored = windows.open("b");
  await Promise.resolve();
  const { composer, edit } = restored.get("chat:chat_a");

  expect(composer.document.text).toBe("mine");
  expect(edit).toMatchObject({ item, kept: [item.files?.[0]], saving: false });
  expect(edit?.view.document.text).toBe("Queued, edited.");
  expect(edit?.view.attachments).toEqual([notes]);
  expect(restored.read("chat:chat_b")).toBeUndefined();

  restored.update("chat:chat_a", (draft) => nextDraft(draft, { kind: "lost" }));
  expect(shownIn(restored, "chat:chat_a")).toBe("mine\n\nQueued, edited.");
});

test("a queued message edited in one window stays out of the others' drafts until its window is gone", () => {
  vi.useFakeTimers();
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const there = windows.open("b");
  const chat = "chat:chat_a";
  const shown = (drafts: ComposerDrafts): string => drafts.get(chat).composer.document.text;

  here.update(chat, (draft) =>
    [typed("my"), { kind: "edit", item: queued } as const, typed("Queued, edited.")].reduce(
      nextDraft,
      draft,
    ),
  );
  windows.pass();
  expect(shown(there)).toBe("my");

  there.update(chat, (draft) => nextDraft(draft, typed("mine")));
  windows.pass();
  here.update(chat, (draft) => nextDraft(draft, typed("Queued, edited twice.")));
  windows.pass();
  const later = windows.open("c");

  expect(here.get(chat).edit?.view.document.text).toBe("Queued, edited twice.");
  expect([here, there, later].map(shown)).toEqual(["mine", "mine", "mine"]);

  windows.close("a", here);
  windows.pass();
  const edits = [there, later].map((drafts) => drafts.get(chat).edit?.view.document.text);

  expect([there, later].map(shown)).toEqual(["mine", "mine"]);
  expect(edits).toEqual(["Queued, edited twice.", undefined]);
});

test("an edit that was left isn't opened again once it has ended", async () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const windows = openWindows(area);
  const here = windows.open("a");
  const chat = "chat:chat_a";
  const edits = "nyte.desktop.queued-edits.v1:a";

  here.update(chat, (draft) =>
    [typed("Inspect the network"), { kind: "edit", item: queued } as const, typed("work")].reduce(
      nextDraft,
      draft,
    ),
  );
  windows.pass();
  const left = area.items.get(edits) ?? "";
  const there = windows.open("b");
  windows.close("a", here);
  windows.pass();
  expect(there.get(chat).edit?.view.document.text).toBe("work");
  expect(area.items.has(edits)).toBe(false);

  there.update(chat, (draft) => nextDraft(draft, { kind: "saved" }));
  there.update(chat, (draft) => nextDraft(draft, typed("Inspect the network at work, then stop")));
  windows.pass();
  area.setItem(edits, left);
  const later = windows.open("c");
  await Promise.resolve();
  windows.pass();

  expect(later.get(chat).edit).toBeUndefined();
  expect(shownIn(later, chat)).toBe("Inspect the network at work, then stop");
  expect(area.items.has(edits)).toBe(false);
});

test("an edit that was left joins the draft where another message is being edited", () => {
  vi.useFakeTimers();
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const there = windows.open("b");
  const chat = "chat:chat_a";
  const other: StoreItem = { id: "entry_o", delivery: "queue", text: "Other." };

  here.update(chat, (draft) =>
    [{ kind: "edit", item: queued } as const, typed("Queued, edited.")].reduce(nextDraft, draft),
  );
  there.update(chat, (draft) =>
    [{ kind: "edit", item: other } as const, typed("Other, edited.")].reduce(nextDraft, draft),
  );
  windows.pass();
  windows.close("a", here);

  expect(there.get(chat).edit?.view.document.text).toBe("Other, edited.");
  expect(shownIn(there, chat)).toBe("Queued, edited.");
});

test("an edit that was left stays stored until the window that opened it has stored it", async () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const windows = openWindows(area);
  const here = windows.open("a");
  const chat = "chat:chat_a";

  here.update(chat, (draft) =>
    [{ kind: "edit", item: queued } as const, typed("Queued, edited.")].reduce(nextDraft, draft),
  );
  windows.close("a", here);
  const store = area.setItem;
  area.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  const there = windows.open("b");
  await Promise.resolve();
  vi.advanceTimersByTime(200);
  expect(there.get(chat).edit?.view.document.text).toBe("Queued, edited.");

  area.setItem = store;
  const later = windows.open("c");
  await Promise.resolve();
  expect(later.get(chat).edit?.view.document.text).toBe("Queued, edited.");
});

test("an edit the window put into the draft itself isn't added again after a crash", async () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const windows = openWindows(area);
  const here = windows.open("a");
  const chat = "chat:chat_a";
  const edits = "nyte.desktop.queued-edits.v1:a";

  here.update(chat, (draft) =>
    [typed("mine"), { kind: "edit", item: queued } as const, typed("Queued, edited.")].reduce(
      nextDraft,
      draft,
    ),
  );
  windows.pass();
  const left = area.items.get(edits) ?? "";
  here.update(chat, (draft) => nextDraft(draft, { kind: "lost" }));
  here.update(chat, (draft) => nextDraft(draft, typed("mine, Queued, edited. And more.")));
  windows.pass();
  windows.close("a", here);
  area.setItem(edits, left);
  const later = windows.open("b");
  await Promise.resolve();

  expect(shownIn(later, chat)).toBe("mine, Queued, edited. And more.");
});

test("a queued message's edit isn't lost while the draft it joins can't be stored", async () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const windows = openWindows(area);
  const here = windows.open("a");
  const chat = "chat:chat_a";

  here.update(chat, (draft) =>
    [typed("mine"), { kind: "edit", item: queued } as const, typed("Queued, edited.")].reduce(
      nextDraft,
      draft,
    ),
  );
  windows.pass();
  const store = area.setItem;
  area.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  here.update(chat, (draft) => nextDraft(draft, { kind: "lost" }));
  windows.pass();
  windows.close("a", here);
  area.setItem = store;
  const later = windows.open("b");
  await Promise.resolve();

  expect(shownIn(later, chat)).toBe("mine");
  expect(later.get(chat).edit?.view.document.text).toBe("Queued, edited.");
});

test("a message taken back goes into the draft once, however many windows see it", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const windows = openWindows(area);
  const here = windows.open("a");
  const there = windows.open("b");
  const chat = "chat:chat_a";
  const back: readonly ChatsWithdrawn[] = [
    { id: "entry_1", text: "Fix the build", files: [file("notes.md", 10)] },
  ];

  here.update(chat, (draft) => nextDraft(draft, typed("and the docs")));
  windows.pass();
  expect(here.takeBack(chat, back)).toBe(true);
  expect(there.takeBack(chat, back)).toBe(true);
  windows.pass();
  expect(here.takeBack(chat, back)).toBe(true);

  for (const drafts of [here, there, windows.open("c")]) {
    expect(shownIn(drafts, chat)).toBe("Fix the build\n\nand the docs");
    expect(drafts.get(chat).composer.attachments).toHaveLength(1);
  }
});

test("a message taken back isn't kept until the draft is stored", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const drafts = openWindows(area).open("a");
  const back = [{ id: "entry_1", text: "Fix the build" }] as const;
  const store = area.setItem;
  area.setItem = () => {
    throw new Error("QuotaExceededError");
  };

  expect(drafts.takeBack("chat:chat_a", back)).toBe(false);
  area.setItem = store;
  expect(drafts.takeBack("chat:chat_a", back)).toBe(true);
  expect(shownIn(new ComposerDrafts(area), "chat:chat_a")).toBe("Fix the build");
});

test("a window that sends or drops a draft leaves what another window typed since it last read it", () => {
  vi.useFakeTimers();
  const chat = "chat:chat_a";
  const ways: readonly ((drafts: ComposerDrafts) => void)[] = [
    (drafts) => drafts.forget(chat),
    (drafts) => void drafts.update(chat, (draft) => nextDraft(draft, { kind: "sent" })),
  ];

  for (const drop of ways) {
    const area = memoryArea();
    const windows = openWindows(area);
    const here = windows.open("a");
    const there = windows.open("b");

    here.update(chat, (draft) => nextDraft(draft, typed("old draft")));
    windows.pass();
    there.update(chat, (draft) => nextDraft(draft, typed("important, from the other window")));
    there.persist();
    vi.advanceTimersByTime(5);
    drop(here);
    here.persist();
    windows.pass();

    expect([here, there, windows.open("c")].map((drafts) => shownIn(drafts, chat))).toEqual(
      Array(3).fill("important, from the other window"),
    );

    drop(here);
    windows.pass();
    expect(there.read(chat)).toBeUndefined();
    expect(area.items.size).toBe(0);
  }
});

test("a draft that was dropped doesn't come back with a late word of the version it had", () => {
  vi.useFakeTimers();
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const there = windows.open("b");
  const chat = "chat:chat_a";

  here.update(chat, (draft) => nextDraft(draft, typed("old draft")));
  windows.pass();
  here.forget(chat);
  here.adopt(`${DRAFT}${chat}`);
  expect(here.read(chat)).toBeUndefined();
  windows.pass();
  expect(there.read(chat)).toBeUndefined();
});

test("writing the same text again, or moving the caret, isn't typing", () => {
  vi.useFakeTimers({ now: 1000 });
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const there = windows.open("b");
  const chat = "chat:chat_a";

  here.update(chat, (draft) => nextDraft(draft, typed("v1")));
  windows.pass();
  here.update(chat, (draft) => nextDraft(draft, typed("v1 and what is typed here")));
  vi.advanceTimersByTime(5);
  there.update(chat, ({ composer }) => ({
    composer: {
      document: { ...composer.document, selectionStart: 0, selectionEnd: 0 },
      attachments: [...composer.attachments],
    },
    edit: undefined,
  }));
  expect(there.read(chat)?.updatedAt).toBe(1000);
  there.persist();
  windows.pass();

  expect([here, there].map((drafts) => shownIn(drafts, chat))).toEqual(
    Array(2).fill("v1 and what is typed here"),
  );
});

test("a chat claimed or a model picked for a New Chat doesn't count as later than typed text", () => {
  vi.useFakeTimers();
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const there = windows.open("b");
  const tab = "tab:tab_1";

  there.update(tab, (draft) => nextDraft(draft, typed("Fix the build")));
  there.persist();
  vi.advanceTimersByTime(5);
  here.choose(tab, { thinking: "high" });
  here.persist();
  windows.pass();

  expect([here, there].map((drafts) => shownIn(drafts, tab))).toEqual(
    Array(2).fill("Fix the build"),
  );
});

test("two windows that send the same draft at the same moment send one message to one chat", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const windows = openWindows(area);
  const here = windows.open("a");
  const there = windows.open("b");
  const content = { text: "Fix the build", files: [] };
  const send = (drafts: ComposerDrafts, owner: "tab:tab_1" | "chat:chat_a:side") => [
    drafts.claimChat(owner),
    drafts.beginSend(owner, content),
  ];

  for (const owner of ["tab:tab_1", "chat:chat_a:side"] as const) {
    here.update(owner, (draft) => nextDraft(draft, typed(content.text)));
    windows.pass();
    const store = area.setItem;
    let others: readonly (string | undefined)[] = [];
    area.setItem = (key, value) => {
      area.setItem = store;
      others = send(there, owner);
      store(key, value);
    };
    const own = send(here, owner);

    expect(own[0]).toMatch(
      /^chat_[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u,
    );
    expect(own[1]).toMatch(/^entry_/u);
    expect(others[0]).toBe(own[0]);
    expect([own[1], undefined]).toContain(others[1]);
  }
});

test.each([
  ["reads what the other stored", () => undefined],
  ["stores its own over it", (here: ComposerDrafts) => here.persist()],
])("a window that typed since goes on with the other's chat and message when it %s", (_, first) => {
  vi.useFakeTimers();
  const windows = openWindows(memoryArea());
  const there = windows.open("a");
  const type = (drafts: ComposerDrafts, text: string) =>
    drafts.update("tab:tab_1", (draft) => nextDraft(draft, typed(text)));
  const send = (drafts: ComposerDrafts) => [
    drafts.claimChat("tab:tab_1"),
    drafts.beginSend("tab:tab_1", { text: "Fix", files: [] }),
  ];

  type(there, "Fix");
  windows.pass();
  const here = windows.open("b");
  type(here, "Fix it");
  type(here, "Fix");
  const sent = send(there);
  there.failSend("tab:tab_1");
  first(here);
  expect(send(here)).toEqual(sent);
});

test("a message that comes back unsent keeps its ID, and its chat's, until its text changes or it is sent", () => {
  vi.useFakeTimers();
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const there = windows.open("b");
  const content = { text: "continue", files: [] };

  for (const owner of ["chat:chat_a", "chat:chat_a:side"] as const) {
    const sends = (): readonly string[] => {
      const chat = here.claimChat(owner);
      const id = here.messageId(owner, content);
      const view = here.get(owner).composer;

      here.forget(owner);
      windows.pass();
      here.update(owner, (draft) => nextDraft(draft, { kind: "unsent", view }));
      windows.pass();

      return [chat, id];
    };

    here.update(owner, (draft) => nextDraft(draft, typed(content.text)));
    const first = sends();
    expect([there.claimChat(owner), there.messageId(owner, content)]).toEqual(first);
    expect(sends()).toEqual(first);
    expect(windows.open("c").messageId(owner, content)).toBe(first[1]);
    expect(here.messageId(owner, { ...content, text: "continue, please" })).not.toBe(first[1]);

    here.update(owner, (draft) => nextDraft(draft, { kind: "sent" }));
    here.update(owner, (draft) => nextDraft(draft, typed(content.text)));
    windows.pass();
    expect(here.messageId(owner, content)).not.toBe(first[1]);
    const next = here.messageId(owner, content);
    expect(there.messageId(owner, content)).toBe(next);
    expect(there.messageId(owner, { ...content, files: ["/a.png"] })).not.toBe(next);
    here.forget(owner);
  }
});

test("a message a stop took back after its send failed is in the draft once, as a new message", () => {
  vi.useFakeTimers();
  const here = openWindows(memoryArea()).open("a");
  const chat = "chat:chat_a";
  const content = { text: "Fix the build", files: [] };

  here.update(chat, (draft) => nextDraft(draft, typed(content.text)));
  const id = here.messageId(chat, content);
  const view = here.get(chat).composer;
  here.update(chat, (draft) => nextDraft(draft, { kind: "sent" }));
  here.update(chat, (draft) => nextDraft(draft, { kind: "unsent", view }));
  here.takeBack(chat, [{ id, text: content.text }]);

  expect(shownIn(here, chat)).toBe(content.text);
  expect(here.messageId(chat, content)).not.toBe(id);
});

test("a message that comes back unsent goes out as the text it had, unless the server took it out", () => {
  vi.useFakeTimers();
  const windows = openWindows(memoryArea());
  const here = windows.open("a");
  const chat = "chat:chat_a";
  const content = { text: "Compare with @chat", files: [] };

  here.update(chat, (draft) => nextDraft(draft, typed(content.text)));
  const id = here.messageId(chat, content);
  const view = here.get(chat).composer;
  keepSentText(view, "Compare with the whole conversation");
  here.update(chat, (draft) => nextDraft(draft, { kind: "sent" }));
  here.update(chat, (draft) => nextDraft(draft, { kind: "unsent", view }));
  windows.pass();

  const later = windows.open("b");
  expect(later.messageId(chat, content)).toBe(id);
  expect(sentView(later.get(chat).composer)?.sent.as).toBe("Compare with the whole conversation");

  here.dropId(chat, id);
  windows.pass();
  for (const drafts of [here, later, windows.open("c")]) {
    expect(drafts.messageId(chat, content)).not.toBe(id);
    expect(sentView(drafts.get(chat).composer)?.sent.as).toBeUndefined();
  }
});
