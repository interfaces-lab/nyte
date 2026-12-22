import { describe, expect, it } from "vitest";
import { outboxStore } from "../src/store/saved.ts";
import type { KeyValue } from "../src/store/saved.ts";

describe("outboxStore", () => {
  function memory(): KeyValue {
    const values = new Map<string, string>();
    return {
      getString: (key) => values.get(key),
      set: (key, value) => void values.set(key, value),
      remove: (key) => values.delete(key),
    };
  }

  it("keeps queued messages in order across a restart, and a resave in its place", () => {
    const records = memory();
    const first = outboxStore(records);
    first.save({ kind: "send", id: "e1", chat: "c", text: "one" });
    first.save({ kind: "send", id: "e2", chat: "c", text: "two" });
    first.save({ kind: "send", id: "e1", chat: "c", text: "one", delivery: "queue" });
    first.save({ kind: "edit", id: "e3", chat: "c", text: "three", entry: "e0" });
    first.remove("e2");

    expect(outboxStore(records).load()).toEqual([
      { kind: "send", id: "e1", chat: "c", text: "one", delivery: "queue" },
      { kind: "edit", id: "e3", chat: "c", text: "three", entry: "e0" },
    ]);
  });
});
