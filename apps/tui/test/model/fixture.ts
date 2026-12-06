import type { ChatsChange, ChatsEntry, IdEntry, StoreRun } from "@nyte-ai/sdk/server";
import type { Effect } from "../../src/model/effect.ts";
import type { Msg } from "../../src/model/msg.ts";
import { reduce } from "../../src/model/reduce.ts";
import { initialState } from "../../src/model/state.ts";
import type { State } from "../../src/model/state.ts";

export const CHAT = "chat_00000000-0000-7000-8000-000000000001";

export const RUN = "run_00000000-0000-7000-8000-000000000001";

const AT = "2026-12-05T00:00:00Z";

export function entry(
  number: number,
  message: ChatsEntry["message"],
  options: { readonly parent?: number; readonly run?: string } = {},
): ChatsEntry {
  const parent = options.parent ?? number - 1;

  return {
    id: entryId(number),
    number,
    run: options.run ?? RUN,
    created_at: AT,
    message,
    ...(parent > 0 ? { parent: entryId(parent) } : {}),
  };
}

export function entryId(number: number): IdEntry {
  return `entry_00000000-0000-7000-8000-${String(number).padStart(12, "0")}`;
}

export const user = (text: string): ChatsEntry["message"] => ({
  role: "user",
  parts: [{ type: "text", text }],
});

export const says = (text: string): ChatsEntry["message"] => ({
  role: "assistant",
  parts: [{ type: "text", text }],
});

export function run(status: StoreRun["status"], extra: Partial<StoreRun> = {}): StoreRun {
  return { id: RUN, chat: CHAT, input: entryId(1), status, created_at: AT, ...extra };
}

export function change(
  cursor: number,
  part: Partial<ChatsChange> & { readonly head: number },
): ChatsChange {
  const { head, ...rest } = part;

  return {
    cursor: String(cursor),
    chat: {
      id: CHAT,
      title: "Fix the build",
      folder: "/work",
      head: entryId(head),
      held: false,
      created_at: AT,
      updated_at: AT,
    },
    entries: [],
    runs: [],
    inbox: [],
    questions: [],
    ...rest,
  };
}

export function fresh(options: Partial<Parameters<typeof initialState>[0]> = {}): State {
  return initialState({
    cwd: "/work",
    chat: CHAT,
    created: false,
    resumeLatest: false,
    model: null,
    thinking: null,
    browser: "host",
    ...options,
  });
}

/** Runs messages through `reduce` the way the store does, and keeps every effect asked for. */
export function play(
  state: State,
  ...msgs: readonly Msg[]
): { readonly state: State; readonly effects: readonly Effect[] } {
  const effects: Effect[] = [];
  let current = state;

  for (const msg of msgs) {
    const step = reduce(current, msg);
    current = step.state;
    effects.push(...step.effects);
  }

  return { state: current, effects };
}

export const chatEvent = (event: ChatsChange): Msg => ({ kind: "chat-event", chat: CHAT, event });
