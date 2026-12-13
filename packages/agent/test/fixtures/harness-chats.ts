import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActivityRecord, ChatsRunView, IdChat, IdEntry, IdRun } from "@nyte-ai/sdk/server";
import { sendTo, settle } from "../chats.ts";
import type { Events } from "../chats.ts";
import type { Rig } from "../rig.ts";

/** A fresh folder under the system's temp folder, for a chat to work in. */
export function tempFolder(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "nyte-harness-")));
}

/** Every record that reached the owner blocked: a question, permission or sign-in waiting on them. */
export interface Blocked {
  readonly records: ActivityRecord[];
  /** Resolves with the next blocked record shown after this call. */
  next(): Promise<ActivityRecord>;
  stop(): void;
}

/** Keeps every blocked record the owner is shown, from now until `stop`. */
export function watchBlocked(rig: Rig): Blocked {
  const records: ActivityRecord[] = [];
  const watching = new AbortController();
  const seen = new Set<string>();
  let waiting: ((record: ActivityRecord) => void)[] = [];

  void (async () => {
    try {
      for await (const { records: listed } of rig.server.watch(
        "activity.watch",
        {},
        { signal: AbortSignal.any([watching.signal, rig.signal]) },
      )) {
        for (const record of listed) {
          if (record.state !== "blocked" || seen.has(record.id)) continue;
          seen.add(record.id);
          records.push(record);
          for (const wake of waiting) wake(record);
          waiting = [];
        }
      }
    } catch {}
  })();

  return {
    records,
    next: () => new Promise((resolve) => waiting.push(resolve)),
    stop: () => watching.abort(),
  };
}

/** Waits for the chat's latest run to be running, and answers its ID. */
export async function running(events: Events): Promise<IdRun> {
  for (;;) {
    const latest = (await events.next()).runs?.at(-1);

    if (latest?.status === "running") return latest.id;
  }
}

/** Waits for the chat's run to show a tool its agent runs, and answers the run's ID. */
export async function runningTool(events: Events): Promise<IdRun> {
  for (;;) {
    const event = await events.next();
    const run = event.runs?.at(-1);

    if (
      run?.status === "running" &&
      event.live?.items.some((item) => item.kind === "tool") === true
    ) {
      return run.id;
    }
  }
}

/** Replaces the chat's user message `entry` with `text`, which starts a run, and waits for it. */
export async function editAndSettle(
  rig: Rig,
  chat: IdChat,
  events: Events,
  entry: IdEntry,
  text: string,
): Promise<{ readonly landed: string[]; readonly run: ChatsRunView }> {
  await rig.server.call("chats.edit", { chat, id: `entry_${crypto.randomUUID()}`, entry, text });

  return settle(rig.server, chat, events);
}

/** The ID of the chat's latest message from the owner. */
export async function lastUserEntry(rig: Rig, chat: IdChat): Promise<IdEntry> {
  const read = await rig.server.call("chats.read", { chat });
  const turn = read.turns?.at(-1);

  if (turn === undefined) throw new Error(`${chat} has no turns.`);

  return turn.id;
}

export { sendTo, settle };
