// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { Params, Result } from "@nyte-ai/sdk/server";
import { beforeEach, expect, test } from "vitest";
import { holdText, keepUnsavedText } from "./kept-text.ts";

const at = { folder: "/repo", path: "a.ts" };

function page(documentNow: Result<"documents.read">) {
  let kind = "open";
  const listeners = new Set<() => void>();
  const changes: Params<"documents.change">[] = [];
  const stub = {
    state: {
      get: () => ({ kind }),
      subscribe: (listener: () => void) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    },
    supports: () => true,
    call: (method: string, params: Params<"documents.change">) => {
      if (method === "documents.change") changes.push(params);

      return Promise.resolve(method === "documents.read" ? documentNow : { version: 2 });
    },
  };

  return {
    changes,
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls that keeping text makes
    connection: stub as unknown as Connection,
    move: (next: string) => {
      kind = next;
      for (const listener of listeners) listener();
    },
  };
}

beforeEach(() => localStorage.clear());

function storageGivenBack() {
  const given = Promise.withResolvers<void>();

  return {
    given: given.promise,
    storage: new Proxy(localStorage, {
      get: (area, name) => {
        if (name === "getItem") return (key: string) => area.getItem(key);
        if (name === "setItem") return (key: string, text: string) => area.setItem(key, text);

        return (key: string) => {
          area.removeItem(key);
          given.resolve();
        };
      },
    }),
  };
}

test("text that only the page had when it went is given to the server that comes back", async () => {
  const before = page({ version: 1, text: "", disk: "d" });
  let kept: Parameters<typeof holdText>[0] = () => ({ ...at, base: "one\n", text: "mine\n" });
  const release = holdText(() => kept());

  keepUnsavedText(before.connection);
  window.dispatchEvent(new Event("pagehide"));
  kept = () => undefined;

  const after = page({ version: 1, text: "theirs\n", disk: "e" });

  after.move("away");
  const { given, storage } = storageGivenBack();

  keepUnsavedText(after.connection, storage);
  expect(after.changes).toEqual([]);
  after.move("open");
  await given;
  expect(after.changes).toHaveLength(1);
  expect(after.changes[0]).toMatchObject({ ...at, base: "one\n", changes: [{ text: "mine\n" }] });
  release();
});

test("text the server still has is not sent again", async () => {
  const release = holdText(() => ({ ...at, base: "one\n", text: "mine\n" }));
  const same = page({ version: 4, text: "mine\n", disk: "d", dirty: true });
  const { given, storage } = storageGivenBack();

  keepUnsavedText(same.connection, storage);
  window.dispatchEvent(new Event("pagehide"));
  release();
  expect(localStorage.length).toBe(1);
  same.move("open");
  await given;
  expect(same.changes).toEqual([]);
});
