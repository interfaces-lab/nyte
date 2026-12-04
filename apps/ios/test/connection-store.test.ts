import { asId } from "@nyte-ai/schema";
import { describe, expect, it } from "vitest";
import { createSavedHostStore } from "../src/computers/connection-store.ts";
import { parseStoredHosts, storedHosts } from "../src/computers/connection.ts";

const laptopHost = asId<"host">("host_laptop");

const studioHost = asId<"host">("host_studio");

const manual = { id: "local-1", name: "Laptop", url: "http://127.0.0.1:8787", hostId: laptopHost };

const studio = {
  id: "local-2",
  name: "Studio Mac",
  url: "https://studio.tail1234.ts.net",
  hostId: studioHost,
};

function memory(
  initial: string | null,
  options: {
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

describe("saved hosts", () => {
  it("reads back what it writes", () => {
    expect(parseStoredHosts(both)).toEqual({ hosts: [manual, studio], active: manual });
    expect(storedHosts(parseStoredHosts(both))).toBe(both);
  });

  it.each([
    ["broken JSON", "{"],
    [
      "the format before host ids",
      JSON.stringify({ hosts: [{ name: "Laptop", url: manual.url }], active: manual.url }),
    ],
    ["one host saved before the list", JSON.stringify({ name: "Mac", url: manual.url })],
    ["an active id no host has", JSON.stringify({ v: 2, hosts: [manual], active: studio.id })],
  ])("refuses %s", (_, text) => {
    expect(() => parseStoredHosts(text)).toThrow();
  });
});

describe("createSavedHostStore", () => {
  it("loads once and serves nothing it cannot read", async () => {
    const store = createSavedHostStore(
      memory(storedHosts({ hosts: [studio], active: studio })).storage,
    );

    expect(store.getSnapshot()).toEqual({ kind: "loading" });
    await store.load();
    expect(store.getSnapshot()).toEqual({ kind: "saved", active: studio, hosts: [studio] });

    const refused = createSavedHostStore(memory("{").storage);
    await refused.load();
    expect(refused.getSnapshot()).toEqual({ kind: "unknown" });
  });

  it("puts the previous hosts back when the save is aborted mid-write", async () => {
    const controller = new AbortController();
    const previous = storedHosts({ hosts: [manual], active: manual });
    const disk = memory(previous, { writing: () => controller.abort() });
    const store = createSavedHostStore(disk.storage);

    expect(await store.save(studio, controller.signal)).toEqual({ kind: "cancelled" });
    expect(disk.current()).toBe(previous);
    expect(store.getSnapshot()).toEqual({ kind: "saved", active: manual, hosts: [manual] });
  });

  it("admits a failed undo instead of reporting a rollback, and serves nothing", async () => {
    const previous = storedHosts({ hosts: [manual], active: manual });
    const controller = new AbortController();
    const disk = memory(previous, {
      writing: () => controller.abort(),
      fail: (operation, text) => operation === "remove" || text === previous,
    });
    const store = createSavedHostStore(disk.storage);
    await store.load();

    expect(await store.save(studio, controller.signal)).toEqual({ kind: "failed" });
    expect(store.getSnapshot()).toEqual({ kind: "unknown" });
  });

  it.each([
    {
      case: "keeps the local id when the same host answers at a new address",
      next: { name: "Desk", url: studio.url, hostId: laptopHost },
      replacing: manual,
      kept: manual.id,
      displaced: [],
    },
    {
      case: "keeps the local id on a rename at the same address",
      next: { name: "Desk", url: manual.url, hostId: laptopHost },
      replacing: undefined,
      kept: manual.id,
      displaced: [],
    },
    {
      case: "gives another host at the same address a new id and displaces the old one",
      next: { name: "Laptop", url: manual.url, hostId: studioHost },
      replacing: undefined,
      kept: undefined,
      displaced: [manual],
    },
  ])("$case", async ({ next, replacing, kept, displaced }) => {
    const store = createSavedHostStore(
      memory(storedHosts({ hosts: [manual], active: manual })).storage,
    );

    const result = await store.save(next, new AbortController().signal, replacing);

    if (result.kind !== "saved") throw new Error("Expected a save.");
    expect(result.host).toEqual({ ...next, id: kept ?? expect.any(String) });
    expect(result.host.id === manual.id).toBe(kept !== undefined);
    expect(result.displaced).toEqual(displaced);
    expect(store.getSnapshot()).toEqual({
      kind: "saved",
      active: result.host,
      hosts: [result.host],
    });
  });

  it("switches and forgets hosts, keeping one active while any remain", async () => {
    const disk = memory(both);
    const store = createSavedHostStore(disk.storage);
    await store.load();

    await store.select(studio);
    expect(store.getSnapshot()).toEqual({ kind: "saved", active: studio, hosts: [manual, studio] });
    await store.remove(studio);
    expect(store.getSnapshot()).toEqual({ kind: "saved", active: manual, hosts: [manual] });
    await store.remove(manual);
    expect(store.getSnapshot()).toEqual({ kind: "none" });
    expect(disk.current()).toBeNull();
  });
});
