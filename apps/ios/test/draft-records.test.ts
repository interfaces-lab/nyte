import { describe, expect, it } from "vitest";
import { draftKey, returnToDraft, stagedKey, takeBack } from "../src/composer/draft-records.ts";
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
