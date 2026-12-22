import { expect, test } from "bun:test";
import type { Result } from "@nyte-ai/sdk/server";
import { reduce } from "../../src/model/reduce.ts";
import { initialState } from "../../src/model/state.ts";

const state = initialState({
  cwd: "/work",
  chat: "chat_00000000-0000-7000-8000-000000000001",
  created: true,
  resumeLatest: false,
  model: null,
  thinking: null,
  browser: "host",
  host: null,
});

function noticeAfter(result: Result<"models.refresh">): string | undefined {
  return reduce(state, {
    kind: "replied",
    method: "models.refresh",
    params: {},
    reply: null,
    result,
  }).state.notice?.text;
}

const model = (provider: string, name: string) => ({ provider, id: name, name });

test("a catalog refresh says which models it added and removed, each name once", () => {
  expect(noticeAfter({ added: [], removed: [] })).toBe("No models were added or removed.");
  expect(
    noticeAfter({
      added: [
        model("anthropic", "Claude Opus 5.6"),
        model("openrouter", "Claude Opus 5.6"),
        model("anthropic", "Claude Sonnet 5.6"),
      ],
      removed: [model("anthropic", "Claude Opus 4.1")],
    }),
  ).toBe("Added Claude Opus 5.6 and Claude Sonnet 5.6. Removed Claude Opus 4.1.");
  expect(
    noticeAfter({
      added: ["A", "B", "C", "D", "E"].map((name) => model("acme", name)),
      removed: [],
    }),
  ).toBe("Added A, B, C, and 2 more.");
});
