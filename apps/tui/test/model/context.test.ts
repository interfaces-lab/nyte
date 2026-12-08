import { expect, test } from "bun:test";
import type { ModelsView } from "@nyte-ai/sdk/server";
import { deriveScreen } from "../../src/model/screen.ts";
import type { State } from "../../src/model/state.ts";
import { answered, change, CHAT, chatEvent, fresh, play, run, turn } from "./fixture.ts";

const CATALOG: ModelsView = {
  connected: true,
  default: {},
  listings: [],
  providers: [
    {
      id: "acme",
      name: "Acme",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [{ id: "big", name: "Big", context_window: 200_000, max_tokens: 1 }],
    },
  ],
};

function chat(status: "running" | "completed"): State {
  return play(
    fresh({ created: true }),
    chatEvent(
      change({
        snapshot: true,
        head: status === "running" ? 1 : 2,
        chat: {
          id: CHAT,
          title: "Fix the build",
          held: false,
          model: { provider: "acme", id: "big" },
          context: 12_000,
        },
        runs: [run(status)],
        turns:
          status === "running" ? [turn(1, "go")] : [answered(1, "hi", { entry: 2, text: "hello" })],
      }),
    ),
  ).state;
}

function commands(state: State): readonly string[] {
  const dialog = deriveScreen(play(state, { kind: "open", dialog: "commands" }).state).dialog;

  return dialog?.kind === "list" ? dialog.items.map((item) => item.id) : [];
}

test("the footer shows how full the chat's context is, against its model's window once the catalog is read", () => {
  const going = chat("running");

  expect(deriveScreen(going).powerline.context).toBe("12k");
  expect(
    deriveScreen(play(going, { kind: "models-listed", catalog: CATALOG }).state).powerline.context,
  ).toBe("12k/200k 6%");
});

test("compact is offered for an idle chat, and runs chats.compact through the runner", () => {
  expect(commands(chat("running"))).not.toContain("compact");
  expect(commands(chat("completed"))).toContain("compact");
  expect(
    play(
      chat("completed"),
      { kind: "open", dialog: "commands" },
      { kind: "typed", text: "Compact the chat" },
      { kind: "accept" },
    ).effects,
  ).toContainEqual({ kind: "compact", chat: CHAT });
});
