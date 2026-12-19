import type { StoreFile, StoreItem } from "@nyte-ai/sdk/server";
import { EMPTY_DRAFT, nextDraft, textView } from "@nyte-ai/sdk/view";
import type { ComposerDraft, ComposerDraftEvent } from "@nyte-ai/sdk/view";
import { expect, test } from "vitest";
import type { ComposerAttachment } from "./composer.tsx";
import { savedEdit, typedSince } from "./typed-while-sending.ts";

const file = (name: string): StoreFile => ({
  path: `/srv/attachments/chat_a/u/${name}`,
  name,
  mime: "text/plain",
  size: 1,
});

const attached = (name: string): ComposerAttachment => ({
  kind: "file",
  id: `attachment_${name}`,
  name,
  upload: file(name),
});

const typed = (text: string): ComposerDraftEvent => ({
  kind: "typed",
  document: { text, selectionStart: text.length, selectionEnd: text.length },
});

const run = (draft: ComposerDraft, ...events: readonly ComposerDraftEvent[]): ComposerDraft =>
  events.reduce(nextDraft, draft);

test("text changed before its end is kept whole, and only the files attached since come along", () => {
  const sent = { ...textView("Make the build faster."), attachments: [attached("a.txt")] };
  const now = {
    ...textView("Make the tests faster."),
    attachments: [attached("a.txt"), attached("b.txt")],
  };

  expect(typedSince(sent, now)).toEqual({
    ...textView("Make the tests faster."),
    attachments: [attached("b.txt")],
  });
});

const item: StoreItem = {
  id: "entry_q",
  delivery: "queue",
  text: "Then add a test.",
  files: [file("kept.txt")],
};

test("a queued edit changed while it saved stays open on the saved message, its saved files kept", () => {
  const open = run(EMPTY_DRAFT, { kind: "edit", item }, typed("Then add two tests."), {
    kind: "attached",
    attachments: [attached("sent.txt")],
  });
  const sent = open.edit;
  const changed = run(
    open,
    { kind: "save" },
    typed("Then add two tests, one for Linux."),
    { kind: "attached", attachments: [attached("later.txt")] },
    { kind: "removed-kept", file: item.files?.[0] ?? file("missing") },
  );
  const after = savedEdit(changed, sent, {
    text: "Then add two tests.",
    files: [file("kept.txt"), file("sent.txt")],
  });

  expect(after.edit).toEqual({
    item: { ...item, text: "Then add two tests.", files: [file("kept.txt"), file("sent.txt")] },
    view: {
      ...textView("Then add two tests, one for Linux."),
      attachments: [attached("later.txt")],
    },
    kept: [file("sent.txt")],
    saving: false,
  });
});
