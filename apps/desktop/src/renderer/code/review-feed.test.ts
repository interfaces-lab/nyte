import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ReviewFile } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { createReviewFeed } from "./review-feed.ts";
import type { ReviewFeed } from "./review-feed.ts";

const FILE: ReviewFile = { path: "a.ts", base: "one\n", created: false, chats: [], version: 3 };

function server(answer: (method: string, params: unknown) => Promise<unknown>) {
  const watches: ((files: readonly ReviewFile[]) => void)[] = [];
  const reopened = Promise.withResolvers<void>();
  let opened = 0;
  const calls: { method: string; params: unknown }[] = [];
  const connection: Pick<Connection, "call" | "watch"> = {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls the feed makes, answered by the test
    call: ((method: string, params: unknown) => {
      calls.push({ method, params });

      return answer(method, params);
    }) as Connection["call"],
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- review.watch, fed by the test
    watch: async function* (_method: string, _params: unknown, options?: { signal?: AbortSignal }) {
      opened += 1;
      if (opened === 2) reopened.resolve();
      while (options?.signal?.aborted !== true) {
        const files = await new Promise<readonly ReviewFile[]>((resolve) => watches.push(resolve));

        yield { files };
      }
    } as unknown as Connection["watch"],
  };

  return {
    connection,
    calls,
    opened: () => opened,
    reopened: reopened.promise,
    emit: (feed: ReviewFeed, files: readonly ReviewFile[]): Promise<void> => {
      const heard = Promise.withResolvers<void>();
      const stop = feed.subscribe(() => {
        stop();
        heard.resolve();
      });

      for (const resolve of watches.splice(0)) resolve(files);

      return heard.promise;
    },
  };
}

test("keeps with the version it saw, and drops or rebases the entry it kept", async () => {
  const fake = server((method) => Promise.resolve(method === "review.keep" ? { version: 4 } : {}));
  const feed = createReviewFeed(fake.connection, "/repo");
  const stop = feed.start();

  await fake.emit(feed, [FILE, { ...FILE, path: "b.ts", version: 5 }]);
  expect(feed.get().files.map((file) => file.path)).toEqual(["a.ts", "b.ts"]);

  await expect(feed.keep("a.ts", "two\n")).resolves.toBe("kept");
  expect(fake.calls).toEqual([
    { method: "review.keep", params: { folder: "/repo", path: "a.ts", version: 3, base: "two\n" } },
  ]);
  expect(feed.get().byPath.get("a.ts")).toMatchObject({ base: "two\n", version: 4 });

  await feed.keep("b.ts");
  expect(feed.get().byPath.has("b.ts")).toBe(false);
  stop();
});

test("a conflict reads the entries again and says so", async () => {
  const fake = server(() => Promise.reject(new ServerError("conflict", "a.ts is at version 4")));
  const feed = createReviewFeed(fake.connection, "/repo");
  const stop = feed.start();

  await fake.emit(feed, [FILE]);
  expect(fake.opened()).toBe(1);
  await expect(feed.keep("a.ts", "x\n")).resolves.toBe("conflict");
  await fake.reopened;
  expect(fake.opened()).toBe(2);
  expect(feed.get().byPath.get("a.ts")).toBe(feed.get().files[0]);
  stop();
});

test("an entry keeps its identity while its version holds", async () => {
  const fake = server(() => Promise.resolve({}));
  const feed = createReviewFeed(fake.connection, "/repo");
  const stop = feed.start();

  await fake.emit(feed, [FILE]);
  const held = feed.get().byPath.get("a.ts");

  await fake.emit(feed, [{ ...FILE }, { ...FILE, path: "c.ts" }]);
  expect(feed.get().byPath.get("a.ts")).toBe(held);
  await fake.emit(feed, [{ ...FILE, version: 7 }]);
  expect(feed.get().byPath.get("a.ts")).not.toBe(held);
  stop();
});
