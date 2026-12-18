// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import { afterEach, beforeEach, expect, test } from "vitest";
import { expectCollected } from "../../../test/collectable.ts";
import { trackResources } from "../../../test/resource-balance.ts";
import type { ResourceBalance } from "../../../test/resource-balance.ts";
import type { TerminalHost } from "./terminal-host.ts";
import {
  attachTerminalOutput,
  getTerminal,
  resetTerminalStore,
  terminalActions,
} from "./terminal-store.ts";
import type { TerminalOutput } from "./terminal-store.ts";

interface Lane {
  closed: boolean;
}

function fakeHost(lanes: Lane[], opened: () => void): TerminalHost {
  return {
    name: "Mac",
    open: () => {
      const lane: Lane = { closed: false };
      const closers: ((event: { readonly code?: number; readonly data: unknown }) => void)[] = [];

      function addEventListener(type: "open", listener: () => void): void;
      function addEventListener(
        type: "close",
        listener: (event: { readonly code?: number }) => void,
      ): void;
      function addEventListener(
        type: "message",
        listener: (event: { readonly data: unknown }) => void,
      ): void;
      function addEventListener(
        type: string,
        listener: (event: { readonly code?: number; readonly data: unknown }) => void,
      ): void {
        if (type === "close") closers.push(listener);
      }

      const socket: LaneSocket = {
        binaryType: "arraybuffer",
        send: () => undefined,
        close: () => {
          if (lane.closed) return;
          lane.closed = true;
          for (const closer of closers) closer({ code: 1000, data: undefined });
        },
        addEventListener,
      };

      lanes.push(lane);
      opened();

      return socket;
    },
    connection: {
      call: async (method: string) =>
        method === "terminals.connect"
          ? { ticket: "AAAAAAAAAAAAAAAAAAAAAA", expires: "" }
          : { cursor: "c" },
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub: the store makes no watches for a shell.
      watch: async function* () {
        yield* [];
      } as unknown as TerminalHost["connection"]["watch"],
    },
  };
}

function output(): TerminalOutput {
  const chunks: Uint8Array[] = [];

  return {
    restore: () => undefined,
    write: (data) => void chunks.push(data),
    size: () => undefined,
    update: () => undefined,
    visible: () => true,
    dispose: () => undefined,
  };
}

let balance: ResourceBalance;
let opened = 0;

beforeEach(() => {
  balance = trackResources();
});

afterEach(() => {
  balance.restore();
  resetTerminalStore();
});

async function openAndClose(
  host: TerminalHost,
  laneOpened: () => Promise<void>,
): Promise<WeakRef<object>> {
  opened += 1;
  const id = `tab-leak-${String(opened)}`;
  const terminal = `term_0000000${String(opened)}-0000-4000-8000-000000000000`;
  const shown = output();

  const lane = laneOpened();

  await terminalActions.open({ id, host, terminal, folder: "/repo" });
  attachTerminalOutput(id, shown);
  await lane;
  await terminalActions.close(id);
  expect(getTerminal(id)).toBeUndefined();

  return new WeakRef(shown);
}

test("a shell that closes ends its lane, keeps no timer and lets its screen go", async () => {
  const lanes: Lane[] = [];
  let next = Promise.withResolvers<void>();
  const host = fakeHost(lanes, () => next.resolve());
  const laneOpened = (): Promise<void> => {
    next = Promise.withResolvers<void>();

    return next.promise;
  };
  const refs: Record<string, WeakRef<object>> = {};

  await openAndClose(host, laneOpened);
  balance.rebase();
  for (let index = 0; index < 3; index += 1) {
    refs[`screen ${String(index)}`] = await openAndClose(host, laneOpened);
  }

  expect(lanes.map((lane) => lane.closed)).toEqual([true, true, true, true]);
  balance.expectBalanced();
  await expectCollected(refs);
});
