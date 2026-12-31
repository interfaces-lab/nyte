import { describe, expect, it } from "vitest";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Unsent } from "@nyte-ai/sdk/connect";
import {
  draftKey,
  moveRefusedToDraft,
  returnToDraft,
  stagedKey,
  takeBack,
} from "../src/composer/draft-records.ts";
import { parseStagedFiles } from "../src/media/staged-files.ts";
import { stagedMessage } from "../src/media/staged-message.ts";
import type { KeyValue } from "../src/store/saved.ts";

const photo = {
  path: "/srv/attachments/chat_1/0b7e/photo-1.jpg",
  name: "photo-1.jpg",
  mime: "image/jpeg",
  size: 9,
};

function memory(): KeyValue {
  const values = new Map<string, string>();

  return {
    getString: (key) => values.get(key),
    set: (key, value) => void values.set(key, value),
    remove: (key) => values.delete(key),
  };
}

describe("moveRefusedToDraft", () => {
  const message: Unsent = {
    id: "entry_1",
    chat: "chat_1",
    text: "Compare",
    files: [
      { kind: "uploaded", file: photo },
      { kind: "local", id: "photo2", name: "photo-2.png", uri: "file:///b.png" },
      { kind: "local", id: "photo3", name: "photo-3.jpg", uri: "file:///c.jpg" },
      { kind: "local", id: "notes", name: "notes.md", uri: "file:///notes.md" },
    ],
    state: "refused",
    error: new ServerError("bad_request", "Upload failed"),
  };

  it("transfers all local files to the draft in order and keeps finished uploads", () => {
    const records = memory();
    const key = stagedKey("files", message.chat);
    records.set(draftKey(message.chat), "Another thought");
    let queue = [message];
    const outbox = {
      get: () => queue,
      discard(id: string) {
        expect(parseStagedFiles(records.getString(key))).toHaveLength(4);
        queue = queue.filter((one) => one.id !== id);
      },
    };
    expect(moveRefusedToDraft(records, outbox, message.id, () => "file:///cached")).toBe("chat");
    expect(moveRefusedToDraft(records, outbox, message.id, () => null)).toBe("gone");
    expect(queue).toEqual([]);
    expect(records.getString(draftKey(message.chat))).toBe("Compare\n\nAnother thought");
    const files = parseStagedFiles(records.getString(key));
    expect(files.map((file) => file.poster)).toEqual([
      "file:///cached",
      "file:///b.png",
      "file:///c.jpg",
      undefined,
    ]);
    expect(stagedMessage({ text: "", photos: [], files }).files).toEqual([
      { kind: "uploaded", file: photo },
      { kind: "local", name: "photo-2.png", uri: "file:///b.png" },
      { kind: "local", name: "photo-3.jpg", uri: "file:///c.jpg" },
      { kind: "local", name: "notes.md", uri: "file:///notes.md" },
    ]);
  });

  it("restores the opening message to New chat with the chat that owns the upload", () => {
    const records = memory();
    const outbox = {
      get: () => [{ ...message, create: { folder: "/work" } }],
      discard: () => undefined,
    };
    expect(moveRefusedToDraft(records, outbox, message.id, () => null)).toBe("new");
    const files = parseStagedFiles(records.getString(stagedKey("files", undefined)));
    expect(stagedMessage({ text: "", photos: [], files }).uploadChat).toBe(message.chat);
    expect(records.getString(draftKey(undefined))).toBe("Compare");
    expect(records.getString(draftKey(message.chat))).toBeUndefined();
  });

  it("keeps photo names distinct when another image is attached to the recovered draft", () => {
    const records = memory();
    const outbox = { get: () => [message], discard: () => undefined };
    moveRefusedToDraft(records, outbox, message.id, () => null);
    const files = parseStagedFiles(records.getString(stagedKey("files", message.chat)));
    const added = { id: "new", original: { uri: "file:///another.jpg" } };
    const sent = stagedMessage({ text: "Compare", photos: [added], files });
    expect(sent.files[0]).toEqual({ kind: "local", uri: added.original.uri, name: "photo-4.jpg" });
  });

  it("recognizes the same local previews as the pending row without changing upload names", () => {
    const records = memory();
    const names = ["Photo.PNG", "a.JPEG", "sample.tif", "a.pdf"];
    const files = names.map((name) => ({
      kind: "local" as const,
      name,
      id: name,
      uri: `file:///${name}`,
    }));
    const outbox = { get: () => [{ ...message, files }], discard: () => undefined };
    moveRefusedToDraft(records, outbox, message.id, () => null);
    const restored = parseStagedFiles(records.getString(stagedKey("files", message.chat)));
    expect(restored.map((file) => file.name)).toEqual(names);
    expect(restored.map((file) => file.mime)).toEqual([
      "image/png",
      "image/jpeg",
      "image/tiff",
      "application/octet-stream",
    ]);
    expect(restored.map((file) => file.poster)).toEqual([
      "file:///Photo.PNG",
      "file:///a.JPEG",
      "file:///sample.tif",
      undefined,
    ]);
  });

  it("doesn't take the message away from a retry already in progress", () => {
    const records = memory();
    const outbox = {
      get: () => [{ ...message, state: "sending" as const }],
      discard: () => {
        throw new Error("Retry interrupted");
      },
    };
    expect(moveRefusedToDraft(records, outbox, message.id, () => null)).toBe("gone");
    expect(records.getString(draftKey(message.chat))).toBeUndefined();
  });
});

describe("returnToDraft", () => {
  it("puts a photo sent alone back in the composer, and it goes out again without an upload", () => {
    const records = memory();
    returnToDraft(records, "chat_1", { text: "", files: [photo] });
    const files = parseStagedFiles(records.getString(stagedKey("files", "chat_1")));

    expect(files).toMatchObject([{ name: "photo-1.jpg", mime: "image/jpeg", size: 9 }]);
    expect(stagedMessage({ text: "", photos: [], files }).files).toEqual([
      { kind: "uploaded", file: photo },
    ]);
  });

  it("returns ahead of what was typed and attached since, a file saved by an older app included", () => {
    const records = memory();
    const held = { id: "a", name: "notes.pdf", mime: "application/pdf", size: 3, uri: "file:///n" };
    records.set(draftKey("chat_1"), "and this");
    records.set(stagedKey("files", "chat_1"), JSON.stringify([held]));
    returnToDraft(records, "chat_1", { text: "Look at this", files: [photo] });

    expect(records.getString(draftKey("chat_1"))).toBe("Look at this\n\nand this");
    const files = parseStagedFiles(records.getString(stagedKey("files", "chat_1")));
    expect(files.map((file) => file.name)).toEqual(["photo-1.jpg", "notes.pdf"]);
    expect(stagedMessage({ text: "", photos: [], files }).files[1]).toEqual({
      kind: "local",
      name: "notes.pdf",
      uri: "file:///n",
    });
  });

  it("takes a message a Stop gave back out of the outbox, which would show it as sending", () => {
    const records = memory();
    const discarded: string[] = [];
    const connection = { outbox: { discard: (id: string) => void discarded.push(id) } };
    const left = [{ id: "entry_1", text: "Look" }] as const;

    takeBack(connection, records, "chat_1", left);
    takeBack(connection, records, "chat_1", []);

    expect(discarded).toEqual(["entry_1"]);
    expect(records.getString(draftKey("chat_1"))).toBe("Look");
  });

  it("puts each of many messages back once, however often the server offers them", () => {
    const records = memory();
    const connection = { outbox: { discard: () => undefined } };
    const left = Array.from({ length: 60 }, (_, at) => ({
      id: `entry_${String(at)}` as const,
      text: `Message ${String(at)}`,
    }));

    takeBack(connection, records, "chat_1", left);
    const draft = records.getString(draftKey("chat_1"));
    takeBack(connection, records, "chat_1", left);
    takeBack(connection, records, "chat_1", left.slice(0, 1));

    expect(draft?.split("\n\n")).toHaveLength(60);
    expect(records.getString(draftKey("chat_1"))).toBe(draft);
  });
});
