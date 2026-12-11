import { randomUUIDv7 } from "node:crypto";
import type {
  ChatsChange,
  ChatsMessage,
  ChatsRunView,
  ChatsTurn,
  IdChat,
  IdEntry,
  IdRun,
  Params,
  Server,
} from "@nyte-ai/sdk/server";
import { joinText } from "../src/index.ts";

export interface Events {
  next(): Promise<ChatsChange>;
}

export async function followNewChat(
  server: Server,
  signal: AbortSignal,
  options: Omit<Params<"chats.create">, "id"> = {},
): Promise<{ readonly chat: IdChat; readonly events: Events }> {
  const chat: IdChat = `chat_${randomUUIDv7()}`;

  await server.call("chats.create", { id: chat, ...options });

  const watch = server.watch("turns.watch", { chat }, { signal });
  const iterator = watch[Symbol.asyncIterator]();

  const events: Events = {
    async next() {
      const event = await iterator.next();

      if (event.done === true) throw new Error("The watch ended before the test did.");

      return event.value;
    },
  };

  await events.next();

  return { chat, events };
}

export async function sendTo(server: Server, chat: IdChat, text: string): Promise<void> {
  const id: IdEntry = `entry_${randomUUIDv7()}`;

  await server.call("chats.send", { chat, id, text });
}

export function ended(event: ChatsChange): ChatsRunView | undefined {
  const latest = event.runs?.at(-1);

  return latest === undefined || latest.status === "queued" || latest.status === "running"
    ? undefined
    : latest;
}

const settledRuns = new WeakMap<Events, Set<IdRun>>();

/** Waits for the chat's latest run to end, then reads the messages of the turns that run answered. */
export async function settle(
  server: Server,
  chat: IdChat,
  events: Events,
): Promise<{ readonly landed: string[]; readonly run: ChatsRunView }> {
  let seen = settledRuns.get(events);

  if (seen === undefined) {
    seen = new Set<IdRun>();
    settledRuns.set(events, seen);
  }

  for (;;) {
    const run = ended(await events.next());

    if (run !== undefined && !seen.has(run.id)) {
      seen.add(run.id);

      return { landed: await transcript(server, chat, run.id), run };
    }
  }
}

/**
 * Every message on the chat's path, or of the turns one run answered, as `describe` puts it:
 * each turn's own, then the messages its work holds, each read whole. A test reads what the
 * engine wrote this way; a client reads a turn's work only when it shows it.
 */
export async function transcript(server: Server, chat: IdChat, run?: IdRun): Promise<string[]> {
  const read = await server.call("chats.read", { chat });
  const turns: ChatsTurn[] = [...(read.turns ?? [])];

  for (let earlier = read.earlier; earlier !== undefined;) {
    const page = await server.call("turns.list", { chat, before: earlier });

    turns.unshift(...page.turns);
    earlier = page.earlier;
  }

  const lines: string[] = [];

  for (const turn of turns.filter((held) => run === undefined || held.run === run)) {
    const entries: IdEntry[] = [turn.id];

    for (let before: string | undefined; ;) {
      const work = await server.call(
        "work.list",
        before === undefined ? { chat, turn: turn.id } : { chat, turn: turn.id, before },
      );
      const page: IdEntry[] = [];

      for (const step of work.steps ?? []) {
        page.push(step.entry);

        if (step.result !== undefined) page.push(step.result);
      }

      entries.splice(1, 0, ...page);

      if (work.earlier === undefined) break;
      before = work.earlier;
    }

    for (const entry of new Set(entries)) {
      lines.push(describe((await server.call("entries.read", { chat, entry })).entry.message));
    }
  }

  return lines;
}

export function describe(message: ChatsMessage): string {
  if (message.role === "tool") return `tool ${message.outcome}: ${joinText(message)}`;
  if (message.from !== undefined) return `user from ${message.from}: ${joinText(message)}`;

  const said = message.parts.map((part) => {
    if (part.type === "tool_call") return `${part.name} ${JSON.stringify(part.input)}`;

    return part.type === "thinking" ? `(thinking ${part.text})` : part.text;
  });

  return `${message.role}: ${said.join(" ")}`;
}
