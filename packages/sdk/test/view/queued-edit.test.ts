import type { StoreItem } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import type { Connection } from "../../src/connect/index.ts";
import {
  EMPTY_DRAFT,
  nextDraft,
  shownView,
  textView,
  steerQueued,
} from "../../src/view/queued-edit.ts";
import type { ComposerDraft, ComposerDraftEvent } from "../../src/view/queued-edit.ts";
import type { ComposerAttachment } from "../../src/view/composer-attachment.ts";
import { wholeSent } from "../../src/view/whole-text.ts";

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

test("a send that didn't land joins what was typed since, ahead of it", () => {
  const sent = {
    document: { text: "Look", selectionStart: 4, selectionEnd: 4 },
    attachments: [image],
  };
  const draft = run([{ kind: "sent" }, typed("and this"), { kind: "unsent", view: sent }]);

  expect(draft.composer.document.text).toBe("Look\n\nand this");
  expect(draft.composer.attachments).toEqual([image]);
});

const whole = "Describe the token port. ".repeat(60);
const clipped: StoreItem = {
  id: "entry_q2",
  delivery: "queue",
  text: whole.slice(0, 1024),
  clipped: whole.length,
};

function answering(answer: unknown) {
  const calls: unknown[] = [];
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- only the calls these tests read are answered
  const connection = {
    call: (method: string, params: unknown) => {
      calls.push([method, params]);

      return Promise.resolve(answer);
    },
  } as unknown as Connection;

  return { calls, connection };
}

test("steering a queued message sends all of it with its files, and nothing once it has gone", async () => {
  const file = { path: "/srv/notes.pdf", name: "notes.pdf", mime: "application/pdf", size: 3 };
  const waiting = answering({ inbox: [{ ...clipped, text: whole, files: [file] }] });

  expect(await steerQueued(waiting.connection, "chat_1", clipped, false)).toBe(true);
  expect(waiting.calls.at(-1)).toEqual([
    "inbox.edit",
    {
      chat: "chat_1",
      item: "entry_q2",
      text: whole,
      files: [{ path: "/srv/notes.pdf" }],
      delivery: "steer",
    },
  ]);
  await steerQueued(waiting.connection, "chat_1", clipped, true);
  expect(waiting.calls.at(-1)).toEqual(["inbox.deliver", { chat: "chat_1" }]);
  const gone = answering({ inbox: [] });

  expect(await steerQueued(gone.connection, "chat_1", clipped, true)).toBe(false);
  expect(gone.calls).toHaveLength(1);
});

test("a clipped sent message is read whole from its entry; one sent whole needs no read", async () => {
  const parts = [{ type: "text", text: whole }];
  const { calls, connection } = answering({ entry: { message: { role: "user", parts } } });

  expect(await wholeSent(connection, "chat_1", { id: "entry_s", text: "Short" })).toBe("Short");
  expect(calls).toEqual([]);
  expect(
    await wholeSent(connection, "chat_1", { id: "entry_s", text: "Descr", clipped: whole.length }),
  ).toBe(whole);
  expect(calls).toEqual([["entries.read", { chat: "chat_1", entry: "entry_s" }]]);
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
