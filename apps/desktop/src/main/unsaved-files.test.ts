import type { ConnectionState } from "@nyte-ai/sdk/connect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { followUnsavedFiles, lostText } from "./unsaved-files.ts";

const OPEN: ConnectionState = {
  kind: "open",
  fit: "fits",
  server: { version: "1", build: "a", schema: "s", id: "server", name: "Studio" },
};

const AWAY: ConnectionState = { kind: "away", reason: "", since: 0, unstable: false };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function follow(answers: readonly (readonly string[])[]) {
  let state: ConnectionState = OPEN;
  let heard = (): void => undefined;
  let asked = 0;
  const stub = {
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        heard = listener;

        return () => undefined;
      },
    },
    call: () => {
      const paths = answers[Math.min(asked, answers.length - 1)] ?? [];

      asked += 1;

      return Promise.resolve({
        runs: [],
        terminals: [],
        documents: paths.map((path) => ({ path })),
      });
    },
  };

  return {
    files: followUnsavedFiles(stub),
    become: (next: ConnectionState) => {
      state = next;
      heard();
    },
  };
}

test("the server says which files are unsaved, whatever a window still believes", async () => {
  const { files } = follow([[]]);

  await vi.advanceTimersByTimeAsync(10_000);
  const claimed = files(true);

  await vi.advanceTimersByTimeAsync(500);
  await expect(claimed).resolves.toEqual([]);
});

test("text still on its way to the server is waited for", async () => {
  const { files } = follow([[], ["/work/app.ts"]]);

  await vi.advanceTimersByTimeAsync(10_000);
  const claimed = files(true);

  await vi.advanceTimersByTimeAsync(500);
  await expect(claimed).resolves.toEqual(["/work/app.ts"]);
});

test("a server that is away or has only just come back can't say", async () => {
  const { files, become } = follow([[]]);

  await vi.advanceTimersByTimeAsync(10_000);
  become(AWAY);
  await expect(files(true)).resolves.toBeUndefined();
  become(OPEN);
  await expect(files(true)).resolves.toBeUndefined();
});

test("the question names the files", () => {
  expect(lostText(["/work/app.ts"])).toBe("Your unsaved changes in app.ts will be lost.");
  expect(lostText(["/a", "/b", "/c", "/d", "/e", "/f"])).toBe(
    "Your unsaved changes in a, b, c, d and 2 more will be lost.",
  );
});
