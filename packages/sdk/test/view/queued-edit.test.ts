import type { StoreItem } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import { EMPTY_DRAFT, nextDraft, shownView, textView } from "../../src/view/queued-edit.ts";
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
