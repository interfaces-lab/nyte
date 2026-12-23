import type { IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { agentWriter } from "../agents/writer.ts";
import type { AgentWriterTurn } from "../agents/writer.ts";
import type { Link } from "../link.ts";
import { continueChat, delegateChat } from "../manager.ts";
import type { Engine } from "../manager.ts";
import { errorMessage } from "../read.ts";
import type { Turn } from "../turn.ts";
import type { SubagentChat, SubagentEnd, SubagentStart } from "./harness.ts";

const CLOSE_GRACE_MS = 5000;

interface Shown {
  readonly opened: Promise<IdChat | undefined>;
  readonly held: Promise<void>;
  readonly end: (ended: SubagentEnd) => void;
  lastEntry: IdEntry | undefined;
}

export interface SubagentChats {
  open(id: string, start: SubagentStart): SubagentChat;
  close(): void;
}

/** Gives each subagent an agent runs inside itself a chat below the agent's own, with a run that is held while it works. */
export function subagentChats(options: {
  readonly link: Link;
  readonly chat: IdChat;
  readonly name: string;
  readonly stop: (id: string) => Promise<void>;
  readonly log: (line: string) => void;
}): SubagentChats {
  const { link, chat, name, stop, log } = options;
  const shown = new Map<string, Shown>();
  const closing = new AbortController();

  return {
    open(id, start) {
      const before = shown.get(id);
      const turn = Promise.withResolvers<Turn>();
      const ended = Promise.withResolvers<SubagentEnd>();
      const writer = agentWriter(once(turn.promise));
      let told = false;

      const engine: Engine = {
        name,
        answers: () => true,
        told: () => told,
        async run(opened, signal) {
          const stopped = (): void => {
            void stop(id).catch(() => undefined);
            ended.resolve({ told: true });
          };

          signal.addEventListener("abort", stopped);
          turn.resolve(opened);
          const end = await ended.promise;

          signal.removeEventListener("abort", stopped);

          told = end.told;
          await writer.finish();
          subagent.lastEntry = opened.lastEntry();
          if (end.error !== undefined) throw new Error(end.error);
        },
      };

      const held = (async () => {
        await before?.held;
        const server = await link.server(closing.signal);
        const manager = { server, signal: closing.signal, log };
        const resumed = await before?.opened;

        if (resumed !== undefined) {
          await continueChat(
            manager,
            { chat: resumed, after: before?.lastEntry, background: start.background },
            engine,
          );

          return;
        }
        const parent = start.parent === undefined ? undefined : shown.get(start.parent);

        await delegateChat(
          manager,
          {
            chat: (await parent?.opened) ?? chat,
            call: start.call,
            title: start.title,
            model: start.model,
            task: start.task,
            background: start.background,
          },
          engine,
        );
      })().catch((error: unknown) => {
        turn.reject(error);
        if (!closing.signal.aborted) {
          log(`the subagent ${start.title} has no chat to show: ${errorMessage(error)}`);
        }
      });
      const subagent: Shown = {
        opened: turn.promise.then(
          (opened) => opened.chat.id,
          () => undefined,
        ),
        held,
        end: ended.resolve,
        lastEntry: before?.lastEntry,
      };

      shown.set(id, subagent);

      return { writer, opened: subagent.opened, end: subagent.end };
    },

    close() {
      for (const subagent of shown.values()) {
        subagent.end({ error: `${name} closed before this finished.`, told: false });
      }
      const abort = (): void => closing.abort();

      setTimeout(abort, CLOSE_GRACE_MS).unref();
      void Promise.allSettled([...shown.values()].map((subagent) => subagent.held)).then(abort);
    },
  };
}

function once(turn: Promise<Turn>): AgentWriterTurn {
  let opened: Turn | undefined;

  void turn.then(
    (ready) => {
      opened = ready;
    },
    () => undefined,
  );

  return {
    progress: (...shown) => opened?.progress(...shown),
    append: async (...said) => (await turn).append(...said),
    result: async (result) => (await turn).result(result),
    compact: async (summary) => (await turn).compact(summary),
  };
}
