import type { ChatsTurn } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import { loadedPrompts, readPrompts } from "../../src/view/prompt-history.ts";
import type { PromptReader } from "../../src/view/prompt-history.ts";

let sequence = 0;

function turn(
  text: string,
  run: string,
  extra: Pick<ChatsTurn, "from" | "answers" | "clipped"> = {},
): ChatsTurn {
  sequence += 1;

  return {
    id: `entry_${text.replaceAll(" ", "_")}`,
    run: `run_${run}`,
    created_at: "2026-01-01T00:00:00Z",
    sequence: String(sequence),
    text,
    work: {},
    steps: [],
    ...extra,
  };
}

const NO_READS: PromptReader = {
  page: () => Promise.reject(new Error("no page to read")),
  whole: () => Promise.reject(new Error("no entry to read")),
};

test("the history holds the chat's last ten prompts the user wrote, newest first", () => {
  const prompts = Array.from({ length: 12 }, (_, index) =>
    turn(`prompt ${String(index)}`, String(index)),
  );

  const turns = [
    ...prompts,
    turn("from a side chat", "side", { from: "chat_side" }),
    turn("a late answer", "late", { answers: { question: "Which branch?" } }),
  ];

  expect(loadedPrompts({ turns }).prompts).toEqual(
    Array.from({ length: 10 }, (_, index) => `prompt ${String(11 - index)}`),
  );
});

test("recall leaves steers out, in loaded turns and in turns read from the server", async () => {
  const older = turn("older", "a");
  const page = [older, turn("steer in older", "a")];
  const first = turn("first", "b");
  const loaded = [
    first,
    turn("steer in first", "b"),
    turn("second", "c"),
    turn("steer in second", "c"),
  ];

  const history = loadedPrompts({ turns: loaded, earlier: first.id });

  expect(history.prompts).toEqual(["second"]);

  const reader: PromptReader = {
    ...NO_READS,
    page: async (before) => {
      expect(before).toBe(first.id);

      return { turns: page };
    },
  };

  expect((await readPrompts(reader, history, 3)).prompts).toEqual(["second", "first", "older"]);
});

test("a clipped prompt is read whole before it is recalled", async () => {
  const long = turn("long", "a", { clipped: 9000 });
  const history = loadedPrompts({ turns: [long, turn("short", "b")] });

  expect(history.prompts).toEqual(["short"]);

  const reader: PromptReader = {
    ...NO_READS,
    whole: async (entry) => (entry === long.id ? "long and whole" : "wrong entry"),
  };

  expect((await readPrompts(reader, history, 2)).prompts).toEqual(["short", "long and whole"]);
});
