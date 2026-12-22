import { describe, expect, it, vi } from "vitest";
import { controlUrl, displayAddress } from "../src/computers/connection.ts";
import { createSavedHostStore, parseStoredHosts } from "../src/computers/connection-store.ts";
import type { SavedHostStorage } from "../src/computers/connection-store.ts";

const ADDRESS = "https://studio.tail1234.ts.net";

it("dials the control socket at the host's address and shows it without its scheme", () => {
  expect(displayAddress({ address: ADDRESS })).toBe("studio.tail1234.ts.net");
  expect(controlUrl(ADDRESS)).toBe("wss://studio.tail1234.ts.net/api/control");
});

function memoryStorage(): SavedHostStorage & { text: string | null } {
  const storage: SavedHostStorage & { text: string | null } = {
    text: null,
    read: async () => storage.text,
    write: async (text: string) => {
      storage.text = text;
    },
    remove: async () => {
      storage.text = null;
    },
  };
  return storage;
}

describe("saved hosts", () => {
  const studio = { id: "server_1", name: "Studio", address: ADDRESS };
  const laptop = { id: "server_2", name: "Laptop", address: "https://laptop.tail1234.ts.net" };

  it("confirms an empty first read before showing setup", async () => {
    const storage = memoryStorage();
    await createSavedHostStore(storage).save(studio);
    const store = createSavedHostStore({
      ...storage,
      read: vi.fn(storage.read).mockResolvedValueOnce(null),
    });
    const states: string[] = [];
    store.subscribe(() => states.push(store.getSnapshot().kind));
    await store.load();
    expect(states).toEqual(["saved"]);
  });

  it("preserves the active host through a temporary Keychain failure", async () => {
    const storage = memoryStorage();
    const first = createSavedHostStore(storage);
    await first.save(studio);
    await first.save(laptop);
    const read = vi.fn(storage.read).mockRejectedValue(new Error("Locked"));
    const store = createSavedHostStore({ ...storage, read });

    await store.load();
    expect(store.getSnapshot().kind).toBe("unavailable");
    await expect(store.save(studio)).rejects.toThrow();
    read.mockReset();
    await store.load();
    expect(store.getSnapshot()).toEqual(first.getSnapshot());
  });

  it("saves a paired host as active, follows what its server says in place and forgets it", async () => {
    const storage = memoryStorage();
    const store = createSavedHostStore(storage);
    await store.load();
    expect(store.getSnapshot()).toEqual({ kind: "none" });

    await store.save(studio);
    await store.save(laptop);
    await store.select(studio.id);
    await store.follow(studio.id, { name: "Desk", address: studio.address });
    expect(store.getSnapshot()).toEqual({
      kind: "saved",
      hosts: [{ ...studio, name: "Desk" }, laptop],
      active: { ...studio, name: "Desk" },
    });
    expect(parseStoredHosts(storage.text ?? "")).toEqual(store.getSnapshot());

    const moved = { ...laptop, address: "https://laptop-nyte.tail1234.ts.net" };
    await store.follow(laptop.id, moved);
    await store.follow("server_3", { name: "Unknown", address: ADDRESS });
    expect(store.getSnapshot()).toEqual({
      kind: "saved",
      hosts: [{ ...studio, name: "Desk" }, moved],
      active: { ...studio, name: "Desk" },
    });
    await store.follow(laptop.id, laptop);

    await store.save({ ...studio, name: "Studio again" });
    await store.remove(studio.id);
    expect(store.getSnapshot()).toEqual({ kind: "saved", hosts: [laptop], active: laptop });
    await store.remove(laptop.id);
    expect(store.getSnapshot()).toEqual({ kind: "none" });
    expect(storage.text).toBeNull();
  });
});
