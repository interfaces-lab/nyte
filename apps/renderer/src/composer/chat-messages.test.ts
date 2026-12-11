import type { Server, StoreItem } from "@nyte-ai/sdk/server";
import { afterEach, expect, test, vi } from "vitest";
import { editQueuedMessage, readQueuedMessage, sendMessage } from "./chat-messages.ts";
import { imageAttachment } from "./composer-files.ts";

afterEach(() => vi.unstubAllGlobals());

const image = imageAttachment("a & b.png", "image/png", new Uint8Array([255, 0, 1]));
const queued: StoreItem = {
  id: "entry_1",
  text: `${"a".repeat(1024)}keep this suffix`,
  delivery: "queue",
  files: [{ name: image.name, path: "/stored/a.png", mime: "image/png", size: 3 }],
};

test.each([undefined, "chat_current"])("a pasted image reaches chats.send for %s", async (chat) => {
  const call = vi.fn<Server["call"]>();
  const upload = vi.fn<typeof fetch>().mockResolvedValue(Response.json(queued.files?.[0]));
  vi.stubGlobal("fetch", upload);
  const id = await sendMessage({ call }, chat, {
    text: "caption",
    delivery: "queue",
    attachments: [image],
  });
  const query = new URLSearchParams({ chat: id, id: image.id, name: image.name });
  expect(upload).toHaveBeenCalledWith(`/api/attachments?${query}`, {
    method: "PUT",
    body: new Uint8Array([255, 0, 1]),
  });
  if (!chat) expect(call).toHaveBeenCalledWith("chats.create", { id });
  expect(call).toHaveBeenLastCalledWith("chats.send", {
    chat: id,
    id: expect.any(String),
    text: "caption",
    delivery: "queue",
    files: [{ path: "/stored/a.png" }],
  });
});

test("failed uploads reject without creating a chat or sending a caption alone", async () => {
  const call = vi.fn<Server["call"]>();
  vi.stubGlobal("fetch", async () => new Response(null, { status: 413 }));
  await expect(
    sendMessage({ call }, undefined, { text: "caption", delivery: "steer", attachments: [image] }),
  ).rejects.toThrow("413");
  expect(call).not.toHaveBeenCalled();
});

test("editing a queue preview keeps the full message and files and reports write errors", async () => {
  const call = vi.fn<Server["call"]>().mockResolvedValueOnce({ inbox: [queued] });
  const preview = { ...queued, text: queued.text.slice(0, 1024), clipped: queued.text.length };
  const item = await readQueuedMessage({ call }, "chat_1", preview);
  expect(call).toHaveBeenCalledWith("chats.read", { chat: "chat_1", full_inbox: true });
  call.mockRejectedValueOnce(new Error("landed"));
  await expect(editQueuedMessage({ call }, "chat_1", item, `!${item.text}`)).rejects.toThrow(
    "landed",
  );
  expect(call).toHaveBeenLastCalledWith("inbox.edit", {
    chat: "chat_1",
    item: queued.id,
    text: `!${queued.text}`,
    files: [{ path: "/stored/a.png" }],
  });
});

test("an older server rejecting full_inbox cannot silently save a preview", async () => {
  const call = vi.fn<Server["call"]>().mockRejectedValueOnce(new Error("unknown parameter"));
  await expect(readQueuedMessage({ call }, "chat_1", queued)).rejects.toThrow("unknown parameter");
  expect(call).toHaveBeenCalledTimes(1);
});
