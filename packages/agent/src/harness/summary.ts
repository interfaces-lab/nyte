import { randomUUID } from "node:crypto";
import { agentEnv } from "../agents/find.ts";
import { summaryWriter } from "../agents/writer.ts";
import { summaryInstructions } from "../history.ts";
import type { Turn } from "../turn.ts";
import { writeHistory } from "./handoff.ts";
import type { ChosenModel, Opened } from "./engine.ts";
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
import type { WarmPool } from "./session.ts";

interface Compaction {
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  readonly log: (line: string) => void;
  readonly turn: Turn;
  readonly harness: Harness;
  readonly model: ChosenModel;
  readonly selected: SessionModel;
  readonly cwd: string;
  readonly warmPool: WarmPool<Opened>;
  readonly stopGraceMs: number;
  readonly find: (name: string) => Promise<readonly string[] | undefined>;
  dropOnceTrustChanged(): Promise<void>;
  openSession(tree: string): Promise<Opened | undefined>;
  park(session: Opened): void;
}

const SUMMARIZED_BYTES = 400_000;

/** Compacts the current session when possible, otherwise asks a temporary session for a summary. */
export async function runCompaction(task: Compaction): Promise<void> {
  const { turn, harness, cwd, signal } = task;
  const { text: transcript } = writeHistory(
    turn.history.map((entry) => entry.message),
    SUMMARIZED_BYTES,
  );

  if (transcript === "") throw new Error("There is nothing in this chat to summarize.");
  if (await compactInPlace(task)) return;
  const tree = treeTag(`${harness.id}-${randomUUID()}`, task.env);
  const summary = await underHold(turn, tree, async () => {
    let session: HarnessSession;

    try {
      session = await harness.open({
        cwd,
        env: agentEnv(task.env, { NYTE_TREE: tree, NYTE_CHAT: turn.chat.id }),
        ephemeral: true,
        trust: findTrust(turn, harness),
        find: task.find,
        model: { ...task.selected, modes: [] },
        signal,
        log: task.log,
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
        graceMs: task.stopGraceMs,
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

  if (task.warmPool.peek(key)?.isBusy() !== true) await task.warmPool.evict(key);
}

async function compactInPlace(task: Compaction): Promise<boolean> {
  const { turn, harness, model, cwd, signal } = task;
  const key = `${harness.id}/${turn.chat.id}`;
  const parked = task.warmPool.peek(key);
  if (!parked && !(await readCheckpoint(turn, harness.id, signal))) return false;
  const tree = parked?.tree ?? treeTag(`${harness.id}-${randomUUID()}`, task.env);

  return underHold(turn, tree, async () => {
    await task.dropOnceTrustChanged();
    let opened: Opened | undefined;
    const warm = task.warmPool.peek(key);

    if (warm !== undefined) {
      if (
        !warm.hasExited() &&
        warm.cwd === cwd &&
        warm.session.compact !== undefined &&
        !movedPast(turn, warm)
      ) {
        opened = task.warmPool.take(key);
      } else if (warm.isBusy()) {
        return false;
      } else {
        await task.warmPool.evict(key);
      }
    }
    if (opened === undefined) {
      const saved = await readCheckpoint(turn, harness.id, signal);

      if (saved === undefined || saved.cwd !== cwd || saved.lastEntry !== turn.history.at(-1)?.id) {
        return false;
      }
      opened = await task.openSession(tree);
    }

    if (opened === undefined) return true;
    const { session } = opened;

    if (
      session.compact === undefined ||
      session.hasExited ||
      opened.cwd !== cwd ||
      movedPast(turn, opened)
    ) {
      if (opened.isBusy()) task.park(opened);
      else await opened.close();

      return false;
    }
    const focus = turn.compaction?.instructions?.trim() ?? "";
    const sink = summarySink(turn);
    let compacted = opened;
    let summary = "";
    let cleared = false;

    try {
      const configured = await configureOrStop(opened, task.selected, signal);

      compacted = { ...opened, model };
      if (configured === "stopped") return true;
      if (!signal.aborted && session.id !== undefined && opened.lastEntry !== undefined) {
        await saveCheckpoint(
          turn,
          harness.id,
          buildCheckpoint({ ...opened, lastEntry: undefined }),
        );
        cleared = true;
      }
      if (signal.aborted) return true;
      const outcome = await awaitPromptOrStop({
        promptPromise: session.compact(focus, summaryInstructions(turn), sink).then((text) => {
          summary = text;
        }),
        stopSignal: signal,
        graceMs: task.stopGraceMs,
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
        cleared = false;
      }
    } finally {
      if (cleared && (session.at !== undefined || compacted.turns.length > 0)) {
        compacted = { ...compacted, lastEntry: undefined };
      }
      const exited = opened.hasExited();

      if (exited) await opened.close();
      else if (signal.aborted) await turn.keepProcesses().catch(() => undefined);
      await writeCheckpoint(turn, harness.id, buildCheckpoint(compacted));
      if (!exited) task.park(compacted);
    }

    return true;
  });
}

function movedPast(turn: Turn, warm: Opened): boolean {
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
    writer: summaryWriter(turn),
    ask: () => Promise.resolve({ dismiss: true }),
    askQuestions: () => Promise.resolve({ dismiss: true }),
    retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
    progress: () => undefined,
    reportJob: () => undefined,
  };
}
