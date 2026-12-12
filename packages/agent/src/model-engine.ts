import { randomUUIDv7 } from "node:crypto";
import { Type } from "typebox";
import type { Models } from "@nyte-ai/ai";
import type { Message, Tool } from "@nyte-ai/ai/types";
import type { ResourcesSection } from "@nyte-ai/sdk/server";
import { runLoop } from "./loop.ts";
import type { Link } from "./link.ts";
import type { AwakeClock } from "./loop.ts";
import type { Engine } from "./manager.ts";
import {
  partsFrom,
  steeredFrom,
  summaryMessage,
  toolResultFrom,
  transcriptFrom,
  transcriptText,
} from "./transcript.ts";
import { titleChat } from "./titles.ts";
import type { Turn } from "./turn.ts";

export interface ModelEngineOptions {
  /** Where the model, its provider's account and the call to it come from. */
  readonly models: Models;
  /** Called when a run has ended, after which a subscription's limits may have changed. */
  readonly onRunEnd?: () => void;
  /** Resolves once the catalog is loaded. Every run waits for it. */
  readonly ready?: () => Promise<unknown>;
  /**
   * The system prompt. Without it, the base sentence and the workspace root are merged with the
   * claim's instructions by order, each in a tag of its order and ID, as the old server wrote them.
   */
  readonly instructions?: (turn: Turn) => string;
  /** What retries are timed by, for a test that mustn't wait. */
  readonly clock?: AwakeClock;
  /**
   * The worker's connection outside a run. With it, a chat that still has the title its first
   * message gave it is named by its model beside the run.
   */
  readonly link?: Link;
}

/**
 * Nyte's own engine: the loop, calling the model the run was claimed with through `packages/ai`,
 * and running every tool on the server. It saves each response before its tools run, and what the model was writing shows
 * meanwhile. A call the loop refuses to run is recorded as a result of the engine's own.
 */
export function modelEngine(options: ModelEngineOptions): Engine {
  const { models } = options;

  return {
    name: "nyte",
    answers: (model) => models.getProvider(model.provider)?.api !== undefined,

    async run(turn, signal) {
      await options.ready?.();

      if (turn.model === undefined) throw new Error("The run names no model.");

      const model = models.getModel(turn.model.provider, turn.model.id);

      if (model === undefined) {
        throw new Error(
          `The model ${turn.model.provider}/${turn.model.id} isn't in the catalog. Choose another, then send again.`,
        );
      }

      if (options.link !== undefined && turn.untitled === true && turn.compaction === undefined) {
        void titleChat({ models, model, link: options.link, turn }).catch((error: unknown) => {
          console.error(
            `naming ${turn.chat.id} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      }

      const reasoning = turn.thinking === "off" ? undefined : turn.thinking;

      const summarize = async (
        transcript: readonly Message[],
        aborting: AbortSignal,
        asked = "",
      ) => {
        const written = await models.completeSimple(
          model,
          {
            systemPrompt:
              asked === ""
                ? SUMMARY_INSTRUCTIONS
                : `${SUMMARY_INSTRUCTIONS}\n\nThe user asked the summary to: ${asked}`,
            messages: [
              {
                role: "user",
                content: transcriptText(transcript, model.contextWindow * CHARACTERS_A_TOKEN),
                timestamp: Date.now(),
              },
            ],
          },
          { signal: aborting, sessionId: turn.chat.id },
        );

        const summary = written.content
          .map((part) => (part.type === "text" ? part.text : ""))
          .join("")
          .trim();

        if (written.stopReason === "error" || summary === "") {
          throw new Error(
            `The chat couldn't be summarized: ${written.errorMessage ?? "the model wrote no summary"}`,
          );
        }

        await turn.compact(summary);

        return summary;
      };

      if (turn.compaction !== undefined) {
        await summarize(
          await transcriptFrom(turn.history, turn),
          signal,
          turn.compaction.instructions,
        );

        return;
      }

      const systemPrompt = (options.instructions ?? defaultInstructions)(turn);
      const tools = (await turn.tools())
        .filter((tool) => tool.exposure !== "code")
        .map((tool): Tool => ({
          name: tool.name,
          description: tool.description,
          parameters: Type.Unsafe(tool.input),
        }));
      let liveItems = new Map<string, string>();

      try {
        await runLoop(
          await transcriptFrom(turn.history, turn),
          {
            respond: (transcript, aborting) =>
              models.streamSimple(
                model,
                { systemPrompt, tools, messages: [...transcript] },
                { signal: aborting, reasoning, sessionId: turn.chat.id },
              ),

            show({ kind, contentIndex, text }) {
              const block = `${kind}:${contentIndex}`;
              const item = liveItems.get(block) ?? `${kind}_${randomUUIDv7()}`;

              liveItems.set(block, item);
              turn.progress(item, kind, text);
            },

            retrying(attempt, delayMs, error) {
              liveItems.clear();
              turn.progress(
                `retry_${attempt}`,
                "retry",
                `Trying again in ${Math.ceil(delayMs / 1000)} s: ${error}`,
              );
            },

            async save(message) {
              const parts = partsFrom(message);

              liveItems = new Map();
              if (parts.length > 0) {
                await turn.append(parts, {
                  input: message.usage.input,
                  output: message.usage.output,
                  cache_read: message.usage.cacheRead,
                  cache_write: message.usage.cacheWrite,
                  cost: message.usage.cost.total,
                });
              }
            },

            async callTool(call) {
              return toolResultFrom(await turn.callTool(call.id), Date.now(), turn);
            },

            async refuseTool(call, reason) {
              const refused = await turn.result({ call: call.id, text: reason, outcome: "error" });

              return toolResultFrom(refused.message, Date.now(), turn);
            },

            async takeSteered() {
              return steeredFrom(await turn.take(), turn);
            },

            async compact(transcript, aborting) {
              return [summaryMessage(await summarize(transcript, aborting))];
            },
          },
          signal,
          { contextWindow: model.contextWindow, clock: options.clock },
        );
      } finally {
        options.onRunEnd?.();
      }
    },
  };
}

const CHARACTERS_A_TOKEN = 2;

const SUMMARY_INSTRUCTIONS = `You are summarizing a conversation between a user and a coding agent, because it has grown too long for the agent to keep reading. The agent will go on from your summary alone, so write everything it needs and nothing else.

Write:
- What the user asked for, in their words where they matter, and the latest request in full.
- What has been done: files read, created and changed, with their paths, commands run and what they showed.
- What was decided, and why.
- What is still to do, starting with the very next step.

Write plain text. Do not address the user, and do not call any tool.`;

function defaultInstructions(turn: Turn): string {
  const { sections = [], system, append } = turn.instructions ?? {};
  const folder = turn.chat.folder;

  const own: ResourcesSection[] = [
    {
      id: "system-prompt",
      order: 0,
      text: "You are a coding agent running inside Nyte, working in the user's workspace.",
    },
    ...(folder === undefined
      ? []
      : [
          {
            id: "cwd",
            order: 100,
            text: `The workspace root is ${folder}. Tool paths are relative to it.`,
          },
        ]),
  ];

  const body =
    system ??
    [...own, ...sections]
      .toSorted((left, right) => left.order - right.order || left.id.localeCompare(right.id))
      .map((section) => {
        const tag = `${String(section.order).padStart(4, "0")}-${section.id}`;

        return `<${tag}>\n${section.text}\n</${tag}>`;
      })
      .join("\n\n");

  return [body, append ?? ""].filter((part) => part !== "").join("\n\n");
}
