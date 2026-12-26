import type { ConnectionState } from "@nyte-ai/sdk/connect";
import { expect, test } from "vitest";
import { reportUnsavedText, unsavedText } from "./unsaved-text.ts";

test("a window reports unsaved text while the server is away, and not while the server keeps it", () => {
  let state: ConnectionState = { kind: "connecting" };
  const listeners = new Set<() => void>();
  const move = (next: ConnectionState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const told: boolean[] = [];
  const edits = new Set<() => void>();
  let unsaved = false;
  const type = (next: boolean): void => {
    unsaved = next;
    for (const edit of edits) edit();
  };
  const close = unsavedText.follow({
    unsaved: () => unsaved,
    subscribe: (listener) => {
      edits.add(listener);

      return () => edits.delete(listener);
    },
  });

  reportUnsavedText(
    {
      state: {
        get: () => state,
        subscribe: (listener) => {
          listeners.add(listener);

          return () => listeners.delete(listener);
        },
      },
    },
    (unsaved) => told.push(unsaved),
  );
  move({
    kind: "open",
    fit: "fits",
    server: { version: "1", build: "1", schema: "1", id: "1", name: "Mac" },
  });
  type(true);
  expect(told).toEqual([false]);

  move({ kind: "away", reason: "gone", since: 0, unstable: false });
  expect(told).toEqual([false, true]);

  type(false);
  type(true);
  expect(told).toEqual([false, true, false, true]);
  close();
  expect(told.at(-1)).toBe(false);
});
