import type {
  ActivityAction,
  ChatsChange,
  ChatsRow,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdEntry,
} from "@nyte-ai/sdk/server";
import type { Effect } from "../../src/model/effect.ts";
import type { Msg } from "../../src/model/msg.ts";
import { reduce } from "../../src/model/reduce.ts";
import { initialState } from "../../src/model/state.ts";
import type { State } from "../../src/model/state.ts";

export const CHAT = "chat_00000000-0000-7000-8000-000000000001";

export const RUN = "run_00000000-0000-7000-8000-000000000001";

const AT = "2026-12-05T00:00:00Z";

export function entryId(number: number): IdEntry {
  return `entry_00000000-0000-7000-8000-${String(number).padStart(12, "0")}`;
}

/** The turn the owner's message `number` starts. */
export function turn(number: number, text: string, extra: Partial<ChatsTurn> = {}): ChatsTurn {
  return { id: entryId(number), run: RUN, text, work: {}, ...extra };
}

/** A turn answered by entry `answer` with `text`, after `steps` of work. */
export function answered(
  number: number,
  text: string,
  reply: { readonly entry: number; readonly text: string },
  extra: Partial<ChatsTurn> = {},
): ChatsTurn {
  return turn(number, text, {
    work: { steps: 1 },
    answer: { id: entryId(reply.entry), text: reply.text },
    ...extra,
  });
}

export function run(
  status: ChatsRunView["status"],
  extra: Partial<ChatsRunView> = {},
): ChatsRunView {
  return { id: RUN, created_at: AT, ...(status === undefined ? {} : { status }), ...extra };
}

/** A `turns.watch` event a write caused, with the chat, head and controls it always carries. */
export function change(
  part: Omit<Partial<ChatsChange>, "head"> & { readonly head: number },
): ChatsChange {
  const { head, ...rest } = part;

  return {
    chat: { id: CHAT, title: "Fix the build", folder: "/work", held: false },
    head: entryId(head),
    inbox: [],
    ...rest,
  };
}

/** A `turns.watch` event progress caused: live work and nothing else. */
export function progress(live?: ChatsChange["live"]): ChatsChange {
  return live === undefined ? {} : { live };
}

export function step(key: string, entry: number, extra: Partial<ChatsStep> = {}): ChatsStep {
  return { key, entry: entryId(entry), kind: "text", ...extra };
}

export function chatRow(id: string, sequence: string, extra: Partial<ChatsRow> = {}): ChatsRow {
  return { id: `chat_${id}`, title: id, updated_at: AT, sequence, ...extra };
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
    const next = reduce(current, msg);
    current = next.state;
    effects.push(...next.effects);
  }

  return { state: current, effects };
}

export const chatEvent = (event: ChatsChange): Msg => ({ kind: "chat-event", chat: CHAT, event });

/** `activity.watch` sending one question of the chat's run, blocked on the owner. */
export const asks = (id: string, msg: string, actions: readonly ActivityAction[] = []): Msg => ({
  kind: "activity",
  records: [
    {
      id,
      app: "agent",
      state: "blocked",
      kind: "question",
      msg,
      chat: CHAT,
      run: RUN,
      actions: [...actions],
    },
  ],
});
