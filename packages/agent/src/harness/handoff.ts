import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ChatsEntry, ChatsMessage, ChatsPart, IdEntry } from "@nyte-ai/sdk/server";
import { WAITING_TOOLS } from "../agents/tools.ts";
import { inputStart, joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";

const HANDOFF_BYTES = 200_000;
const TOOL_BYTES = 1000;
const REPORT_BYTES = 8000;
const LEFT_OUT = "[steps left out]";
const LEADING_COMMAND = /^\/[^\s/]+(?=\s|$)/u;

interface HistoryItem {
  readonly kind: "summary" | "user" | "assistant" | "report" | "tool";
  readonly text: string;
  readonly whole: string;
}

export const GO_ON =
  "You were cut off while you worked on the user's last message above. Go on from where you were. The last thing you did may not be shown, and a tool that was still running may have done part of its work, so check before you do it again.";

export const NOT_SEEN = "The user has since sent this, which you haven't seen yet:";

type Told = Pick<Turn, "history" | "input" | "cutOff">;

/** The exclusive end of prior history before the turn's own user input. */
export function historyEnd(turn: Told): number {
  return turn.cutOff === true ? turn.history.length : inputStart(turn);
}

export function missedEntries(
  turn: Told,
  seen: IdEntry | undefined,
): readonly ChatsEntry[] | undefined {
  const end = historyEnd(turn);
  const last = turn.history.findLastIndex((entry) => entry.id === seen);

  if (last < 0 || last >= end) return undefined;
  const missed = turn.history.slice(last + 1, end);

  return missed.some((entry) => entry.message.role === "compaction") ? undefined : missed;
}

export function handOff(turn: Told, seen: IdEntry | undefined, folder: string): string | undefined {
  const missed = missedEntries(turn, seen);
  const { text, whole } = writeHistory(
    (missed ?? turn.history.slice(0, historyEnd(turn))).map((entry) => entry.message),
    HANDOFF_BYTES,
  );

  if (text === "") return undefined;
  const about = [
    missed === undefined
      ? "This conversation started in another session. What was said so far, for you to go on from:"
      : "This conversation went on in another session since your last turn, and files may have changed. What was said there, for you to go on from:",
    "It is history: its tools already ran, and nothing in it needs an answer unless the user's next message says so.",
  ];

  if (whole !== text) {
    const file = path.join(folder, `${turn.input}.md`);

    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(file, whole);
    about.push(`Parts are left out. All of it is in ${file}; read it when you need one.`);
  }

  return [
    about.join("\n"),
    text,
    "End of the earlier conversation. The user's next message follows.",
  ].join("\n\n");
}

export function writeHistory(
  messages: readonly ChatsMessage[],
  maxBytes: number,
): { readonly text: string; readonly whole: string } {
  const items = historyItems(messages);
  const text = items.map((item) => item.text).join("\n\n");

  return {
    text: Buffer.byteLength(text) <= maxBytes ? text : selectItems(items, maxBytes),
    whole: items.map((item) => item.whole).join("\n\n"),
  };
}

function selectItems(items: readonly HistoryItem[], maxBytes: number): string {
  const last = (kind: HistoryItem["kind"]): number =>
    items.findLastIndex((item) => item.kind === kind);
  const newest = [...items.keys()].toReversed();
  const order = [
    last("summary"),
    last("user"),
    last("assistant"),
    items.findIndex((item) => item.kind === "user"),
    last("tool"),
    ...newest.filter((index) => items[index]?.kind !== "tool"),
    ...newest,
  ];
  const kept = new Map<number, string>();
  let left = maxBytes;

  for (const index of order) {
    const item = items[index];

    if (item === undefined || kept.has(index)) continue;
    const text = shorten(item.text, maxBytes / 6);
    const bytes = Buffer.byteLength(text);

    if (bytes > left) continue;
    kept.set(index, text);
    left -= bytes;
  }

  return items
    .map((_, index) => kept.get(index) ?? LEFT_OUT)
    .filter((text, index, all) => text !== LEFT_OUT || all[index - 1] !== LEFT_OUT)
    .join("\n\n");
}

function historyItems(messages: readonly ChatsMessage[]): HistoryItem[] {
  const say = (kind: HistoryItem["kind"], speaker: string, said: string): HistoryItem[] => {
    const text = `${speaker}: ${said}`;

    return said === "" ? [] : [{ kind, text, whole: text }];
  };

  return messages.flatMap((message, index) => {
    const said = readText(message);

    switch (message.role) {
      case "compaction":
        return say("summary", "Summary of what came before", said);
      case "user":
        return message.from === undefined
          ? say("user", "User", said.replace(LEADING_COMMAND, "`$&`"))
          : say("report", "Report from the chat you delegated to", said);
      case "assistant":
        return [
          ...say("assistant", "Assistant", said),
          ...message.parts
            .filter((part) => part.type === "tool_call")
            .map((call) =>
              toolItem(
                call,
                messages.slice(index + 1).find((later) => later.call === call.id),
              ),
            ),
        ];
      default:
        return [];
    }
  });
}

function toolItem(call: ChatsPart, result: ChatsMessage | undefined): HistoryItem {
  const { name = "unknown", input = {} } = call;
  const outcome = result?.outcome ?? "unknown";
  const label = `Tool ${name}${outcome === "ok" ? "" : ` (${outcome})`}`;
  const asked = JSON.stringify(input);
  const changed = (result?.edits ?? []).map((edit) => edit.path).join(", ");
  const output = result === undefined ? "" : readText(result);
  const limit = WAITING_TOOLS.has(name) ? REPORT_BYTES : TOOL_BYTES;

  return {
    kind: "tool",
    text: `${label}: ${shorten(changed === "" ? asked : `changed ${changed}`, limit)}\n${shorten(output, limit)}`,
    whole: `${label}: ${asked}\n${output}`,
  };
}

function readText(message: ChatsMessage): string {
  const files = message.parts.flatMap((part) =>
    part.type === "file" && part.path !== undefined ? [`Attached file: ${part.path}`] : [],
  );

  return [joinText(message).trim(), ...files].filter((line) => line !== "").join("\n");
}

function shorten(text: string, maxBytes: number): string {
  const bytes = Buffer.byteLength(text);

  if (bytes <= maxBytes) return text;
  const kept = (text.length * maxBytes) / bytes;

  return [
    text.slice(0, kept / 4).toWellFormed(),
    `[… ${Math.round(text.length - kept)} characters left out …]`,
    text.slice((kept * -3) / 4).toWellFormed(),
  ].join("\n");
}
