import { describe, expect, it } from "vitest";
import { createConnectionStore } from "../src/computers/connection-store.ts";
import { parseStoredHosts, storedHosts } from "../src/computers/connection.ts";

const manual = { name: "Laptop", url: "http://127.0.0.1:8787" };

const studio = { name: "Studio Mac", url: "https://studio.tail1234.ts.net" };

function memory(
  initial: string | null,
  options: {
    readonly hold?: Promise<void>;
    readonly writing?: (text: string) => void;
    readonly fail?: (operation: "write" | "remove", text?: string) => boolean;
  } = {},
) {
  let text = initial;

  return {
    storage: {
      read: async () => text,
      write: async (next: string) => {
        options.writing?.(next);
        await options.hold;

        if (options.fail?.("write", next) === true) throw new Error("Keychain locked");
        text = next;
      },
      remove: async () => {
        if (options.fail?.("remove") === true) throw new Error("Keychain locked");
        text = null;
      },
    },
    current: () => text,
  };
}

const both = storedHosts({ hosts: [manual, studio], active: manual });

describe("saved connections", () => {
  it.each([
    ["a list of hosts", both, { hosts: [manual, studio], active: manual }],
    ["one host saved before the list", JSON.stringify(manual), { hosts: [manual], active: manual }],
  ])("reads %s", (_, text, expected) => {
    expect(parseStoredHosts(text)).toEqual(expected);
  });

  it("writes hosts in the shape it reads them", () => {
    expect(storedHosts(parseStoredHosts(both))).toBe(both);
  });
});

describe("createConnectionStore", () => {
  it("loads once and serves nothing it cannot read", async () => {
    const store = createConnectionStore(memory(JSON.stringify(studio)).storage);

    expect(store.getSnapshot()).toEqual({ kind: "loading" });
    await store.load();
    expect(store.getSnapshot()).toEqual({ kind: "saved", saved: studio, hosts: [studio] });

    for (const text of [
      "{",
      JSON.stringify({ name: "Mac" }),
      JSON.stringify({ hosts: [manual], active: studio.url }),
    ]) {
      const refused = createConnectionStore(memory(text).storage);
      await refused.load();
      expect(refused.getSnapshot()).toEqual({ kind: "unknown" });
    }
  });

  it("puts the previous connection back when the save is aborted mid-write", async () => {
    const controller = new AbortController();
    const writes: string[] = [];
    const disk = memory(JSON.stringify(manual), {
      writing: (text) => {
        writes.push(text);
        controller.abort();
      },
    });
    const store = createConnectionStore(disk.storage);

    expect(await store.save(studio, controller.signal)).toEqual({ kind: "cancelled" });
    expect(writes).toEqual([
      storedHosts({ hosts: [manual, studio], active: studio }),
      storedHosts({ hosts: [manual], active: manual }),
    ]);
    expect(disk.current()).toBe(storedHosts({ hosts: [manual], active: manual }));
    expect(store.getSnapshot()).toEqual({ kind: "saved", saved: manual, hosts: [manual] });
  });

  it("admits a failed undo instead of reporting a rollback, and serves nothing", async () => {
    const previous = storedHosts({ hosts: [manual], active: manual });
    const controller = new AbortController();
    const restoreAndRemoveFail = (operation: "write" | "remove", text?: string) =>
      operation === "remove" || text === previous;
    const disk = memory(previous, {
      writing: () => controller.abort(),
      fail: restoreAndRemoveFail,
    });
    const store = createConnectionStore(disk.storage);
    await store.load();
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getSnapshot().kind));

    expect(await store.save(studio, controller.signal)).toEqual({ kind: "failed" });
    expect(disk.current()).toBe(storedHosts({ hosts: [manual, studio], active: studio }));
    expect(store.getSnapshot()).toEqual({ kind: "unknown" });
    expect(seen).toEqual(["unknown"]);
  });

  it.each([
    ["adds a new address and makes it active", studio, undefined, [manual, studio]],
    [
      "edits a host in place",
      { name: "Desk", url: studio.url },
      manual,
      [{ name: "Desk", url: studio.url }],
    ],
    [
      "renames a host at the same address",
      { name: "Desk", url: manual.url },
      undefined,
      [{ name: "Desk", url: manual.url }],
    ],
  ])("%s", async (_, next, replacing, hosts) => {
    const store = createConnectionStore(
      memory(storedHosts({ hosts: [manual], active: manual })).storage,
    );

    expect(await store.save(next, new AbortController().signal, replacing)).toEqual({
      kind: "saved",
    });
    expect(store.getSnapshot()).toEqual({ kind: "saved", saved: next, hosts });
  });

  it("switches and forgets hosts, keeping one active while any remain", async () => {
    const disk = memory(both);
    const store = createConnectionStore(disk.storage);
    await store.load();
    const snapshot = store.getSnapshot();

    if (snapshot.kind !== "saved") throw new Error("Expected saved hosts.");
    const [first, second] = snapshot.hosts;

    if (first === undefined || second === undefined) throw new Error("Expected two hosts.");
    await store.select(second);
    expect(store.getSnapshot()).toEqual({ kind: "saved", saved: studio, hosts: [manual, studio] });
    await store.remove(second);
    expect(store.getSnapshot()).toEqual({ kind: "saved", saved: manual, hosts: [manual] });
    await store.remove(first);
    expect(store.getSnapshot()).toEqual({ kind: "none" });
    expect(disk.current()).toBeNull();
  });
});
