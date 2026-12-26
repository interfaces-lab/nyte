import type { CanvasView, ChatsStep, ChatsTurn } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ChatTranscript } from "../chat/transcript.tsx";
import { turnGroups, turnParts } from "@nyte-ai/sdk/view";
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
  version: 1,
  latest: 1,
};

test("a canvas shows right after the call that first drew it, and a call that replaced it shows none", () => {
  const parts = turnParts({
    steps: [drew("toolu_first"), drew("toolu_again"), drew("toolu_broken", "error")],
    live: [],
    answer: undefined,
    run: "completed",
    canvases: canvasesByCall([revenue]),
  });

  expect(parts.map((part) => part.kind)).toEqual(["tool", "canvas", "tool", "tool"]);
  expect(parts[1]).toMatchObject({ id: "canvas:cv_0a1b2c3d4e:1", canvas: revenue });
  expect(parts[0]).toMatchObject({ class: { kind: "custom", name: "Canvas", detail: "Revenue" } });
  expect(turnGroups(parts).map((group) => group.kind)).toEqual(["step", "part", "step"]);
});

test("the transcript holds a canvas's place at its height while its code is read", () => {
  const turn: ChatsTurn = {
    id: "turn_1",
    run: "run_1",
    created_at: "2026-12-12T09:00:00.000Z",
    sequence: "1",
    text: "Chart the revenue",
    work: { steps: 1, calls: 1, failed: 0 },
    steps: [drew("toolu_first")],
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
                  save: () => undefined,
                },
              }),
        }}
      />,
    );

  expect(transcript([revenue])).toMatch(/Revenue[\s\S]*height:212px/u);
  expect(transcript()).not.toContain("height:212px");
});

test("a canvas gives way only to a newer version that is on the path shown", () => {
  const first = { ...revenue, latest: 2 };
  const second = { ...revenue, call: "toolu_again", version: 2, latest: 2, title: "Revenue" };
  const byCall = canvasesByCall([first, second]);
  const shown = (...calls: readonly string[]): string => {
    const steps = calls.map((call) => drew(call));
    const turn: ChatsTurn = {
      id: "turn_1",
      run: "run_1",
      created_at: "2026-12-12T09:00:00.000Z",
      sequence: "1",
      text: "Chart the revenue",
      work: { steps: 1 },
      steps,
    };

    return renderToStaticMarkup(
      <ChatTranscript
        turns={[turn]}
        runs={[{ id: "run_1", status: "completed", created_at: turn.created_at }]}
        work={new Map([[turn.id, { status: "ready", data: { steps } }]])}
        scope={{
          chatId: "chat_1",
          readEntry: () => Promise.reject(new Error("unread")),
          canvases: {
            chat: "chat_1",
            byCall,
            read: () => new Promise(() => undefined),
            save: () => undefined,
          },
        }}
      />,
    );
  };

  expect(shown("toolu_first", "toolu_again")).toContain("updated to version 2 below");
  expect(shown("toolu_first")).not.toContain("updated to version");
});
