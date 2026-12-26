import { expect, it } from "vitest";
import { openHostStore, wipeHostStore } from "../src/store/host-store.ts";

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
