import { setTimeout as sleep } from "node:timers/promises";
import type { IdChat, Params } from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import type { BackgroundReport } from "./harness.ts";

const UPDATE_EVERY_MS = 250;
const ID_BYTES = 256;
const TEXT_CHARS = 250;

interface Held {
  next: BackgroundReport | undefined;
  shown: AbortController | undefined;
  publishing: boolean;
}

export interface BackgroundRecords {
  report(task: string, report: BackgroundReport | undefined): void;
  close(): void;
}

const APPS = { command: "job", workflow: "subagent" } as const;

/**
 * Shows the commands and workflows an agent runs itself as activity records of its chat. The records
 * belong to the agent's session, not to a run, because these go on after the run that started them.
 */
export function backgroundRecords(options: {
  readonly link: Link;
  readonly chat: IdChat;
  readonly stop: (task: string) => Promise<void>;
}): BackgroundRecords {
  const { link, chat, stop } = options;
  const held = new Map<string, Held>();
  const closing = new AbortController();

  const publish = async (task: string, record: Held): Promise<void> => {
    record.publishing = true;

    try {
      while (record.next !== undefined && !closing.signal.aborted) {
        const { kind, state, title, msg } = record.next;
        const before = record.shown;
        const shown = new AbortController();
        const params = {
          id: `${chat}/task_${task}`.slice(0, ID_BYTES),
          app: APPS[kind],
          state,
          title: title.slice(0, TEXT_CHARS),
          ...(msg === undefined ? {} : { msg: msg.slice(0, TEXT_CHARS) }),
          chat,
          ...(state === "working" ? { actions: [{ id: "stop", label: "Stop" }] } : {}),
        } satisfies Params<"activity.notify">;

        record.next = undefined;
        record.shown = shown;
        const server = await link.server(closing.signal);

        void (async () => {
          for await (const act of server.watch("activity.notify", params, {
            signal: AbortSignal.any([closing.signal, shown.signal]),
          })) {
            if (act.action === "stop") await stop(task).catch(() => undefined);
          }
        })().catch(() => undefined);
        // WARNING: ending the old call before the server has the new one takes the row away for a moment.
        await sleep(UPDATE_EVERY_MS, undefined, { signal: closing.signal });
        before?.abort();
      }
    } catch (error) {
      if (!closing.signal.aborted) throw error;
    } finally {
      record.publishing = false;
    }
  };

  return {
    report(task, report) {
      const record = held.get(task) ?? { next: undefined, shown: undefined, publishing: false };

      held.set(task, record);
      if (report === undefined) {
        held.delete(task);
        record.next = undefined;
        record.shown?.abort();

        return;
      }
      record.next = report;
      if (!record.publishing) void publish(task, record).catch(() => undefined);
    },

    close() {
      closing.abort();
    },
  };
}
