import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { afterEach, expect, test, vi } from "vitest";
import { createWorkspaceFeed } from "./workspace-feed.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a folder that went away is listed again once it is back", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", () => 0);
  const listings: (readonly string[] | undefined)[] = [["a.ts"], undefined, ["a.ts", "new.ts"]];
  const stub = {
    call: () => Promise.resolve({}),
    async *watch(method: string, _params: unknown, call: { signal: AbortSignal }) {
      if (method === "files.watch") {
        const files = listings.shift();

        if (files !== undefined) yield { cursor: "1", root: "/repo/app", files };
        if (listings.length > 0) throw new ServerError("not_found", "/repo/app is not a folder");
      }
      await new Promise((resolve) => call.signal.addEventListener("abort", resolve));
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls and watches a feed makes
  const feed = createWorkspaceFeed(stub as unknown as Connection, "/repo/app");
  const stop = feed.start();

  await vi.advanceTimersByTimeAsync(0);
  expect(feed.get().failure).toBe("/repo/app is not a folder");
  await vi.advanceTimersByTimeAsync(2000);
  expect(feed.get().files).toEqual(["a.ts"]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(feed.get()).toMatchObject({ failure: null, files: ["a.ts", "new.ts"] });
  stop();
});

test("a partial listing shows its files and is still loading until the rest comes", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", () => 0);
  const rest = Promise.withResolvers<void>();
  const stub = {
    call: () => Promise.resolve({}),
    async *watch(method: string, _params: unknown, call: { signal: AbortSignal }) {
      if (method === "files.watch") {
        yield { cursor: "1", root: "/repo/app", files: ["a.ts", "src/"], partial: true };
        await rest.promise;
        yield { cursor: "2", from: "1", root: "/repo/app", files: ["src/b.ts"] };
      }
      await new Promise((resolve) => call.signal.addEventListener("abort", resolve));
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls and watches a feed makes
  const feed = createWorkspaceFeed(stub as unknown as Connection, "/repo/app");
  const stop = feed.start();

  await vi.advanceTimersByTimeAsync(0);
  expect(feed.get()).toMatchObject({ listed: true, loading: true, files: ["a.ts"] });
  rest.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.get()).toMatchObject({ listed: true, loading: false, files: ["a.ts", "src/b.ts"] });
  stop();
});
