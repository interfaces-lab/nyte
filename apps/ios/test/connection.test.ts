import { describe, expect, it } from "vitest";
import {
  controlUrl,
  displayAddress,
  pairingLink,
  pairingParams,
  parsePairingLink,
} from "../src/computers/connection.ts";
import { createSavedHostStore, parseStoredHosts } from "../src/computers/connection-store.ts";
import type { SavedHostStorage } from "../src/computers/connection-store.ts";

const ADDRESS = "https://studio.tail1234.ts.net";

function serverLink(values: Record<string, string>): string {
  const query = Object.keys(values)
    .toSorted()
    .map((key) => `${key}=${encodeURIComponent(values[key] ?? "").replaceAll("%20", "+")}`)
    .join("&");
  return `nyte://pair?${query}`;
}

describe("parsePairingLink", () => {
  it("reads the server, its name, its address and the token", () => {
    const link = parsePairingLink(
      serverLink({ address: ADDRESS, server: "server_1", name: "Kim's Mac", token: "T0K3N" }),
    );

    expect(link).toEqual({
      host: { id: "server_1", name: "Kim's Mac", address: ADDRESS },
      token: "T0K3N",
    });
    expect(displayAddress(link.host)).toBe("studio.tail1234.ts.net");
    expect(controlUrl(link.host.address)).toBe("wss://studio.tail1234.ts.net/api/control");
  });

  it("names the server after its host when the link has no name", () => {
    const link = parsePairingLink(serverLink({ address: ADDRESS, server: "s", token: "t" }));
    expect(link.host.name).toBe("studio");
  });

  it("round-trips through the /pair route's params", () => {
    const link = parsePairingLink(
      serverLink({ address: ADDRESS, server: "s", name: "Studio", token: "t" }),
    );
    expect(pairingLink(pairingParams(link))).toEqual(link);
  });

  it.each([
    { code: "https://studio.tail1234.ts.net", refusal: /isn’t a Nyte pairing link/ },
    { code: "nyte://connect?url=https://studio.tail1234.ts.net", refusal: /isn’t a Nyte pairing/ },
    { code: "not a link", refusal: /isn’t a Nyte pairing link/ },
    { code: serverLink({ address: ADDRESS, server: "s" }), refusal: /incomplete/ },
    { code: serverLink({ address: ADDRESS, token: "t" }), refusal: /incomplete/ },
    {
      code: serverLink({ address: "http://studio.tail1234.ts.net", server: "s", token: "t" }),
      refusal: /no Tailscale address/,
    },
    {
      code: serverLink({ address: `${ADDRESS}/?x=1`, server: "s", token: "t" }),
      refusal: /no Tailscale address/,
    },
  ])("refuses $code", ({ code, refusal }) => {
    expect(() => parsePairingLink(code)).toThrow(refusal);
  });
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

  it("saves a paired host as active, renames it in place and forgets it", async () => {
    const storage = memoryStorage();
    const store = createSavedHostStore(storage);
    await store.load();
    expect(store.getSnapshot()).toEqual({ kind: "none" });

    await store.save(studio);
    await store.save(laptop);
    await store.select(studio.id);
    await store.rename(studio.id, "Desk");
    expect(store.getSnapshot()).toEqual({
      kind: "saved",
      hosts: [{ ...studio, name: "Desk" }, laptop],
      active: { ...studio, name: "Desk" },
    });
    expect(parseStoredHosts(storage.text ?? "")).toEqual(store.getSnapshot());

    await store.save({ ...studio, name: "Studio again" });
    await store.remove(studio.id);
    expect(store.getSnapshot()).toEqual({ kind: "saved", hosts: [laptop], active: laptop });
    await store.remove(laptop.id);
    expect(store.getSnapshot()).toEqual({ kind: "none" });
    expect(storage.text).toBeNull();
  });

  it("reads hosts an older build saved as unreadable, so the person pairs again", async () => {
    const storage = memoryStorage();
    storage.text = JSON.stringify({
      v: 2,
      hosts: [{ id: "a", name: "Mac", url: ADDRESS, hostId: "h" }],
      active: "a",
    });
    const store = createSavedHostStore(storage);
    await store.load();
    expect(store.getSnapshot()).toEqual({ kind: "unreadable" });
  });
});
