import { expect, test } from "vitest";
import type { StoreItem } from "../../src/server/client.ts";
import {
  beginTextEdit,
  draftAfterEdit,
  draftWithReturned,
  earlierQueued,
  editedEntry,
  editEndedNotice,
  editSave,
  sendDelivery,
  textEditChanged,
  textEditLost,
} from "../../src/view/composer-edit.ts";
import type { EditedMessage } from "../../src/view/composer-edit.ts";
import { EDIT_ENDED_NOTICES } from "../../src/view/queued-edit.ts";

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

const queuedMessage: EditedMessage = { kind: "queued", item: queued };

const sentMessage: EditedMessage = {
  kind: "sent",
  entry: "entry_s1",
  text: "Fix the build.",
  files: [],
};

test("an edit opens with the message's text and files, unchanged", () => {
  const edit = beginTextEdit(queuedMessage);

  expect(edit).toEqual({ message: queuedMessage, text: queued.text, kept: [shot], saving: false });
  expect(textEditChanged(edit)).toBe(false);
  expect(editedEntry(queuedMessage)).toBe("entry_q1");
  expect(editedEntry(sentMessage)).toBe("entry_s1");
});

test("closing an edit keeps a change ahead of the draft, and drops an untouched one", () => {
  const edit = beginTextEdit(sentMessage);

  expect(draftAfterEdit("half a thought", edit)).toBe("half a thought");
  expect(draftAfterEdit("half a thought", { ...edit, text: "Fix the build first." })).toBe(
    "Fix the build first.\n\nhalf a thought",
  );
  expect(draftAfterEdit("", { ...edit, text: "Fix it." })).toBe("Fix it.");
  expect(draftAfterEdit("kept", { ...edit, text: "  " })).toBe("kept");
});

test("returned text goes ahead of what was typed since", () => {
  expect(draftWithReturned("", "refused")).toBe("refused");
  expect(draftWithReturned("new", "refused")).toBe("refused\n\nnew");
  expect(draftWithReturned("new", " ")).toBe("new");
});

test("a queued edit is lost once its item leaves the inbox, unless a save is in flight", () => {
  const edit = beginTextEdit(queuedMessage);

  expect(textEditLost(edit, [queued])).toBe(false);
  expect(textEditLost(edit, [])).toBe(true);
  expect(textEditLost({ ...edit, saving: true }, [])).toBe(false);
  expect(textEditLost(edit, undefined)).toBe(false);
  expect(textEditLost(beginTextEdit(sentMessage), [])).toBe(false);
});

test("saving a queued edit names its kept files; a sent one takes added files too", () => {
  const edit = beginTextEdit(queuedMessage);

  expect(editSave({ ...edit, text: " Run them twice. " }, 2)).toEqual({
    kind: "queued",
    item: "entry_q1",
    text: "Run them twice.",
    files: [{ path: shot.path }],
  });
  expect(editSave({ ...edit, text: "", kept: [] }, 2)).toEqual({ kind: "empty" });
  expect(editSave({ ...edit, saving: true }, 0)).toEqual({ kind: "busy" });

  const sent = beginTextEdit(sentMessage);
  expect(editSave({ ...sent, text: "" }, 1)).toEqual({
    kind: "sent",
    entry: "entry_s1",
    text: "",
    files: [],
  });
  expect(editSave({ ...sent, text: "" }, 0)).toEqual({ kind: "empty" });
});

test("a refused save says the message is gone only for conflict and not_found", () => {
  expect(editEndedNotice("conflict")).toBe(EDIT_ENDED_NOTICES.sent);
  expect(editEndedNotice("not_found")).toBe(EDIT_ENDED_NOTICES.missing);
  expect(editEndedNotice("internal")).toBeUndefined();
  expect(editEndedNotice(undefined)).toBeUndefined();
});

test("a message takes the chosen delivery only while a run goes", () => {
  expect(sendDelivery(true, "queue")).toBe("queue");
  expect(sendDelivery(true, "steer")).toBe("steer");
  expect(sendDelivery(false, "queue")).toBeUndefined();
});

test("a queued item moves ahead of the queued one before it, skipping steers", () => {
  const inbox: StoreItem[] = [
    { id: "entry_a", delivery: "queue", text: "a" },
    { id: "entry_b", delivery: "steer", text: "b" },
    { id: "entry_c", delivery: "queue", text: "c" },
  ];

  expect(earlierQueued(inbox, "entry_c")).toBe("entry_a");
  expect(earlierQueued(inbox, "entry_a")).toBeUndefined();
  expect(earlierQueued(inbox, "entry_b")).toBeUndefined();
});
