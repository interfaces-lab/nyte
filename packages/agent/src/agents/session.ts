import type { ChatsEntry, IdEntry } from "@nyte-ai/sdk/server";
import { nonEmpty, parseJson, str } from "../read.ts";
import { joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";

export interface Checkpoint {
  readonly session: string;
  readonly cwd: string;
  readonly lastEntry?: IdEntry;
}

const CHECKPOINT_WRITE_TIMEOUT_MS = 5000;
const MAX_REPLAY_TOOL_RESULT_CHARS = 1000;

const checkpointBlobName = (provider: string, chatId: string): string =>
  `sessions/${provider}/${chatId}`;

export async function readCheckpoint(
  turn: Pick<Turn, "chat" | "readBlob">,
  provider: string,
  signal?: AbortSignal,
): Promise<Checkpoint | undefined> {
  try {
    const raw = await turn.readBlob(checkpointBlobName(provider, turn.chat.id), signal);

    if (raw === undefined) return undefined;
    const parsed = parseJson(raw);

    if (parsed === undefined) return undefined;
    const session = nonEmpty(parsed["session"]);
    const cwd = str(parsed["cwd"]);

    if (session === undefined || cwd === undefined) return undefined;

    return { session, cwd, lastEntry: nonEmpty(parsed["lastEntry"]) };
  } catch {
    return undefined;
  }
}

export async function writeCheckpoint(
  turn: Pick<Turn, "chat" | "writeBlob">,
  provider: string,
  checkpoint: Checkpoint | undefined,
): Promise<void> {
  try {
    await turn.writeBlob(
      checkpointBlobName(provider, turn.chat.id),
      checkpoint === undefined ? "{}" : JSON.stringify(checkpoint),
      AbortSignal.timeout(CHECKPOINT_WRITE_TIMEOUT_MS),
    );
  } catch {}
}

export function followsEntry(turn: Turn, lastEntry: IdEntry | undefined): boolean {
  if (lastEntry === undefined) return false;
  const inputIndex = turn.history.findLastIndex((entry) => entry.id === turn.input);

  return inputIndex > 0 && turn.history[inputIndex - 1]?.id === lastEntry;
}

export function canResumeCheckpoint(
  checkpoint: Checkpoint | undefined,
  turn: Turn,
  cwd: string,
): checkpoint is Checkpoint {
  return (
    checkpoint !== undefined && checkpoint.cwd === cwd && followsEntry(turn, checkpoint.lastEntry)
  );
}

export async function underHold<Result>(
  turn: Turn,
  claimSignal: AbortSignal,
  tree: string,
  work: (stopSignal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  const hold = await turn.hold(tree);
  const stopSignal = AbortSignal.any([claimSignal, hold.stopping]);

  try {
    return await work(stopSignal);
  } finally {
    await hold.release();
  }
}

export function treeTag(session: string, env: NodeJS.ProcessEnv = process.env): string {
  const parent = env["NYTE_TREE"]?.trim();

  return parent === undefined || parent === "" ? `nyte-agent/${session}` : `${parent}/${session}`;
}

export function formatReplayPreamble(turn: Turn): string | undefined {
  const inputIndex = turn.history.findLastIndex((entry) => entry.id === turn.input);
  const lines = (inputIndex > 0 ? turn.history.slice(0, inputIndex) : []).flatMap(
    formatEntryForReplay,
  );

  if (lines.length === 0) return undefined;

  return [
    "This conversation started in another session. What was said so far, for you to go on from:",
    ...lines,
    "End of the earlier conversation. The user's next message follows.",
  ].join("\n\n");
}

export function formatWholeTranscript(turn: Turn): string {
  return turn.history.flatMap(formatEntryForReplay).join("\n\n");
}

function formatEntryForReplay(entry: ChatsEntry): string[] {
  const { message } = entry;
  const text = joinText(message).trim();

  if (message.role === "tool") {
    const truncationSuffix = text.length > MAX_REPLAY_TOOL_RESULT_CHARS ? "… [cut]" : "";

    return text === ""
      ? []
      : [
          `Result of ${message.name ?? "a tool"}: ${text.slice(0, MAX_REPLAY_TOOL_RESULT_CHARS)}${truncationSuffix}`,
        ];
  }

  if (message.role === "compaction") {
    return text === "" ? [] : [`Summary of what came before: ${text}`];
  }

  const calls = message.parts.flatMap((part) =>
    part.type === "tool_call"
      ? [`Assistant called ${part.name ?? "a tool"}: ${JSON.stringify(part.input ?? {})}`]
      : [],
  );
  const textLines =
    text === "" ? [] : [`${message.role === "user" ? "User" : "Assistant"}: ${text}`];

  return [...textLines, ...calls];
}
