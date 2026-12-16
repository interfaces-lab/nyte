import { describe, expect, it } from "vitest";
import type { ChatsChange, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { readKeptTranscript } from "../src/chat/kept-transcript.ts";
import { WARM_CHATS, createTranscriptWarmer } from "../src/chat/warm-transcripts.ts";
import type { ReadSnapshot } from "../src/chat/warm-transcripts.ts";
import type { KeptStorage } from "../src/store/kept.ts";

const AT = "2026-12-11T16:58:01.000Z";

function storage(): KeptStorage {
  const entries = new Map<string, string>();

  return {
    getString: (key) => entries.get(key),
    set: (key, value) => void entries.set(key, value),
    remove: (key) => entries.delete(key),
    getAllKeys: () => [...entries.keys()],
  };
}

function row(id: string, updated = AT, extra: Partial<ChatsRow> = {}): ChatsRow {
  return { id, title: id, created_at: AT, updated_at: updated, sequence: "1", ...extra };
}

function snapshot(chat: IdChat): ChatsChange {
  return {
    read_through: "1",
    chat: { id: chat, title: chat, held: false },
    turns: [],
    runs: [],
    inbox: [],
  };
}

function reader() {
  const asked: IdChat[] = [];
  const read: ReadSnapshot = async (chat) => {
    asked.push(chat);
    return snapshot(chat);
  };

  return { asked, read };
}

describe("warming the newest chats' transcripts", () => {
  it("keeps the newest root chats, one at a time, and skips archived and side chats", async () => {
    const store = storage();
    const { asked, read } = reader();
    const rows = [
      row("chat_side", AT, { side: true }),
      row("chat_old", AT, { archived: true }),
      ...Array.from({ length: WARM_CHATS + 2 }, (_, index) => row(`chat_${String(index)}`)),
    ];

    await createTranscriptWarmer({ storage: store, read }).warm(rows);

    expect(asked).toEqual(
      Array.from({ length: WARM_CHATS }, (_, index) => `chat_${String(index)}`),
    );
    expect(readKeptTranscript(store, "chat_0")?.snapshot.chat.id).toBe("chat_0");
  });

  it("reads a chat again only once its row has changed", async () => {
    const store = storage();
    const { asked, read } = reader();
    const warmer = createTranscriptWarmer({ storage: store, read });

    await warmer.warm([row("chat_a"), row("chat_b")]);
    await warmer.warm([row("chat_a", "2026-12-11T17:00:00.000Z"), row("chat_b")]);

    expect(asked).toEqual(["chat_a", "chat_b", "chat_a"]);
  });

  it("drops what an earlier list still had to read", async () => {
    const store = storage();
    const asked: IdChat[] = [];
    let release: () => void = () => undefined;
    const read: ReadSnapshot = (chat) => {
      asked.push(chat);
      if (chat !== "chat_a") return Promise.resolve(snapshot(chat));

      return new Promise((resolve) => {
        release = () => resolve(snapshot(chat));
      });
    };
    const warmer = createTranscriptWarmer({ storage: store, read });

    const first = warmer.warm([row("chat_a"), row("chat_b")]);
    const second = warmer.warm([row("chat_c")]);
    release();
    await Promise.all([first, second]);

    expect(asked).toEqual(["chat_a", "chat_c"]);
    expect(readKeptTranscript(store, "chat_a")).toBeUndefined();
  });
});
