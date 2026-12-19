import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ActivityRecord,
  ChatsMessage,
  IdChat,
  IdEntry,
  IdRun,
  StoreModel,
} from "@nyte-ai/sdk/server";
import type { Events } from "./chats.ts";
import type { Rig } from "./rig.ts";

export const FAKE_CLAUDE = fileURLToPath(new URL("fixtures/fake-claude.mjs", import.meta.url));
export const FAKE_CODEX = fileURLToPath(
  new URL("fixtures/fake-codex-app-server.mjs", import.meta.url),
);
export const FAKE_ACP = fileURLToPath(new URL("fixtures/fake-acp-agent.mjs", import.meta.url));

/** A message a fake agent sent or was sent, as it logs it. */
export interface Sent {
  readonly agent?: string;
  readonly id?: string | number;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: Record<string, unknown>;
}

export const tempFolder = (): string => realpathSync(mkdtempSync(join(tmpdir(), "nyte-agent-")));
export const claudeModel = (id = "haiku"): StoreModel => ({ provider: "claude-code", id });
export const codexModel = (id = "fake-mini"): StoreModel => ({ provider: "codex-cli", id });

export const readLog = (file: string): Sent[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line): Sent => JSON.parse(line))
    : [];

/**
 * Watches the rig's activity for records that wait on the owner. `records` holds each one once,
 * `next` waits for the next, and `stop` ends the watch.
 */
export function watchBlocked(active: Rig) {
  const records: ActivityRecord[] = [];
  const watching = new AbortController();
  const seen = new Set<string>();
  let waiting: ((record: ActivityRecord) => void)[] = [];

  void (async () => {
    try {
      for await (const { records: shown } of active.server.watch(
        "activity.watch",
        {},
        { signal: AbortSignal.any([watching.signal, active.signal]) },
      )) {
        for (const record of shown) {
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
    next: () => new Promise<ActivityRecord>((resolve) => waiting.push(resolve)),
    stop: () => watching.abort(),
  };
}

/** Waits until the chat's run is working: it is running and shows what the agent does. */
export async function working(events: Events): Promise<IdRun> {
  for (;;) {
    const event = await events.next();
    const run = event.runs?.at(-1);

    if (run?.status === "running" && (event.live?.items.length ?? 0) > 0) return run.id;
  }
}

/** Reads the tool results of a chat's turns, oldest first. */
export async function toolResults(rig: Rig, chat: IdChat): Promise<ChatsMessage[]> {
  const { turns } = await rig.server.call("chats.read", { chat });
  const ids: IdEntry[] = [];

  for (const turn of turns ?? []) {
    const { steps } = await rig.server.call("work.list", { chat, turn: turn.id });

    for (const step of steps ?? []) if (step.result !== undefined) ids.push(step.result);
  }

  const messages = await Promise.all(
    ids.map(
      async (entry) => (await rig.server.call("entries.read", { chat, entry })).entry.message,
    ),
  );

  return messages.filter((message) => message.role === "tool");
}
