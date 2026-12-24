import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "@nyte-ai/sdk/server";
import type { ChatsEntry, Events, Server, StoreModel } from "@nyte-ai/sdk/server";
import { openTurn, userEntriesForTurn } from "../src/turn.ts";

const input: ChatsEntry = {
  id: "entry_1",
  number: 1,
  run: "run_1",
  created_at: "",
  message: { role: "user", parts: [{ type: "text", text: "hi" }] },
};

const claimed: Events<"runs.claim"> & { readonly model: StoreModel } = {
  run: { id: "run_1", chat: "chat_1", input: input.id, status: "running", created_at: "" },
  chat: { id: "chat_1", title: "", head: input.id, held: false, created_at: "", updated_at: "" },
  history: [input],
  model: { provider: "scripted", id: "scripted" },
};

interface Sent {
  readonly method: string;
  readonly params: object;
  answer(): void;
}

function recorded(): { readonly server: Server; readonly sent: Sent[] } {
  const sent: Sent[] = [];
  const receivers: ((event: { readonly data: unknown }) => void)[] = [];

  const server = connect({
    readyState: 1,
    close() {},
    addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
      if (type === "message") receivers.push(listener);
    },
    send(data) {
      const text = typeof data === "string" ? data : new TextDecoder().decode(data);
      const frame: { id: string; method: string; params: object } = JSON.parse(text);
      const number = sent.length + 2;
      const entry = { ...input, id: `entry_${number}`, number };
      const result = frame.method === "runs.take" ? { entries: [] } : { entry };

      sent.push({
        method: frame.method,
        params: frame.params,
        answer() {
          const data = JSON.stringify({ type: "response", id: frame.id, result });

          for (const receive of receivers) receive({ data });
        },
      });
    },
  });

  return { server, sent };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("progress on one item goes out as one batch", async () => {
  const { server, sent } = recorded();
  const { turn } = openTurn(server, claimed, new AbortController().signal);

  turn.progress("text_1", "text", "one");
  turn.progress("text_1", "text", " two");
  turn.progress("thinking_1", "thinking", "hm");
  expect(sent).toEqual([]);

  await vi.advanceTimersByTimeAsync(40);

  expect(sent.map((call) => call.params)).toEqual([
    { run: "run_1", item: "text_1", kind: "text", text: "one two" },
  ]);

  sent[0]?.answer();
  await vi.advanceTimersByTimeAsync(0);

  expect(sent[1]?.params).toEqual({
    run: "run_1",
    item: "thinking_1",
    kind: "thinking",
    text: "hm",
  });
});

test("an entry waits for the progress on the wire, and drops what wasn't sent", async () => {
  const { server, sent } = recorded();
  const { turn } = openTurn(server, claimed, new AbortController().signal);

  turn.progress("text_1", "text", "one");
  await vi.advanceTimersByTimeAsync(40);
  turn.progress("text_1", "text", " two");

  const appended = turn.append([{ type: "text", text: "one two" }]);

  await vi.advanceTimersByTimeAsync(100);
  expect(sent.map((call) => call.method)).toEqual(["runs.progress"]);

  sent[0]?.answer();
  await vi.advanceTimersByTimeAsync(100);
  expect(sent.map((call) => call.method)).toEqual(["runs.progress", "runs.append"]);

  sent[1]?.answer();
  await expect(appended).resolves.toMatchObject({ id: "entry_3" });
});

test("take reads from the latest entry the turn has seen", async () => {
  const { server, sent } = recorded();
  const { turn } = openTurn(server, claimed, new AbortController().signal);

  const first = turn.take();

  await vi.advanceTimersByTimeAsync(0);
  sent[0]?.answer();
  await first;

  const appended = turn.append([{ type: "text", text: "hi" }]);

  await vi.advanceTimersByTimeAsync(0);
  sent[1]?.answer();
  await appended;

  void turn.take();
  await vi.advanceTimersByTimeAsync(0);

  expect(sent.map((call) => call.params)).toMatchObject([
    { after: "entry_1" },
    { run: "run_1" },
    { after: "entry_3" },
  ]);
});

test("messages that landed together are all the run's own, and what came before isn't", () => {
  const entry = (number: number, run: ChatsEntry["run"]): ChatsEntry => ({
    ...input,
    id: `entry_${number}`,
    number,
    run,
  });
  const history = [entry(1, "run_1"), entry(2, "run_2"), entry(3, "run_2")];
  const run = { ...claimed.run, id: "run_2", input: "entry_3" } as const;
  const { signal } = new AbortController();
  const { turn } = openTurn(recorded().server, { ...claimed, run, history }, signal);

  expect(userEntriesForTurn(turn)).toEqual(history.slice(1));
});
