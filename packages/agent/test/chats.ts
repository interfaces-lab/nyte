import { randomUUIDv7 } from "node:crypto";
import type {
  ChatsChange,
  ChatsMessage,
  IdChat,
  IdEntry,
  Params,
  Server,
  StoreRun,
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

  const watch = server.watch("chats.watch", { chat }, { signal });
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

export function ended(event: ChatsChange): StoreRun | undefined {
  const latest = event.runs?.[0];

  return latest === undefined || latest.status === "queued" || latest.status === "running"
    ? undefined
    : latest;
}

export async function settle(
  events: Events,
): Promise<{ readonly landed: string[]; readonly run: StoreRun }> {
  const landed: string[] = [];

  for (;;) {
    const event = await events.next();

    landed.push(...(event.entries ?? []).map((landing) => describe(landing.message)));
    const run = ended(event);

    if (run !== undefined) return { landed, run };
  }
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
