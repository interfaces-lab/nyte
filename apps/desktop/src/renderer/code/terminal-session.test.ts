import type { Connection } from "@nyte-ai/sdk/connect";
import { expect, test } from "vitest";
import { endedWithServer } from "../terminal/holds-terminal.ts";
import { exitMessage } from "./terminal-session.tsx";

test("a shell's end says whether it exited, was killed, or went with its server", () => {
  expect([0, 3, -1, null].map((code) => exitMessage(code))).toEqual([
    "Shell exited",
    "Shell exited with code 3",
    "Shell was ended by a signal",
    "The Nyte server restarted, which ended this shell.",
  ]);
});

test("only an exit without a code went with the server", async () => {
  const terminal = { folder: "/repo", columns: 80, rows: 24, pid: 1, started_at: 1, epoch: 1 };
  const stub = {
    async *watch() {
      yield await Promise.resolve({
        cursor: 1,
        terminals: [
          { ...terminal, id: "term_live" },
          { ...terminal, id: "term_exited", exit: { code: 0 } },
          { ...terminal, id: "term_lost", exit: {} },
        ],
      });
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one watch the check makes
  const connection = stub as unknown as Connection;
  const ended = (id: string): Promise<boolean> =>
    endedWithServer(connection, id, new AbortController().signal);

  expect(await ended("term_live")).toBe(false);
  expect(await ended("term_exited")).toBe(false);
  expect(await ended("term_lost")).toBe(true);
});
