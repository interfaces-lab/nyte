import type { CanvasView, ChatsStep, ChatsTurn } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ChatTranscript } from "../chat/transcript.tsx";
import { displayTranscriptParts } from "../chat/turn-parts.ts";
import { stepMessages } from "../chat/work-to-messages.ts";
import { canvasesByCall } from "./canvas-context.ts";

function drew(call: string, outcome: ChatsStep["outcome"] = "ok"): ChatsStep {
  return {
    key: `call:${call}`,
    entry: "entry_1",
    created_at: "2026-12-12T09:00:00.000Z",
    kind: "tool",
    name: "canvas_render",
    label: "canvas_render Revenue",
    tool: { kind: "render", title: "Canvas", extension: "canvas" },
    result: "entry_2",
    outcome,
  };
}

const revenue: CanvasView = {
  canvas: "cv_0a1b2c3d4e",
  call: "toolu_first",
  title: "Revenue",
  runtime: 1,
  height: 212,
  revision: 2,
};

test("a canvas shows right after the call that first drew it, and a call that replaced it shows none", () => {
  const messages = stepMessages({
    steps: [drew("toolu_first"), drew("toolu_again"), drew("toolu_broken", "error")],
    live: [],
    answer: undefined,
    run: "completed",
    canvases: canvasesByCall([revenue]),
  });

  expect(messages.map((message) => message.partKind)).toEqual(["tool", "canvas", "tool", "tool"]);
  expect(messages[1]).toMatchObject({ id: "canvas:cv_0a1b2c3d4e", state: revenue });
  expect(messages[0]).toMatchObject({
    state: { class: { kind: "custom", label: "Rendering Revenue" } },
  });
  expect(displayTranscriptParts(messages).map((part) => part.kind)).toEqual([
    "step",
    "part",
    "step",
  ]);
});

test("a chat whose canvases haven't arrived shows its calls alone", () => {
  const messages = stepMessages({
    steps: [drew("toolu_first")],
    live: [],
    answer: undefined,
    run: "running",
  });

  expect(messages.map((message) => message.partKind)).toEqual(["tool"]);
});

test("the transcript holds a canvas's place at its height while its code is read", () => {
  const turn: ChatsTurn = {
    id: "turn_1",
    run: "run_1",
    created_at: "2026-12-12T09:00:00.000Z",
    sequence: "1",
    text: "Chart the revenue",
    work: { steps: 1, calls: 1, failed: 0 },
  };
  const transcript = (canvases?: readonly CanvasView[]) =>
    renderToStaticMarkup(
      <ChatTranscript
        turns={[turn]}
        runs={[{ id: "run_1", status: "completed", created_at: turn.created_at }]}
        work={new Map([[turn.id, { status: "ready", data: { steps: [drew("toolu_first")] } }]])}
        scope={{
          chatId: "chat_1",
          readEntry: () => Promise.reject(new Error("unread")),
          ...(canvases === undefined
            ? {}
            : {
                canvases: {
                  chat: "chat_1",
                  byCall: canvasesByCall(canvases),
                  read: () => new Promise(() => undefined),
                },
              }),
        }}
      />,
    );

  expect(transcript([revenue])).toMatch(/Rendering Revenue[\s\S]*height:212px/u);
  expect(transcript()).not.toContain("height:212px");
});
