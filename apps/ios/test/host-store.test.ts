import { describe, expect, it } from "vitest";
import { inboxRecord } from "../src/store/records.ts";
import { decodeSaved, encodeSaved } from "../src/store/saved.ts";
import type { KeyValue } from "../src/store/saved.ts";

function memory(entries: Record<string, string>): KeyValue {
  const texts = new Map(Object.entries(entries));

  return {
    getString: (key) => texts.get(key),
    set(key, value) {
      texts.set(key, value);
    },
    remove: (key) => texts.delete(key),
    getAllKeys: () => [...texts.keys()],
  };
}

const anyNumber = (value: unknown) => (typeof value === "number" ? value : undefined);

describe("a saved record", () => {
  it.each([
    { case: "reads what it wrote", text: encodeSaved({ savedAt: 5, value: 1 }), read: 1 },
    { case: "drops unreadable JSON", text: "{", read: undefined },
    { case: "drops another version", text: '{"v":2,"savedAt":5,"value":1}', read: undefined },
    { case: "drops a record without its time", text: '{"v":1,"value":1}', read: undefined },
    {
      case: "drops a value of the wrong kind",
      text: '{"v":1,"savedAt":5,"value":"1"}',
      read: undefined,
    },
  ])("$case", ({ text, read }) => {
    const saved = decodeSaved(text, anyNumber);

    expect(saved?.value).toBe(read);
    expect(saved?.savedAt).toBe(read === undefined ? undefined : 5);
  });

  it("keeps the Inbox rows that read as sessions and drops the rest", () => {
    const text = encodeSaved({
      savedAt: 5,
      value: { sessions: [{ id: "not a session" }], names: { workspace_1: "nyte", bad: 1 } },
    });

    expect(inboxRecord.read(memory({ inbox: text }))).toEqual({
      savedAt: 5,
      value: { sessions: [], names: { workspace_1: "nyte" } },
    });
  });
});
