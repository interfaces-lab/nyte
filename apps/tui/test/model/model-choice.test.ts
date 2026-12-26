import { expect, test } from "bun:test";
import { reduce } from "../../src/model/reduce.ts";
import { newState } from "./state.ts";

const state = newState({ model: { provider: "acme", id: "m1" }, thinking: "high" });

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
