import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client, Method } from "../../../../packages/sdk/src/server/method.ts";
import { versionLine } from "./version-line.ts";

test("the server card names the version and the API revision", async () => {
  const client: Client = {
    call: async <Result>(method: Method<Result>) => {
      assert.equal(method.name, "server.version");
      return { version: "0.3.4", revision: 23 } as Result;
    },
  };
  assert.equal(await versionLine(client), "Nyte 0.3.4, API 23");
});
