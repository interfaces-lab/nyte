import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import WebSocket from "ws";
import { first } from "../src/server/client.ts";
import { DATA_PATH, TERMINAL_SUBPROTOCOL, TerminalLane } from "../src/server/terminal.ts";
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

async function follow(
  terminal: string,
  resume: { readonly epoch: number; readonly after: number },
  step: (frames: readonly TerminalFrame[], lane: TerminalLane) => boolean,
  asked: { readonly stream_history?: boolean } = {},
): Promise<{ readonly frames: readonly TerminalFrame[]; readonly lane: TerminalLane }> {
  const ticket = await rig.server.call("terminals.connect", asked);
  const frames: TerminalFrame[] = [];
  const done = Promise.withResolvers<{ frames: TerminalFrame[]; lane: TerminalLane }>();
  const lane: TerminalLane = new TerminalLane(
    open(),
    { ticket: ticket.ticket, terminal, client: "sdk-test", name: "Vitest", resume },
    (frame) => {
      frames.push(
        frame.type === "data" || frame.type === "history"
          ? { ...frame, bytes: frame.bytes.slice() }
          : frame,
      );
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

test("a lane that streams history starts with the screen and sends the scrollback behind it", async () => {
  const id = `term_${crypto.randomUUID()}`;
  await rig.server.call("terminals.start", {
    id,
    folder: mkdtempSync(join(tmpdir(), "nyte-lane-")),
    command: "seq 1 30000; cat",
    columns: 80,
    rows: 24,
  });
  await follow(id, { epoch: await readEpoch(id), after: 0 }, (seen) =>
    seen.some((frame) => frame.type === "data" && Buffer.from(frame.bytes).includes("30000")),
  ).then(({ lane }) => lane.close());

  const { frames, lane } = await follow(
    id,
    { epoch: 0, after: -1 },
    (seen) => {
      const screen = seen[0];
      const sent = seen.reduce(
        (total, frame) => total + (frame.type === "history" ? frame.bytes.length : 0),
        0,
      );

      return screen?.type === "snapshot" && screen.snapshot.length + sent === screen.size;
    },
    { stream_history: true },
  );
  lane.close();

  const screen = frames[0];
  if (screen?.type !== "snapshot") throw new Error("the lane began without a snapshot");
  expect(screen.snapshot.length).toBeLessThan(screen.size / 2);
  const whole = Buffer.concat([
    screen.snapshot,
    ...frames.flatMap((frame) => (frame.type === "history" ? [frame.bytes] : [])),
  ]);
  expect(whole.subarray(0, 8).toString()).toBe("GHOSTSNP");
  expect(whole.length).toBe(screen.size);
  await rig.server.call("terminals.stop", { id });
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

test("a fresh lane that takes over starts with the screen and closes the old one once it owns the size", async () => {
  const id = `term_${crypto.randomUUID()}`;
  await rig.server.call("terminals.start", {
    id,
    folder: mkdtempSync(join(tmpdir(), "nyte-lane-")),
    command: "cat",
    columns: 80,
    rows: 24,
  });

  const events: string[] = [];
  const oldEnded = Promise.withResolvers<void>();
  const owned = Promise.withResolvers<void>();
  const oldTicket = await rig.server.call("terminals.connect", {});
  const old: TerminalLane = new TerminalLane(
    open(),
    { ticket: oldTicket.ticket, terminal: id, client: "sdk-test", name: "Vitest" },
    (frame) => {
      if (frame.type === "snapshot") old.want(52, 21, "take");
      if (frame.type === "size" && frame.answer) owned.resolve();
    },
    () => {
      events.push("old closed");
      oldEnded.resolve();
    },
  );
  await owned.promise;

  const ticket = await rig.server.call("terminals.connect", {});
  const answered = Promise.withResolvers<void>();
  const frames: TerminalFrame[] = [];
  const fresh: TerminalLane = new TerminalLane(
    open(),
    { ticket: ticket.ticket, terminal: id, client: "sdk-test", name: "Vitest" },
    (frame) => {
      frames.push(frame);
      if (frame.type === "snapshot") fresh.want(52, 21, "request");
      if (frame.type === "size") events.push(frame.answer ? "answer" : "size");
      if (frame.type === "size" && frame.answer) answered.resolve();
    },
    () => undefined,
  );
  fresh.takeOver(old);

  await answered.promise;
  await oldEnded.promise;
  expect(frames[0]?.type).toBe("snapshot");
  expect(events.slice(0, events.indexOf("old closed") + 1)).toEqual([
    "size",
    "answer",
    "old closed",
  ]);
  expect(frames.filter((frame) => frame.type === "size")).toEqual([
    expect.objectContaining({ columns: 52, rows: 21, yours: true }),
    expect.objectContaining({ columns: 52, rows: 21, yours: true, answer: true }),
  ]);
  const listed = await first(rig.server, "terminals.watch", {});
  expect(listed.terminals.find((terminal) => terminal.id === id)).toMatchObject({
    columns: 52,
    rows: 21,
  });
  fresh.close();
  await rig.server.call("terminals.stop", { id });
});
