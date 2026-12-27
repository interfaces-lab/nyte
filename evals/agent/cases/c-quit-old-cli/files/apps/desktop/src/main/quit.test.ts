import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fakeServer } from "./fake-server.ts";
import { quitWithServer } from "./quit.ts";

describe("quitWithServer", () => {
  it("quits without asking when everything is saved", async (test) => {
    const server = fakeServer(test, "exit 0");
    const quits = await quitWithServer(server.command, {
      confirmUnsaved: () => assert.fail("asked"),
      showError: (_title, detail) => assert.fail(detail),
    });

    assert.equal(quits, true);
    assert.deepEqual(server.calls(), ["stop --if-saved"]);
  });

  it("asks about unsaved text, and keeps the server when told to", async (test) => {
    const server = fakeServer(test, "exit 3");
    const quits = await quitWithServer(server.command, {
      confirmUnsaved: async () => false,
      showError: (_title, detail) => assert.fail(detail),
    });

    assert.equal(quits, false);
    assert.deepEqual(server.calls(), ["stop --if-saved"]);
  });
});
