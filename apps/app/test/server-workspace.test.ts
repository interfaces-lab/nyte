import { afterAll, beforeAll, expect, it } from "vitest";
import { makeRepo, SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestRepo, TestServer } from "@nyte-ai/sdk/server/testing";

let running: TestServer;
let repo: TestRepo;

beforeAll(async () => {
  running = await startServer();
  repo = makeRepo();
  repo.write("notes.md", "one\n");
}, SERVER_START_MS);

afterAll(() => running.stop());

it("reads a terminal's output and its exit through the typed calls", async () => {
  const id = `term_${crypto.randomUUID()}`;

  await running.server.call("terminals.start", {
    id,
    folder: repo.dir,
    command: "cat notes.md",
    columns: 80,
    rows: 24,
  });

  const { terminals } = await running.server.call("terminals.list", {});
  const epoch = terminals.find((terminal) => terminal.id === id)?.epoch;

  if (epoch === undefined) throw new Error(`terminal ${id} isn't listed`);

  let printed = "";

  for await (const output of running.server.watch("terminals.attach", { id, after: 0, epoch })) {
    printed += output.data;
  }

  expect(printed).toBe("one\r\n");

  for await (const event of running.server.watch("terminals.watch", {})) {
    const exit = event.terminals.find((terminal) => terminal.id === id)?.exit;

    if (exit === undefined) continue;
    expect(exit.code).toBe(0);

    break;
  }
});

it("shares a document's unsaved text, and a follower of the file hears of the save", async () => {
  const address = { folder: repo.dir, path: "notes.md" };
  const stop = new AbortController();
  const watched = { signal: stop.signal };
  const revisions = running.server
    .watch("documents.open", address, watched)
    [Symbol.asyncIterator]();
  const disk = running.server.watch("files.follow", address, watched)[Symbol.asyncIterator]();

  const opened = await revisions.next();
  const first = await disk.next();

  if (opened.done === true || first.done === true) throw new Error("a stream ended");
  expect(opened.value).toMatchObject({ snapshot: true, text: "one\n" });
  expect(first.value.text).toBe("one\n");

  const { version } = await running.server.call("documents.change", {
    ...address,
    version: opened.value.version,
    origin: "test",
    changes: [
      { range: { start: { line: 0, character: 3 }, end: { line: 0, character: 3 } }, text: "!" },
    ],
  });

  const changed = await revisions.next();

  expect(changed.value).toMatchObject({ version, origin: "test", dirty: true });

  await running.server.call("documents.save", address);

  for (;;) {
    const content = await disk.next();

    if (content.done === true) throw new Error("files.follow ended");

    if (content.value.text === "one!\n") break;
  }

  stop.abort();
});
