import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import WebSocket from "ws";
import { first } from "../src/server/client.ts";
import {
  DATA_PATH,
  decodeFrame,
  encodeHello,
  encodeSize,
  TERMINAL_SUBPROTOCOL,
  TerminalLane,
} from "../src/server/terminal.ts";
import type { LaneSocket, TerminalFrame } from "../src/server/terminal.ts";
import { SERVER_START_MS, startServer } from "../src/server/testing.ts";
import type { TestServer } from "../src/server/testing.ts";

let rig: TestServer;

beforeAll(async () => {
  rig = await startServer();
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
});

function open(): LaneSocket {
  return new WebSocket(`ws+unix://${rig.socket}:${DATA_PATH}`, TERMINAL_SUBPROTOCOL);
}

// WARNING: the lane stays attached until the caller closes it; a closed owner hands the size back.
async function follow(
  terminal: string,
  resume: { readonly epoch: number; readonly after: number },
  step: (frames: readonly TerminalFrame[], lane: TerminalLane) => boolean,
): Promise<{ readonly frames: readonly TerminalFrame[]; readonly lane: TerminalLane }> {
  const ticket = await rig.server.call("terminals.connect", {});
  const frames: TerminalFrame[] = [];
  const done = Promise.withResolvers<{ frames: TerminalFrame[]; lane: TerminalLane }>();
  const lane: TerminalLane = new TerminalLane(
    open(),
    { ticket: ticket.ticket, terminal, client: "sdk-test", name: "Vitest", resume },
    (frame) => {
      frames.push(frame.type === "data" ? { ...frame, bytes: frame.bytes.slice() } : frame);
      if (step(frames, lane)) done.resolve({ frames, lane });
    },
    (reason) => {
      if (reason instanceof Error) done.reject(reason);
      else done.resolve({ frames, lane });
    },
  );

  return done.promise;
}

async function readEpoch(id: string): Promise<number> {
  const listed = await first(rig.server, "terminals.watch", {});

  return listed.terminals.find((terminal) => terminal.id === id)?.epoch ?? 0;
}

test("the lane carries raw bytes from the first one and ends with the exit code", async () => {
  const id = `term_${crypto.randomUUID()}`;
  await rig.server.call("terminals.start", {
    id,
    folder: mkdtempSync(join(tmpdir(), "nyte-lane-")),
    command: String.raw`printf '\377ok\303'; exit 7`,
    columns: 80,
    rows: 24,
  });

  const { frames, lane } = await follow(id, { epoch: await readEpoch(id), after: 0 }, (seen) =>
    seen.some((frame) => frame.type === "exit"),
  );
  lane.close();

  expect(frames.some((frame) => frame.type === "snapshot")).toBe(false);
  const printed = Buffer.concat(
    frames.flatMap((frame) => (frame.type === "data" ? [frame.bytes] : [])),
  );
  expect([...printed]).toEqual([0xff, 0x6f, 0x6b, 0xc3]);
  expect(frames.at(-1)).toMatchObject({ type: "exit", code: 7 });
});

test("a fresh lane starts with the screen, and a take is answered with who owns the size", async () => {
  const id = `term_${crypto.randomUUID()}`;
  await rig.server.call("terminals.start", {
    id,
    folder: mkdtempSync(join(tmpdir(), "nyte-lane-")),
    command: "cat",
    columns: 80,
    rows: 24,
  });

  let wanted = false;
  const { frames, lane } = await follow(id, { epoch: 0, after: -1 }, (seen, attached) => {
    if (!wanted && seen.some((frame) => frame.type === "size")) {
      wanted = true;
      attached.want(52, 21, "take");
    }

    return seen.some((frame) => frame.type === "size" && frame.answer);
  });

  expect(frames[0]?.type).toBe("snapshot");
  expect(frames[1]).toMatchObject({
    type: "size",
    columns: 80,
    rows: 24,
    yours: false,
    answer: false,
  });
  expect(frames.find((frame) => frame.type === "size" && frame.answer)).toMatchObject({
    columns: 52,
    rows: 21,
    yours: true,
    name: "Vitest",
  });
  const listed = await first(rig.server, "terminals.watch", {});
  expect(listed.terminals.find((terminal) => terminal.id === id)).toMatchObject({
    columns: 52,
    rows: 21,
  });
  lane.close();
  await rig.server.call("terminals.stop", { id });
});

test("frames decode as the server lays them out", () => {
  expect(decodeFrame(encodeSize(52, 21, "give").map((b, i) => (i === 5 ? 3 : b)))).toEqual({
    type: "size",
    columns: 52,
    rows: 21,
    yours: true,
    answer: true,
    name: "",
  });
  const hello = encodeHello({
    ticket: "AAAAAAAAAAAAAAAAAAAAAA",
    terminal: "term_x",
    client: "c",
    name: "",
  });
  expect(hello.length).toBe(1 + 16 + 16 + 1 + 1 + 1 + "term_x".length);
});
