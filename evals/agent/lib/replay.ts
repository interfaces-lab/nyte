import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { clip } from "../tools/clip.ts";
import { convertCall } from "./replay-tools.ts";

const DATABASE = path.join(homedir(), ".nyte/server/nyte.db");
const CLAUDE_VERSION = "2.1.354";
const RESULT_HEAD = 6 * 1024;
const RESULT_TAIL = 14 * 1024;
const UNANSWERED = "Stopped before it finished.";

/** The point of a real chat a case starts from: just before one of its user messages. */
export interface Replay {
  readonly chat: string;
  /** The user message's entry ID, or its sequence number in the database. */
  readonly before: string | number;
}

/** An entry of a Nyte chat, as the server's database holds it. */
export type Entry = { readonly at: string } & (
  | { readonly role: "user"; readonly parts: readonly Part[]; readonly from?: string }
  | { readonly role: "assistant" | "compaction"; readonly parts: readonly Part[] }
  | {
      readonly role: "tool";
      readonly parts: readonly Part[];
      readonly call: string;
      readonly name: string;
      readonly outcome: string;
    }
);

type Part =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking" }
  | { readonly type: "file"; readonly name?: string; readonly path?: string }
  | {
      readonly type: "tool_call";
      readonly id: string;
      readonly name: string;
      readonly input?: Input;
    };

type Input = Readonly<Record<string, unknown>>;

type Block =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool_use"; readonly id: string; readonly name: string; readonly input: Input }
  | {
      readonly type: "tool_result";
      readonly tool_use_id: string;
      readonly content: readonly { readonly type: "text"; readonly text: string }[];
      readonly is_error: boolean;
    };

interface Message {
  readonly role: "user" | "assistant";
  readonly content: Block[];
  readonly at: string;
}

/** Where the replayed agent works, which takes the place of the folder the chat ran in. */
export interface Place {
  readonly place: string;
  readonly folder: string;
}

/** Writes a chat's history up to the cut as a session file `claude --resume <file>` continues. */
export function writeHistory(replay: Replay, workspace: Place, file: string): void {
  const { chatFolder, entries } = readChat(replay);
  const moved = movePaths(chatFolder, workspace.place);
  const session = randomUUID();
  let parentUuid: string | null = null;
  const lines = toMessages(entries).map((message, index) => {
    const uuid = randomUUID();
    const line = {
      parentUuid,
      isSidechain: false,
      type: message.role,
      message: { ...envelope(message.role, index), content: moved(message.content) },
      uuid,
      timestamp: new Date(message.at).toISOString(),
      userType: "external",
      entrypoint: "sdk-cli",
      cwd: workspace.folder,
      sessionId: session,
      version: CLAUDE_VERSION,
      gitBranch: "main",
    };
    parentUuid = uuid;
    return `${JSON.stringify(line)}\n`;
  });
  writeFileSync(file, lines.join(""));
}

function envelope(role: Message["role"], index: number): object {
  if (role === "user") return { role };
  return {
    id: `msg_replay${index}`,
    type: "message",
    role,
    model: "claude-opus-5-5",
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}

function readChat({ chat, before }: Replay): { chatFolder: string; entries: Entry[] } {
  const database = new DatabaseSync(DATABASE, { readOnly: true });
  try {
    const place = database.prepare("SELECT folder FROM chats WHERE id = ?").get(chat);
    const cut = database
      .prepare("SELECT parent, role FROM entries WHERE chat = ? AND (id = ? OR sequence = ?)")
      .get(chat, String(before), Number.isInteger(Number(before)) ? Number(before) : -1);
    if (place === undefined || cut === undefined) {
      throw new Error(`The history has no message ${before} in ${chat}.`);
    }
    if (cut["role"] !== "user") throw new Error(`${before} in ${chat} isn't a user message.`);
    const read = database.prepare("SELECT parent, at, body FROM entries WHERE id = ?");
    const entries: Entry[] = [];
    let next = cut["parent"];
    while (typeof next === "string") {
      const row = read.get(next);
      if (row === undefined) break;
      const entry: Entry = { ...JSON.parse(String(row["body"])), at: String(row["at"]) };
      entries.unshift(entry);
      if (entry.role === "compaction") break;
      next = row["parent"] ?? null;
    }
    return { chatFolder: String(place["folder"]), entries };
  } finally {
    database.close();
  }
}

/** Turns entries into messages whose tool calls all have one result, right after them. */
export function toMessages(entries: readonly Entry[]): Message[] {
  const messages: Message[] = [];
  const open = new Set<string>();
  const add = (role: Message["role"], at: string, content: readonly Block[]): void => {
    if (content.length === 0) return;
    const last = messages.at(-1);
    if (last?.role === role) last.content.push(...content);
    else messages.push({ role, at, content: [...content] });
  };
  const closeCalls = (at: string): void => {
    add(
      "user",
      at,
      [...open].map((id) => toResult(id, UNANSWERED, true)),
    );
    open.clear();
  };
  for (const entry of entries) {
    if (entry.role === "tool") {
      const id = toolId(entry.call);
      if (!open.delete(id)) continue;
      const text = clip(Buffer.from(describeParts(entry.parts)), RESULT_HEAD, RESULT_TAIL);
      add("user", entry.at, [toResult(id, text, entry.outcome !== "ok")]);
      continue;
    }
    closeCalls(entry.at);
    if (entry.role === "assistant") {
      const content = entry.parts.flatMap(toAssistantBlocks);
      for (const block of content) if (block.type === "tool_use") open.add(block.id);
      add("assistant", entry.at, content);
      continue;
    }
    const text = describeParts(entry.parts);
    const isReport = entry.role === "user" && entry.from !== undefined;
    add(
      "user",
      entry.at,
      toText(isReport ? `Report from the chat you delegated to:\n\n${text}` : text),
    );
  }
  closeCalls(entries.at(-1)?.at ?? "");
  return messages;
}

function toAssistantBlocks(part: Part): Block[] {
  switch (part.type) {
    case "text":
      return toText(part.text);
    case "tool_call":
      return [
        { type: "tool_use", id: toolId(part.id), ...convertCall(part.name, part.input ?? {}) },
      ];
    case "thinking":
    case "file":
      return [];
  }
}

function toText(text: string): Block[] {
  return text.trim() === "" ? [] : [{ type: "text", text }];
}

function toResult(id: string, text: string, isError: boolean): Block {
  const content = [{ type: "text" as const, text: text.trim() === "" ? "(no output)" : text }];
  return { type: "tool_result", tool_use_id: id, content, is_error: isError };
}

function toolId(id: string): string {
  return id.replaceAll(/[^\w-]/gu, "_");
}

function describeParts(parts: readonly Part[]): string {
  return parts
    .flatMap((part) => {
      if (part.type === "text") return [part.text];
      return part.type === "file" ? [`Attached file: ${part.path ?? part.name ?? "unnamed"}`] : [];
    })
    .join("\n");
}

function movePaths(chatFolder: string, place: string): (content: readonly Block[]) => unknown {
  const parent = path.dirname(chatFolder);
  const spellings = [parent, parent.replace(homedir(), "~")].map((spelling) =>
    spelling.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`),
  );
  const found = new RegExp(`(?:${spellings.join("|")})(?![\\w.-])`, "giu");
  return (content) =>
    JSON.parse(JSON.stringify(content), (_, value: unknown) =>
      typeof value === "string" ? value.replaceAll(found, () => place) : value,
    );
}
