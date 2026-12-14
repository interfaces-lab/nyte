import type { StoreItem } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import type { Connection } from "../../src/connect/index.ts";
import {
  EMPTY_DRAFT,
  nextDraft,
  shownView,
  textView,
  wholeQueued,
} from "../../src/view/queued-edit.ts";
import type { ComposerDraft, ComposerDraftEvent } from "../../src/view/queued-edit.ts";
import type { ComposerAttachment } from "../../src/view/composer-attachment.ts";

const shot = {
  path: "/srv/attachments/chat_1/shot.png",
  name: "shot.png",
  mime: "image/png",
  size: 3,
};

const queued: StoreItem = {
  id: "entry_q1",
  delivery: "queue",
  text: "Then run the tests.",
  files: [shot],
};

const image: ComposerAttachment = {
  kind: "image",
  id: "i1",
  name: "diff.png",
  previewUrl: "blob:diff",
  upload: { ...shot, path: "/srv/attachments/chat_1/diff.png", name: "diff.png" },
};

const typed = (text: string): ComposerDraftEvent => ({
  kind: "typed",
  document: { text, selectionStart: text.length, selectionEnd: text.length },
});

const run = (events: readonly ComposerDraftEvent[], from: ComposerDraft = EMPTY_DRAFT) =>
  events.reduce(nextDraft, from);

test("editing a queued message shows its text and files in place of the draft, which waits", () => {
  const draft = run([typed("half a thought"), { kind: "edit", item: queued }]);

  expect(shownView(draft).document.text).toBe("Then run the tests.");
  expect(draft.edit?.kept).toEqual([shot]);
  expect(draft.composer.document.text).toBe("half a thought");
});

test("typing and attaching while editing change the edit, not the draft", () => {
  const draft = run([
    { kind: "edit", item: queued },
    typed("Then run all the tests."),
    { kind: "attached", attachments: [image] },
    { kind: "removed-kept", file: shot },
  ]);

  expect(draft.edit?.view.document.text).toBe("Then run all the tests.");
  expect(draft.edit?.view.attachments).toEqual([image]);
  expect(draft.edit?.kept).toEqual([]);
  expect(draft.composer).toEqual(textView(""));
});

test("a second edit waits until the first ends", () => {
  const other: StoreItem = { id: "entry_q2", delivery: "queue", text: "Other" };
  const draft = run([
    { kind: "edit", item: queued },
    { kind: "edit", item: other },
  ]);

  expect(draft.edit?.item.id).toBe("entry_q1");
});

test("a saved or cancelled edit gives the composer back its draft", () => {
  const before = run([typed("half a thought"), { kind: "edit", item: queued }, typed("x")]);

  expect(shownView(run([{ kind: "save" }, { kind: "saved" }], before)).document.text).toBe(
    "half a thought",
  );
  expect(shownView(run([{ kind: "edit-cancelled" }], before)).document.text).toBe("half a thought");
});

test("a refused save keeps the edit open to try again", () => {
  const draft = run([{ kind: "edit", item: queued }, { kind: "save" }, { kind: "refused" }]);

  expect(draft.edit?.saving).toBe(false);
});

test("an edit whose message landed keeps its changes in the draft; an untouched one leaves nothing", () => {
  const changed = run([
    typed("half a thought"),
    { kind: "edit", item: queued },
    typed("Then run all the tests."),
    { kind: "lost" },
  ]);
  const untouched = run([{ kind: "edit", item: queued }, { kind: "lost" }]);

  expect(changed.edit).toBeUndefined();
  expect(changed.composer.document.text).toBe("half a thought\n\nThen run all the tests.");
  expect(untouched.composer).toEqual(textView(""));
});

test("a send that didn't land comes back to an empty draft", () => {
  const sent = {
    document: { text: "Look", selectionStart: 4, selectionEnd: 4 },
    attachments: [image],
  };
  const draft = run([{ kind: "sent" }, { kind: "unsent", view: sent }]);

  expect(draft.composer).toEqual(sent);
});

test("a send that didn't land joins what was typed since, ahead of it", () => {
  const sent = {
    document: { text: "Look", selectionStart: 4, selectionEnd: 4 },
    attachments: [image],
  };
  const draft = run([{ kind: "sent" }, typed("and this"), { kind: "unsent", view: sent }]);

  expect(draft.composer.document.text).toBe("Look\n\nand this");
  expect(draft.composer.attachments).toEqual([image]);
});

test("a clipped waiting message is read whole from chats.read; one sent whole needs no read", async () => {
  const whole = "Describe the token port. ".repeat(60);
  const clipped: StoreItem = {
    id: "entry_q2",
    delivery: "queue",
    text: whole.slice(0, 1024),
    clipped: whole.length,
  };
  const reads: unknown[] = [];
  const reading = (inbox: readonly StoreItem[]) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- only chats.read is called
    ({
      call: (method: string, params: unknown) => {
        reads.push([method, params]);

        return Promise.resolve({ inbox });
      },
    }) as unknown as Connection;

  expect(await wholeQueued(reading([]), "chat_1", queued)).toBe(queued);
  expect(reads).toEqual([]);
  expect(
    (await wholeQueued(reading([queued, { ...clipped, text: whole }]), "chat_1", clipped))?.text,
  ).toBe(whole);
  expect(reads).toEqual([["chats.read", { chat: "chat_1", full_inbox: true }]]);
  expect(await wholeQueued(reading([queued]), "chat_1", clipped)).toBeUndefined();
});

test("leaving the chat folds a changed edit into the draft, as when it is lost", () => {
  const draft = run([
    typed("mine"),
    { kind: "edit", item: queued },
    typed("Edited."),
    { kind: "closed" },
  ]);

  expect(draft.edit).toBeUndefined();
  expect(draft.composer.document.text).toBe("mine\n\nEdited.");
});

test("leaving the chat drops an unchanged edit and keeps one being saved", () => {
  expect(run([typed("mine"), { kind: "edit", item: queued }, { kind: "closed" }])).toEqual(
    run([typed("mine")]),
  );

  const saving = run([{ kind: "edit", item: queued }, { kind: "save" }, { kind: "closed" }]);

  expect(saving.edit?.saving).toBe(true);
});
