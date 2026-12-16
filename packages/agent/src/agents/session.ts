import type { IdEntry } from "@nyte-ai/sdk/server";
import { renderHistory } from "../history.ts";
import { nonEmpty, parseJson, str } from "../read.ts";
import type { Turn } from "../turn.ts";

export interface Checkpoint {
  readonly session: string;
  readonly cwd: string;
  readonly lastEntry?: IdEntry;
}

const CHECKPOINT_WRITE_TIMEOUT_MS = 5000;
const REPLAY_PART_CHARS = 1000;

/** How much of a chat an external agent is given as text, to go on from or to summarize. */
export const HISTORY_CHARS = 400_000;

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
  const replay = renderHistory(
    (inputIndex > 0 ? turn.history.slice(0, inputIndex) : []).map((entry) => entry.message),
    { partChars: REPLAY_PART_CHARS, totalChars: HISTORY_CHARS },
  );

  if (replay === "") return undefined;

  return [
    "This conversation started in another session. What was said so far, for you to go on from:",
    replay,
    "End of the earlier conversation. The user's next message follows.",
  ].join("\n\n");
}
