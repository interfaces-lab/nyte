import { ServerError } from "@nyte-ai/sdk/server";
import type { IdChat } from "@nyte-ai/sdk/server";
import { agentWriter } from "../agents/writer.ts";
import type { AgentWriterTurn } from "../agents/writer.ts";
import type { Link } from "../link.ts";
import { holdRun } from "../manager.ts";
import type { Engine } from "../manager.ts";
import { errorMessage } from "../read.ts";
import type { Turn } from "../turn.ts";
import type { SubagentChat, SubagentEnd, SubagentStart } from "./harness.ts";
import { continueRun } from "./session.ts";

interface Shown {
  readonly opened: Promise<IdChat | undefined>;
  readonly held: Promise<void>;
}

/** Gives each subagent an agent runs inside itself a chat below the agent's own, with a run that is held while it works. */
export function subagentChats(options: {
  readonly link: Link;
  readonly chat: IdChat;
  readonly name: string;
  readonly stop: (id: string) => Promise<void>;
  readonly signal: AbortSignal;
  readonly log: (line: string) => void;
}): (id: string, start: SubagentStart) => SubagentChat {
  const { link, chat, name, stop, signal: closing, log } = options;
  const shown = new Map<string, Shown>();

  return (id, start) => {
    const before = shown.get(id);
    const turn = Promise.withResolvers<Turn>();
    const ended = Promise.withResolvers<SubagentEnd>();
    const writer = agentWriter(once(turn.promise));
    let told = false;
    let runSignal: AbortSignal | undefined;
    let saving: Promise<void> | undefined;

    const record = async (error: string | undefined): Promise<void> => {
      try {
        await writer.finish();
        const opened = await turn.promise;

        await opened.recordOutcome(error);
      } catch (cause) {
        const endedAlready =
          closing.aborted ||
          runSignal?.aborted === true ||
          (cause instanceof ServerError && cause.code === "ended");

        if (!endedAlready) {
          log(`couldn't save ${start.title}'s pending outcome: ${errorMessage(cause)}`);
        }
      }
    };

    const engine: Engine = {
      name,
      answers: () => true,
      told: () => told,
      async run(opened, signal) {
        runSignal = signal;
        const stopped = (): void => {
          void stop(id).catch(() => undefined);
          ended.resolve({ told: true });
        };

        signal.addEventListener("abort", stopped);
        turn.resolve(opened);
        const end = await ended.promise;

        signal.removeEventListener("abort", stopped);

        told = end.told;
        await saving;
        await writer.finish();
        if (end.error !== undefined) throw new Error(end.error);
      },
    };

    const held = (async () => {
      await before?.held;
      const resumed = await before?.opened;

      if (resumed !== undefined) {
        await continueRun(
          { link, signal: closing, log },
          { chat: resumed, background: start.background },
          engine,
        );

        return;
      }
      const server = await link.server(closing);
      const parent = start.parent === undefined ? undefined : shown.get(start.parent);

      await holdRun(
        { server, signal: closing, log },
        server.watch(
          "runs.delegate",
          {
            chat: (await parent?.opened) ?? chat,
            call: start.call,
            title: start.title,
            model: start.model,
            task: start.task,
            background: start.background,
          },
          { signal: closing },
        ),
        engine,
      );
    })().catch((error: unknown) => {
      turn.reject(error);
      if (!closing.aborted) {
        log(`the subagent ${start.title} has no chat to show: ${errorMessage(error)}`);
      }
    });
    const subagent: Shown = {
      // WARNING: a chat that is known is told at once, as its next run waits for one the owner has going there.
      opened: (async () => {
        const known = await before?.opened;

        return (
          known ??
          turn.promise.then(
            (opened) => opened.chat.id,
            () => undefined,
          )
        );
      })(),
      held,
    };

    shown.set(id, subagent);

    return {
      writer,
      opened: subagent.opened,
      finished: (error) => (saving ??= record(error)),
      end: ended.resolve,
    };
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
    spend: async (usage) => (await turn).spend(usage),
  };
}
