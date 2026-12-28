import { describe, expect, test } from "bun:test";
import type { ModelsView } from "@nyte-ai/sdk/server";
import { applyChatEvent } from "../../src/model/chat.ts";
import { reduce } from "../../src/model/reduce.ts";
import type { State } from "../../src/model/state.ts";
import { CHAT, newState } from "./state.ts";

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

const CYCLE = { kind: "cycle-thinking" } as const;

describe("shift+tab cycles the thinking level", () => {
  const models: ModelsView = {
    connected: true,
    providers: [
      {
        id: "acme",
        name: "Acme",
        configured: true,
        sign_in: [],
        accounts: [],
        models: [
          { id: "m1", name: "M1", thinking: ["off", "low", "high"], default_thinking: "low" },
        ],
      },
    ],
    default: { model: { provider: "acme", id: "m1" } },
    listings: [],
    disabled: [],
  };
  const fresh: State = { ...newState(), models };

  test("a new chat steps from the model's default through its levels and wraps", () => {
    const first = reduce(fresh, CYCLE).state;
    const second = reduce(first, CYCLE).state;
    const third = reduce(second, CYCLE).state;

    expect([first.thinking, second.thinking, third.thinking]).toEqual(["high", "off", "low"]);
  });

  test("a created chat asks the server to change its own level", () => {
    const view = applyChatEvent(null, {
      read_through: "0",
      chat: {
        id: CHAT,
        title: "",
        held: false,
        model: { provider: "acme", id: "m1" },
        thinking: "high",
      },
      turns: [],
      runs: [],
      inbox: [],
    });
    const step = reduce({ ...fresh, chat: { ...fresh.chat, created: true, view } }, CYCLE);

    expect(step.state.thinking).toBeNull();
    expect(step.effects).toEqual([
      expect.objectContaining({
        method: "chats.update",
        params: { chat: CHAT, thinking: "off" },
      }),
    ]);
  });
});
