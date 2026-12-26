import type { Connection } from "@nyte-ai/sdk/connect";
import type { DebugStop } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import type { DebugProgramState } from "./debug-program.ts";
import type { Debugger } from "./debugger.ts";
import { sendStop } from "./window-debug.ts";

const STOP: DebugStop = {
  number: 1,
  reason: "breakpoint",
  path: "a.go",
  line: 3,
  thread: 1,
  frames: [{ index: 0, function: "main.main", path: "a.go", line: 3 }],
  locals: [],
};

const STATE: DebugProgramState = {
  session: {
    id: "abc",
    status: "stopped",
    adapter: "dlv",
    kind: "test",
    target: ".",
    folder: "/repo",
  },
  stop: STOP,
  moving: false,
  away: false,
  lines: [],
  chosen: { thread: 1, frame: 0 },
  framesMore: 0,
  threadsMore: 0,
  threadsOpen: false,
  variables: { kind: "listed", variables: [{ name: "i", value: "1" }], cut: 0 },
  watched: new Map(),
  insides: new Map(),
  expanded: new Set(),
  stopped: true,
};

async function sent(after: Partial<DebugProgramState>, left = false): Promise<readonly string[]> {
  const texts: string[] = [];
  const listed = Promise.withResolvers<void>();
  let state = STATE;
  const program = { get: () => state, listed: () => listed.promise };
  let shown = { program };
  const debug = {
    get: () => ({ shown, changed: [] }),
    sentStop: () => undefined,
  };
  const connection = {
    call: (_method: string, params: { readonly text: string }) => {
      texts.push(params.text);

      return Promise.resolve();
    },
  };
  const send = sendStop(
    {
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one call a send makes
      connection: connection as unknown as Connection,
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- what a send asks of the debugger
      debug: debug as unknown as Debugger,
      folder: "/repo",
      chat: {
        dock: { open: true, shows: { kind: "chat", chat: "chat_1" } },
        show: () => undefined,
      },
    },
    STOP,
  );

  state = { ...state, ...after };
  if (left) shown = { program: { ...program } };
  listed.resolve();
  await send;

  return texts;
}

test("a stop is sent with its own variables, or not at all", async () => {
  expect(await sent({})).toHaveLength(1);
  await expect(sent({ stop: { ...STOP, number: 2, line: 9 } })).rejects.toThrow("Nothing was sent");
  await expect(sent({ chosen: { thread: 2, frame: 0 } })).rejects.toThrow("Nothing was sent");
  await expect(sent({}, true)).rejects.toThrow("Nothing was sent");
});
