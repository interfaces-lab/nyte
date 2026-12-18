// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsChange, ChatsTurn, IdChat } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { warmTurnsFeed } from "@nyte-ai/sdk/react";
import { canvasesByCall } from "../canvas/canvas-context.ts";
import { turnViews } from "../chat/turn-views.ts";
import { ChatScreen } from "./chat-screen.tsx";
import { ChatStage } from "./chat-stage.tsx";
import { FOLDER, never, once, settle } from "./chat-screen-kit.tsx";

const WHOLE = "The whole reply, read back through entries.read.";

function turn(chat: IdChat, index: number, clipped = false): ChatsTurn {
  const at = `2026-12-11T10:${String(index).padStart(2, "0")}:00.000Z`;
  const answer = `answer_${chat}_${String(index)}`;

  return {
    id: `turn_${chat}_${String(index)}`,
    run: `run_${chat}_${String(index)}`,
    created_at: at,
    sequence: String(index * 10 + 1),
    text: `Question ${String(index)} in ${chat}`,
    work: { steps: 1, calls: 0, failed: 0 },
    answer: {
      id: answer,
      created_at: at,
      sequence: String(index * 10 + 5),
      text: `Cut answer ${String(index)}`,
      ...(clipped ? { clipped: 5000 } : {}),
    },
    steps: [{ key: `${answer}:0`, entry: answer, created_at: at, kind: "text", text: "step" }],
  };
}

function chat(id: IdChat, turns: number): ChatsChange {
  const list = Array.from({ length: turns }, (_, index) => turn(id, index, index === 0));

  return {
    read_through: String(turns * 10),
    sequence: String(turns * 10),
    chat: { id, title: id, folder: FOLDER, held: false },
    turns: list,
    runs: list.map((each) => ({ id: each.run, status: "completed", created_at: each.created_at })),
    inbox: [],
  };
}

function fake(chats: readonly ChatsChange[]): {
  readonly connection: Connection;
  readonly calls: string[];
} {
  const calls: string[] = [];
  const byId = new Map(chats.map((each) => [each.chat.id, each]));
  const stub = {
    state: {
      get: () => ({ kind: "open", server: { id: "server", name: "Studio" }, sameSchema: true }),
      subscribe: () => () => undefined,
    },
    outbox: {},
    wake: () => undefined,
    close: () => undefined,
    watch: (method: string, params: Record<string, unknown>, call?: { signal?: AbortSignal }) => {
      const signal = call?.signal;
      const found = typeof params["chat"] === "string" ? byId.get(params["chat"]) : undefined;

      if (method === "turns.watch" && params["after"] === undefined && found !== undefined) {
        return once(found, signal);
      }
      if (method === "files.watch") return once({ cursor: "0", root: FOLDER }, signal);

      return never(signal);
    },
    call: (method: string, params: Record<string, unknown>) => {
      calls.push(method);
      switch (method) {
        case "commands.list":
          return Promise.resolve({ commands: [] });
        case "chats.list":
          return Promise.resolve({ chats: [] });
        case "entries.read":
          return Promise.resolve({
            entry: {
              id: params["entry"],
              role: "assistant",
              created_at: "2026-12-11T10:00:30.000Z",
              message: { role: "assistant", parts: [{ type: "text", text: WHOLE }] },
            },
          });
        default:
          return Promise.resolve({});
      }
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls and watches the chat screen makes.
  return { connection: stub as unknown as Connection, calls };
}

const unmounts: (() => void)[] = [];

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
});

function screens(connection: Connection) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const firstFrames: string[] = [];

  unmounts.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  const show = async (id: IdChat): Promise<void> => {
    act(() =>
      root.render(
        <ChatStage
          connection={connection}
          chatId={id}
          fallbackFolder={FOLDER}
          mac
          screen={{
            modelsView: undefined,
            activityRecords: [],
            chats: [],
            onOpenChat: undefined,
            disabled: false,
          }}
        >
          <ChatScreen
            key={id}
            connection={connection}
            chatId={id}
            fallbackFolder={FOLDER}
            modelsView={undefined}
            activityRecords={[]}
            chats={[]}
          />
        </ChatStage>,
      ),
    );
    firstFrames.push(host.textContent);
    await settle();
  };

  return { host, show, firstFrames };
}

test("a remount's turn views keep every turn, though its empty maps are new ones", () => {
  for (const count of [20, 100]) {
    const sample = chat(`chat_views_${String(count)}`, count);
    const work = new Map(
      sample.turns.map((each) => [
        each.id,
        { status: "ready" as const, data: { steps: each.steps ?? [] } },
      ]),
    );
    const input = { turns: sample.turns, runs: sample.runs, work, live: undefined };
    const first = turnViews({ ...input, canvases: canvasesByCall([]), whole: new Map() });
    const again = turnViews({ ...input, canvases: canvasesByCall([]), whole: new Map() });

    expect(again.filter((view, index) => view === first[index])).toHaveLength(count);
  }
});

test("a revisit asks for the commands no more and draws a clipped reply whole in its first frame", async () => {
  const a = chat("chat_a", 3);
  const b = chat("chat_b", 3);
  const { connection, calls } = fake([a, b]);
  const { host, show, firstFrames } = screens(connection);

  await show(a.chat.id);
  expect(host.textContent).toContain(WHOLE);
  await show(b.chat.id);
  calls.length = 0;
  await show(a.chat.id);

  expect(calls.filter((method) => method === "commands.list")).toEqual([]);
  expect(firstFrames.at(-1)).toContain(WHOLE);
});

test("a chat warmed before its first visit draws its rows in the first frame", async () => {
  const c = chat("chat_warm_c", 2);
  const { connection } = fake([c]);
  const { show, firstFrames } = screens(connection);

  warmTurnsFeed(connection, c.chat.id);
  await settle();
  await show(c.chat.id);
  expect(firstFrames.at(-1)).toContain("Question 1 in chat_warm_c");
});

test("a chat not warmed draws no rows in its first frame", async () => {
  const c = chat("chat_cold_c", 2);
  const { connection } = fake([c]);
  const { show, firstFrames } = screens(connection);

  await show(c.chat.id);
  expect(firstFrames.at(-1)).not.toContain("Question 1 in chat_cold_c");
});
