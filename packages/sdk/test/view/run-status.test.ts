import { expect, test } from "vitest";
import type { Connection } from "../../src/connect/index.ts";
import type { ChatsRunView } from "../../src/server/client.ts";
import {
  heldSince,
  releaseWithdrawn,
  retryLabel,
  runSpan,
  runTaskState,
  secondsUntil,
  stopControl,
  stopRun,
  stopParams,
  takenBack,
} from "../../src/view/run-status.ts";

const run = (extra: Partial<ChatsRunView>): ChatsRunView => ({
  id: "run_a",
  created_at: "2026-12-11T16:58:00.000Z",
  ...extra,
});

test("a going run waits on the owner first, then waits out a retry, else works", () => {
  expect(runTaskState(run({ status: "running", waiting: { on: "owner" } }))).toBe("waiting");
  expect(
    runTaskState(run({ status: "running", retry: { attempt: 1, until: "", reason: "529" } })),
  ).toBe("retrying");
  expect(runTaskState(run({ status: "running", waiting: { on: "subagent" } }))).toBe("working");
  expect(runTaskState(run({ status: "queued" }))).toBe("working");
});

test("a queue held by a failure says which, and one held otherwise leaves it to the client", () => {
  const after = (failure: ChatsRunView["failure"], held = true): string | undefined =>
    heldSince({
      chat: { held },
      runs: [run({ status: "completed" }), run({ status: "failed", failure })],
    });

  expect(after("quota")).toBe("Held since the quota ran out");
  expect(after("auth")).toBe("Held since the sign-in was refused");
  expect(after("context_window")).toBe("Held since the chat got too long for the model");
  expect(after("network")).toBeUndefined();
  expect(after("quota", false)).toBeUndefined();
  expect(heldSince({ chat: { held: true }, runs: [run({ status: "completed" })] })).toBeUndefined();
});

test("an ended run is failed or done, and a stop reads as done", () => {
  expect(runTaskState(run({ status: "failed" }))).toBe("failed");
  expect(runTaskState(run({ status: "stopped" }))).toBe("done");
  expect(runTaskState(run({ status: "completed" }))).toBe("done");
  expect(runTaskState(undefined)).toBe("done");
});

test("a run's span ends only once it has", () => {
  const start = Date.parse("2026-12-11T16:58:00.000Z");

  expect(runSpan(run({}))).toEqual({ startedAt: start, endedAt: undefined });
  expect(runSpan(run({ ended_at: "2026-12-11T17:00:05.000Z" }))).toEqual({
    startedAt: start,
    endedAt: start + 125_000,
  });
});

test("a retry counts whole seconds down to the next attempt, then says it retries", () => {
  const now = Date.parse("2026-12-11T16:58:00.000Z");

  expect(secondsUntil("2026-12-11T16:58:11.200Z", now)).toBe(12);
  expect(secondsUntil("2026-12-11T16:57:00.000Z", now)).toBe(0);
  expect(secondsUntil("not a time", now)).toBe(0);
  expect(retryLabel({ attempt: 2 }, 12)).toBe("Retrying in 12 s · attempt 3");
  expect(retryLabel({ attempt: 2 }, 0)).toBe("Retrying…");
});

test("Stop asks a going run to stop, then waits while it stops", () => {
  expect(stopControl(run({ status: "running" }), undefined)).toBe("stop");
  expect(stopControl(run({ status: "running" }), "stop")).toBe("stopping");
  expect(stopControl(run({ status: "stopping" }), undefined)).toBe("stopping");
});

test("a run still stopping after 10 seconds reads unresponsive, and the next Stop forces it", () => {
  expect(stopControl(run({ status: "unresponsive" }), "stop")).toBe("force");
  expect(stopControl(run({ status: "unresponsive" }), undefined)).toBe("force");
  expect(stopParams("chat_a", run({ status: "unresponsive" }))).toEqual({
    chat: "chat_a",
    run: "run_a",
    force: true,
  });
});

test("a forced stop waits for the server to answer", () => {
  expect(stopControl(run({ status: "unresponsive" }), "force")).toBe("stopping");
});

test("what a Stop took back joins the messages oldest first, with every file, and nothing means nothing", () => {
  const note = { path: "/tmp/note.txt", name: "note.txt", mime: "text/plain", size: 4 };

  expect(
    takenBack([
      { id: "entry_a", text: "first", files: [note] },
      { id: "entry_b", text: "" },
      { id: "entry_c", text: "also" },
    ]),
  ).toEqual({ text: "first\n\nalso", files: [note] });
  expect(takenBack([])).toBeUndefined();
});

test("a stop leaves its messages with the chat until they are released, where the server can", async () => {
  const calls: unknown[] = [];
  const withdrawn = [{ id: "entry_a", text: "Look" }] as const;
  const server = (keeps: boolean) => {
    const stub = {
      supports: () => keeps,
      call: async (method: string, params: unknown) => {
        calls.push([method, params]);

        return { withdrawn };
      },
    };

    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls a stop makes
    return stub as unknown as Connection;
  };

  for (const keeps of [true, false]) {
    const connection = server(keeps);

    releaseWithdrawn(connection, "chat_a", await stopRun(connection, "chat_a", run({})));
  }

  expect(calls).toEqual([
    ["runs.stop", { chat: "chat_a", run: "run_a", keep: true }],
    ["inbox.release", { chat: "chat_a", items: ["entry_a"] }],
    ["runs.stop", { chat: "chat_a", run: "run_a" }],
  ]);
});
