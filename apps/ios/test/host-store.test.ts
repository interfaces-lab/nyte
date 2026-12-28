import { expect, it } from "vitest";
import { copyHostStore, openHostStore, wipeHostStore } from "../src/store/host-store.ts";

const HOST = "server_studio";

it("saves for a host that was forgotten and paired again, and keeps the store from before out of it", () => {
  const before = openHostStore(HOST, "key");
  before.records.set("seen", "1");
  wipeHostStore(HOST, "key");
  before.records.set("seen", "2");
  expect(before.records.getString("seen")).toBeUndefined();

  const again = openHostStore(HOST, "key");
  again.outbox.save({ kind: "send", id: "e1", chat: "c", text: "one" });
  before.records.set("seen", "3");
  before.records.remove("outbox");

  const restarted = openHostStore(HOST, "key");
  expect(restarted.outbox.load()).toEqual([{ kind: "send", id: "e1", chat: "c", text: "one" }]);
  expect(restarted.records.getString("seen")).toBeUndefined();

  wipeHostStore(HOST, "key");
  again.records.set("seen", "4");
  expect(again.records.getString("seen")).toBeUndefined();
});

it("copies what a host saved to the host that takes its place, over what the new one had", () => {
  const before = openHostStore("server_old", "key");
  before.outbox.save({ kind: "send", id: "e1", chat: "c", text: "unsent" });
  before.records.set("draft:c", "half a thought");
  const after = openHostStore("server_new", "key");
  after.records.set("stale", "1");

  copyHostStore("server_old", "server_new", "key");
  wipeHostStore("server_old", "key");

  const reopened = openHostStore("server_new", "key");
  expect(reopened.outbox.load()).toEqual([{ kind: "send", id: "e1", chat: "c", text: "unsent" }]);
  expect(reopened.records.getString("draft:c")).toBe("half a thought");
  expect(reopened.records.getString("stale")).toBeUndefined();
  expect(openHostStore("server_old", "key").kept.getAllKeys()).toEqual([]);
});
