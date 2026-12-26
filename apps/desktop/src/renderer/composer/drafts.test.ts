import type { StoreItem } from "@nyte-ai/sdk/server";
import { afterEach, expect, test, vi } from "vitest";
import type { ComposerAttachment } from "./composer.tsx";
import { ComposerDrafts } from "./drafts.ts";
import { nextDraft } from "@nyte-ai/sdk/view";
import type { ComposerDraftEvent } from "@nyte-ai/sdk/view";

function memoryArea() {
  const items = new Map<string, string>();

  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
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

test("a queued message open for editing is kept folded into the draft, and an empty draft isn't kept", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const drafts = new ComposerDrafts(area);
  const queued: StoreItem = { id: "entry_q", delivery: "queue", text: "Queued." };

  drafts.update("chat:chat_a", (draft) =>
    [typed("mine"), { kind: "edit", item: queued } as const, typed("Queued, edited.")].reduce(
      nextDraft,
      draft,
    ),
  );
  drafts.update("chat:chat_b", (draft) => nextDraft(draft, typed("  ")));
  vi.advanceTimersByTime(200);

  const restored = new ComposerDrafts(area);

  expect(restored.get("chat:chat_a").composer.document.text).toBe("mine\n\nQueued, edited.");
  expect(restored.get("chat:chat_a").edit).toBeUndefined();
  expect(restored.read("chat:chat_b")).toBeUndefined();
  expect(JSON.parse(area.items.get("nyte.desktop.drafts.v1") ?? "[]")).toEqual(["chat:chat_a"]);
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
