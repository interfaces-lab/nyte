import { randomUUID } from "node:crypto";
import type { IdChat, IdRun } from "@nyte-ai/sdk/server";
import { agentEnv } from "../agents/find.ts";
import { agentWriter } from "../agents/writer.ts";
import { summaryInstructions } from "../history.ts";
import type { Turn } from "../turn.ts";
import { writeHistory } from "./handoff.ts";
import type { Harness, HarnessSession, SessionModel, TurnSink } from "./harness.ts";
import {
  awaitPromptOrStop,
  buildCheckpoint,
  closeOnce,
  configureOrStop,
  findTrust,
  readCheckpoint,
  recordTurn,
  saveCheckpoint,
  treeTag,
  underHold,
  writeCheckpoint,
} from "./session.ts";
import type { CheckpointTurn, WarmEntry, WarmPool } from "./session.ts";

/** The part of an opened session compaction needs to reuse or update it in place. */
export interface Compactable<Model> extends WarmEntry {
  readonly session: HarnessSession;
  readonly end: () => Promise<void>;
  readonly tree: string;
  readonly turns: readonly CheckpointTurn[];
  readonly ownRuns: readonly IdRun[];
  readonly model: Model;
}

/** Callbacks the harness engine provides for in-place and fallback compaction. */
export interface CompactionHost<Entry extends Compactable<Model>, Model> {
  readonly env: NodeJS.ProcessEnv;
  readonly log: (line: string) => void;
  readonly warmPool: Pick<WarmPool<Entry>, "peek" | "take" | "evict">;
  readonly stopGraceMs: number;
  readonly sessionModel: (turn: Turn, model: Model) => SessionModel;
  readonly dropOnceTrustChanged: (turn: Turn, harness: Harness) => Promise<void>;
  readonly openSession: (
    turn: Turn,
    harness: Harness,
    model: Model,
    cwd: string,
    tree: string,
    signal: AbortSignal,
  ) => Promise<Entry | undefined>;
  readonly park: (harness: Harness, chat: IdChat, opened: Entry) => void;
  readonly findProgram: (
    name: string,
    turn: Turn,
    cwd: string,
    signal: AbortSignal,
  ) => Promise<readonly string[] | undefined>;
}

const SUMMARIZED_BYTES = 400_000;

/** Runs a compaction turn, compacting the live or saved session in place when possible and falling back to an ephemeral summary otherwise. */
export async function runCompaction<Entry extends Compactable<Model>, Model>(
  host: CompactionHost<Entry, Model>,
  turn: Turn,
  harness: Harness,
  model: Model,
  cwd: string,
  signal: AbortSignal,
): Promise<void> {
  const { text: transcript } = writeHistory(
    turn.history.map((entry) => entry.message),
    SUMMARIZED_BYTES,
  );

  if (transcript === "") throw new Error("There is nothing in this chat to summarize.");
  if (await compactInPlace(host, turn, harness, model, cwd, signal)) return;
  const tree = treeTag(`${harness.id}-${randomUUID()}`, host.env);
  const summary = await underHold(turn, tree, async () => {
    let session: HarnessSession;

    try {
      session = await harness.open({
        cwd,
        env: agentEnv(host.env, { NYTE_TREE: tree, NYTE_CHAT: turn.chat.id }),
        ephemeral: true,
        trust: findTrust(turn, harness),
        find: (name) => host.findProgram(name, turn, cwd, signal),
        model: { ...host.sessionModel(turn, model), modes: [] },
        signal,
        log: host.log,
      });
    } catch (error) {
      if (signal.aborted) return undefined;

      throw error;
    }

    const end = closeOnce(session);
    const sink = summarySink(turn);
    const { writer } = sink;

    try {
      const outcome = await awaitPromptOrStop({
        promptPromise: session.prompt(
          { text: `${summaryInstructions(turn)}\n\n${transcript}`, images: [] },
          sink,
        ),
        stopSignal: signal,
        graceMs: host.stopGraceMs,
        interrupt: () => session.interrupt(),
        close: end,
      });
      const text = writer.takeText().trim();

      await writer.finish();

      return outcome === "stopped" ? undefined : text;
    } finally {
      await end();
    }
  });

  if (summary === undefined) return;
  requireSummary(summary, harness);
  await turn.compact(summary);
  const key = `${harness.id}/${turn.chat.id}`;

  if (host.warmPool.peek(key)?.isBusy() !== true) await host.warmPool.evict(key);
}

async function compactInPlace<Entry extends Compactable<Model>, Model>(
  host: CompactionHost<Entry, Model>,
  turn: Turn,
  harness: Harness,
  model: Model,
  cwd: string,
  signal: AbortSignal,
): Promise<boolean> {
  const key = `${harness.id}/${turn.chat.id}`;
  const parked = host.warmPool.peek(key);
  const checkpoint =
    parked === undefined ? await readCheckpoint(turn, harness.id, signal) : undefined;

  if (parked === undefined && checkpoint === undefined) return false;
  const tree = parked?.tree ?? treeTag(`${harness.id}-${randomUUID()}`, host.env);

  return underHold(turn, tree, async () => {
    await host.dropOnceTrustChanged(turn, harness);
    let opened: Entry | undefined;
    const warm = host.warmPool.peek(key);

    if (warm !== undefined) {
      if (
        !warm.hasExited() &&
        warm.cwd === cwd &&
        warm.session.compact !== undefined &&
        !movedPast(turn, warm)
      ) {
        opened = host.warmPool.take(key);
      } else if (warm.isBusy()) {
        return false;
      } else {
        await host.warmPool.evict(key);
      }
    }
    if (opened === undefined) {
      const saved = await readCheckpoint(turn, harness.id, signal);

      if (saved === undefined || saved.cwd !== cwd || saved.lastEntry !== turn.history.at(-1)?.id) {
        return false;
      }
      opened = await host.openSession(turn, harness, model, cwd, tree, signal);
    }

    if (opened === undefined) return true;
    const { session } = opened;

    if (
      session.compact === undefined ||
      session.hasExited ||
      opened.cwd !== cwd ||
      movedPast(turn, opened)
    ) {
      if (opened.isBusy()) host.park(harness, turn.chat.id, opened);
      else await opened.close();

      return false;
    }
    const focus = turn.compaction?.instructions?.trim() ?? "";
    const sink = summarySink(turn);
    let compacted = opened;
    let summary = "";
    let cleared = false;
    let completed = false;

    try {
      const configured = await configureOrStop(opened, host.sessionModel(turn, model), signal);

      compacted = { ...opened, model };
      if (
        configured !== "stopped" &&
        !signal.aborted &&
        session.id !== undefined &&
        opened.lastEntry !== undefined
      ) {
        await saveCheckpoint(
          turn,
          harness.id,
          buildCheckpoint({ ...opened, lastEntry: undefined }),
        );
        cleared = true;
      }
      const outcome =
        configured === "stopped" || signal.aborted
          ? "stopped"
          : await awaitPromptOrStop({
              promptPromise: session
                .compact(focus, summaryInstructions(turn), sink)
                .then((text) => {
                  summary = text;
                }),
              stopSignal: signal,
              graceMs: host.stopGraceMs,
              interrupt: () => session.interrupt(),
              close: opened.end,
            });

      if (outcome !== "stopped") {
        requireSummary(summary, harness);
        await turn.compact(summary);
        const entry = turn.lastEntry();

        compacted = {
          ...compacted,
          lastEntry: entry,
          ownRuns: [turn.run],
          turns: recordTurn(compacted.turns, entry, session.id, session.at),
        };
        completed = true;
      }
    } finally {
      if (cleared && !completed && (session.at !== undefined || compacted.turns.length > 0)) {
        compacted = { ...compacted, lastEntry: undefined };
      }
      const exited = session.hasExited;

      if (exited) await opened.close();
      else if (signal.aborted) await turn.keepProcesses().catch(() => undefined);
      await writeCheckpoint(turn, harness.id, buildCheckpoint(compacted));
      if (!exited) host.park(harness, turn.chat.id, compacted);
    }

    return true;
  });
}

function movedPast(turn: Turn, warm: Pick<Compactable<unknown>, "lastEntry" | "ownRuns">): boolean {
  const at = turn.history.findIndex((entry) => entry.id === warm.lastEntry);

  return (
    at < 0 ||
    turn.history
      .slice(at + 1)
      .some((entry) => entry.message.role === "user" || !warm.ownRuns.includes(entry.run))
  );
}

function requireSummary(summary: string, harness: Harness): void {
  if (summary.trim() !== "") return;

  throw new Error(
    `${harness.name} answered with an empty summary, so the chat wasn't compacted. Try again, or compact with another model.`,
  );
}

function summarySink(turn: Turn): TurnSink {
  return {
    writer: agentWriter(turn, { textOnly: true }),
    ask: () => Promise.resolve({ dismiss: true }),
    askQuestions: () => Promise.resolve({ dismiss: true }),
    retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
    progress: () => undefined,
    reportJob: () => undefined,
  };
}
