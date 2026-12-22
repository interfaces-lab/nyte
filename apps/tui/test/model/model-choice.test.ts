import { expect, test } from "bun:test";
import { reduce } from "../../src/model/reduce.ts";
import { initialState } from "../../src/model/state.ts";

const state = initialState({
  cwd: "/work",
  chat: "chat_00000000-0000-7000-8000-000000000001",
  created: false,
  resumeLatest: false,
  model: { provider: "acme", id: "m1" },
  thinking: "high",
  browser: "host",
  host: null,
});

const defaults = (created: boolean) =>
  reduce(
    { ...state, folderResolved: true, draft: "make it", chat: { ...state.chat, created } },
    { kind: "submit", delivery: "steer" },
  ).effects.filter((effect) => effect.kind === "call" && effect.method === "models.set_default");

test("starting a chat makes its model the server's default, and a later message doesn't", () => {
  expect(defaults(false)).toEqual([
    expect.objectContaining({
      params: { model: { provider: "acme", id: "m1" }, thinking: "high" },
    }),
  ]);
  expect(defaults(true)).toEqual([]);
});
