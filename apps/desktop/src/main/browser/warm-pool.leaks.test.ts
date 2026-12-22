import { afterEach, expect, test } from "vitest";
import { resetElectron } from "../../../test/fake-electron.ts";
import { startBrowserHost } from "./browser-host.ts";
import { WARM_POOL_LIMIT } from "./browser.ts";

afterEach(() => {
  resetElectron();
});

test("the warm pool keeps six agent pages; changing it is a decision, not a refactor", () => {
  expect(WARM_POOL_LIMIT).toBe(6);
});

test("agent pages out of sight past the warm pool are closed, oldest first", () => {
  const host = startBrowserHost(undefined);
  const { surfaces } = host;
  const ids = Array.from(
    { length: WARM_POOL_LIMIT + 3 },
    (_, index) => `agent:chat_1:p${String(index)}`,
  );

  for (const id of ids) surfaces.touch(surfaces.retain(id, { kind: "session", session: "chat_1" }));
  surfaces.reclaimIdle();

  expect(ids.map((id) => surfaces.surface(id) !== undefined)).toEqual(
    ids.map((_, index) => index >= ids.length - WARM_POOL_LIMIT),
  );
  host.stop();
});
