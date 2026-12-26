import type { Connection } from "@nyte-ai/sdk/connect";
import type { LanguageState } from "@nyte-ai/sdk/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { keepDiagnostics } from "./diagnostics.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function fake(states: LanguageState[]) {
  let follows = 0;
  const stub = {
    async *watch() {
      follows += 1;
      await Promise.resolve();
      if (follows === 1) throw new Error("pyright isn't installed");
      yield { diagnostics: [] };
      await new Promise(() => undefined);
    },
    call: () =>
      Promise.resolve({
        servers: states.length === 0 ? [] : [{ name: "pyright", state: states.shift() }],
      }),
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watch and the call that problems make
    connection: stub as unknown as Connection,
    follows: () => follows,
  };
}

test("a file's problems are followed again once its server is there", async () => {
  const { connection, follows } = fake(["missing", "ready"]);
  const show = vi.fn();
  const stop = new AbortController();

  void keepDiagnostics(connection, { folder: "/repo", path: "a.py" }, stop.signal, show);
  await vi.advanceTimersByTimeAsync(5000);
  expect(follows()).toBe(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(follows()).toBe(2);
  expect(show).toHaveBeenCalledOnce();
  stop.abort();
});

test("a file no server serves isn't asked about again", async () => {
  const { connection, follows } = fake([]);
  const done = keepDiagnostics(
    connection,
    { folder: "/repo", path: "a.txt" },
    new AbortController().signal,
    () => undefined,
  );

  await vi.advanceTimersByTimeAsync(5000);
  await done;
  expect(follows()).toBe(1);
});
