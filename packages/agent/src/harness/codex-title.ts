import type { ModelsModel } from "@nyte-ai/sdk/server";
import type { RpcProcess } from "../agents/rpc-process.ts";
import { nonEmpty, record, str, untilAborted } from "../read.ts";
import type { Json } from "../read.ts";
import type { TitleWriter } from "../titles.ts";

const SMALL_MODELS = ["gpt-6-luna", "gpt-5.6-luna"] as const;
const START_TIMEOUT_MS = 30_000;

/** Writes titles in Codex's running process, apart from the chat's own thread. */
export function codexTitles(options: {
  readonly request: RpcProcess["request"];
  readonly models: (signal: AbortSignal) => Promise<readonly ModelsModel[]>;
}): { readonly hear: (method: string, sent: Json) => boolean; readonly write: TitleWriter } {
  const { request } = options;
  // WARNING: ended threads stay listed, as Codex can still tell of one, which would then be taken for a subagent.
  const threads = new Map<string, { readonly done: PromiseWithResolvers<void>; text: string }>();

  return {
    hear(method, sent) {
      const thread = threads.get(str(sent["threadId"]) ?? "");

      if (thread === undefined) return false;
      const item = record(sent["item"]);

      if (method === "item/completed" && item?.["type"] === "agentMessage") {
        thread.text = str(item["text"]) ?? "";
      }
      if (method === "turn/completed") {
        const turn = record(sent["turn"]);

        if (turn?.["status"] === "completed") thread.done.resolve();
        else {
          const reason = nonEmpty(record(turn?.["error"])?.["message"]) ?? "no reason given";

          thread.done.reject(new Error(`Codex wrote no title: ${reason}`));
        }
      }

      return true;
    },

    async write({ system, text }, signal) {
      const offered = await options.models(signal);
      const model = SMALL_MODELS.map((id) => offered.find((each) => each.id === id)).find(
        (each) => each !== undefined,
      );

      if (model === undefined) return undefined;
      const started = record(
        await request(
          "thread/start",
          {
            model: model.id,
            ephemeral: true,
            threadSource: "thread_title",
            // WARNING: without this the thread gets the owner's instructions, MCP servers and Codex's own tools.
            isolatedDynamicTools: true,
            dynamicTools: [],
            environments: [],
            approvalPolicy: "never",
            sandbox: "read-only",
            baseInstructions: system,
            developerInstructions: "Reply with only the title.",
          },
          { signal, timeoutMs: START_TIMEOUT_MS },
        ),
      );
      const id = nonEmpty(record(started?.["thread"])?.["id"]);

      if (id === undefined) return undefined;
      try {
        if (started?.["isolatedDynamicTools"] !== true || started["model"] !== model.id) {
          return undefined;
        }
        const thread = { done: Promise.withResolvers<void>(), text: "" };

        void thread.done.promise.catch(() => undefined);
        threads.set(id, thread);
        await request(
          "turn/start",
          {
            threadId: id,
            input: [{ type: "text", text, text_elements: [] }],
            effort: model.thinking?.[0],
          },
          { signal, timeoutMs: START_TIMEOUT_MS },
        );
        await untilAborted(thread.done.promise, signal);

        return thread.text;
      } finally {
        void request("thread/unsubscribe", { threadId: id }).catch(() => undefined);
      }
    },
  };
}
