import { expect, test } from "bun:test";
import type {
  ActivityRecord,
  ChatsChange,
  SettingsSetting,
  StoreRunStatus,
} from "@nyte-ai/sdk/server";
import type { Effect } from "../../src/model/effect.ts";
import type { Msg } from "../../src/model/msg.ts";
import { reduce } from "../../src/model/reduce.ts";
import { initialState } from "../../src/model/state.ts";
import type { State } from "../../src/model/state.ts";

const CHAT = "chat_00000000-0000-7000-8000-000000000001";
const RUN = "run_00000000-0000-7000-8000-000000000002";

function change(status: StoreRunStatus, error?: string): Msg {
  const event: ChatsChange = {
    read_through: "1",
    chat: { id: CHAT, title: "Fix the build", held: false },
    turns: [
      {
        id: "entry_00000000-0000-7000-8000-000000000003",
        run: RUN,
        created_at: "2026-01-01T00:00:00Z",
        sequence: "1",
        work: {},
        steps: [],
      },
    ],
    runs: [
      {
        id: RUN,
        status,
        created_at: "2026-01-01T00:00:00Z",
        ...(error === undefined ? {} : { error }),
      },
    ],
    inbox: [],
  };

  return { kind: "chat-event", chat: CHAT, event };
}

function setting(id: string, value: boolean | readonly string[]): SettingsSetting {
  return {
    id,
    title: id,
    type: typeof value === "boolean" ? "switch" : "multiple",
    source: "test",
    value,
  };
}

const ASK: ActivityRecord = {
  id: "ask/1",
  app: "agent",
  state: "blocked",
  kind: "question",
  chat: CHAT,
  run: RUN,
  msg: "Which branch?",
};

function notices(settings: readonly SettingsSetting[], ...msgs: readonly Msg[]): readonly string[] {
  let state: State = initialState({
    cwd: "/work",
    chat: CHAT,
    created: false,
    resumeLatest: false,
    model: null,
    thinking: null,
    browser: "host",
    host: null,
  });
  const effects: Effect[] = [];

  for (const msg of [
    { kind: "settings", settings } as const,
    { kind: "focus", focused: false } as const,
    ...msgs,
  ]) {
    const step = reduce(state, msg);
    state = step.state;
    effects.push(...step.effects);
  }

  return effects.flatMap((effect) => (effect.kind === "notify" ? [effect.body] : []));
}

test("a run that fails while the terminal is away is told, and says why", () => {
  expect(notices([], change("running"), change("failed", "The model is overloaded"))).toEqual([
    "The model is overloaded",
  ]);
});

test("a run that finishes is told only when the server's notifications.when picks done", () => {
  expect(notices([], change("running"), change("completed"))).toEqual([]);
  expect(
    notices([setting("notifications.when", ["done"])], change("running"), change("completed")),
  ).toEqual(["Finished"]);
});

test("a run the person stopped is not told", () => {
  expect(
    notices([setting("notifications.when", ["done"])], change("running"), change("stopped")),
  ).toEqual([]);
});

test("a question is told unless notifications.when leaves out waiting", () => {
  const asked = { kind: "activity", records: [ASK] } as const;

  expect(notices([], change("running"), asked)).toEqual(["Which branch?"]);
  expect(notices([setting("notifications.when", ["failed"])], change("running"), asked)).toEqual(
    [],
  );
  expect(notices([setting("notifications.when", [])], change("running"), asked)).toEqual([]);
});
