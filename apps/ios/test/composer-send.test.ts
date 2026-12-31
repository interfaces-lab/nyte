import { describe, expect, it } from "vitest";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { StoreThinking } from "@nyte-ai/sdk/server";
import { sendCommand, sendNewChat } from "../src/composer/composer-send.ts";
import { draftKey, START_KEY } from "../src/composer/draft-records.ts";
import type { KeyValue } from "../src/store/saved.ts";

function memory(): KeyValue {
  const values = new Map<string, string>();

  return {
    getString: (key) => values.get(key),
    set: (key, value) => void values.set(key, value),
    remove: (key) => values.delete(key),
  };
}

function server(answer: Promise<object> = Promise.resolve({})) {
  const calls: { method: string; params: unknown }[] = [];
  const sent: unknown[] = [];
  const connection = {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- the calls the composer makes, answered by the test
    call: ((method: string, params: unknown) => {
      calls.push({ method, params });

      return answer;
    }) as Connection["call"],
    outbox: {
      send: (message: unknown) => {
        sent.push(message);

        return "entry_1" as const;
      },
    },
  };

  return { connection, calls, sent };
}

describe("sendNewChat", () => {
  const message = { text: "Hello", files: [] };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a level only a newer server knows
  const beyond = "beyond" as StoreThinking;
  const defaults = { model: { provider: "test", id: "sonnet-fast" }, thinking: beyond };

  it("keeps the server's default of now, as given, and doesn't write it back", () => {
    const { connection, calls, sent } = server();
    const chat = sendNewChat(connection, memory(), "/work", defaults, message);

    expect(sent).toEqual([{ chat, text: "Hello", create: { folder: "/work", ...defaults } }]);
    expect(calls).toEqual([]);
  });

  it("names no model while the defaults haven't loaded", () => {
    const { connection, calls, sent } = server();
    const chat = sendNewChat(connection, memory(), "/work", undefined, message);

    expect(sent).toEqual([{ chat, text: "Hello", create: { folder: "/work" } }]);
    expect(calls).toEqual([]);
  });

  it("keeps the chat ID of an upload restored from a refused first message", () => {
    const { connection, sent } = server();
    const file = {
      path: "/attachments/chat_1/upload/a.png",
      name: "a.png",
      size: 1,
      mime: "image/png",
    };
    const files = [{ kind: "uploaded" as const, file }];
    const chat = sendNewChat(connection, memory(), "/work", undefined, {
      text: "Updated",
      files,
      uploadChat: "chat_1",
    });
    expect(chat).toBe("chat_1");
    expect(sent).toEqual([{ chat, text: "Updated", files, create: { folder: "/work" } }]);
  });

  it("sends the owner's choice as it was made, a level this app doesn't know included", () => {
    const { connection, calls, sent } = server();
    const records = memory();
    const chosen = { model: { provider: "test", id: "opus-fast" }, thinking: beyond };
    records.set(START_KEY, JSON.stringify(chosen));
    records.set(draftKey(undefined), "Hello");
    sendNewChat(connection, records, "/work", defaults, message);

    expect(sent).toMatchObject([{ create: { folder: "/work", ...chosen } }]);
    expect(calls).toEqual([{ method: "models.set_default", params: chosen }]);
    expect(records.getString(draftKey(undefined))).toBeUndefined();
    expect(records.getString(START_KEY)).toBeUndefined();
  });
});

describe("sendCommand", () => {
  const compact = { name: "compact", argument: "" };

  it("clears the draft as it goes, and keeps what is typed until it is done", async () => {
    const done = Promise.withResolvers<object>();
    const records = memory();
    records.set(draftKey("chat_1"), "/compact");
    const { connection } = server(done.promise);
    const ran = sendCommand(connection, records, "chat_1", "/compact", compact);

    expect(records.getString(draftKey("chat_1"))).toBeUndefined();
    records.set(draftKey("chat_1"), "Next,");
    done.resolve({});
    await ran;
    expect(records.getString(draftKey("chat_1"))).toBe("Next,");
  });

  it("gives the command back ahead of what was typed since when it fails", async () => {
    const done = Promise.withResolvers<object>();
    const records = memory();
    records.set(draftKey("chat_1"), "/compact");
    const { connection } = server(done.promise);
    const ran = sendCommand(connection, records, "chat_1", "/compact", compact);
    records.set(draftKey("chat_1"), "Next,");
    done.reject(new Error("The engine isn't running."));

    await expect(ran).rejects.toThrow("The engine isn't running.");
    expect(records.getString(draftKey("chat_1"))).toBe("/compact\n\nNext,");
  });
});
