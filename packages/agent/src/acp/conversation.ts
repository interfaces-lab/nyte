import type {
  ActivityAction,
  ChatsEntry,
  ChatsWrite,
  IdEntry,
  StoreUsage,
} from "@nyte-ai/sdk/server";
import { promptFrom } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { replay } from "../agents/session.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { addUsage } from "../agents/writer.ts";
import type { AgentWriter } from "../agents/writer.ts";
import { RunFailure } from "../run-failure.ts";
import { asked } from "../turn.ts";
import type { Turn } from "../turn.ts";
import type { AcpAgent, Steering } from "./agents.ts";
import { allowOption } from "./client.ts";
import type {
  AcpClient,
  PermissionRequest,
  PromptBlock,
  PromptResult,
  SessionHandler,
  ToolCall,
  ToolContent,
} from "./client.ts";
import { applyThinking, follow, selectModel } from "./config.ts";
import type { SessionView } from "./config.ts";

/** How long an agent may take to answer `initialize`, or to set up a session. */
export const SETUP_TIMEOUT_MS = 60_000;

/** How long an agent may take to end its turn after `session/cancel` before it is killed. */
export const STOP_GRACE_MS = 5000;

/** An agent process kept with its session for a chat's next turn. */
export interface Warm {
  readonly client: AcpClient;
  readonly session: string;
  readonly cwd: string;
  readonly view: SessionView;
  readonly steering?: Steering;
  readonly tools?: AgentTools;
  /** The names of the Nyte tools the session was given. */
  readonly nyteTools: ReadonlySet<string>;
  lastEntry?: IdEntry;
  idle?: NodeJS.Timeout;
}

/** How a turn went: whether a prompt reached the agent, what each prompt answered, and why it failed. */
export interface Talked {
  readonly prompted: boolean;
  readonly results: readonly PromptResult[];
  readonly failed?: unknown;
}

interface Running {
  readonly name: string;
  readonly nyte: boolean;
  content: readonly ToolContent[];
  rawOutput?: unknown;
  shown: string;
  done: boolean;
}

/**
 * Prompts the warm session with what the owner asked, steers in what they send meanwhile, and
 * writes everything the agent does into the run. Never rejects: it says why the turn failed.
 */
export async function talk(
  agent: AcpAgent,
  turn: Turn,
  warm: Warm,
  writer: AgentWriter,
  stopping: AbortSignal,
  fresh: boolean,
): Promise<Talked> {
  const { client, session, view } = warm;
  const running = new Map<string, Running>();
  const prompts = new Set<Promise<PromptResult>>();
  const results: PromptResult[] = [];
  const costBefore = fresh ? 0 : view.cost;
  let plan = "";
  let idle: NodeJS.Timeout | undefined;
  let idleFailure: Error | undefined;
  let cancelled = false;
  let killer: NodeJS.Timeout | undefined;

  const touch = (): void => {
    const timeout = agent.idleTimeoutMs;

    if (timeout === undefined || prompts.size === 0) return;
    clearTimeout(idle);
    idle = setTimeout(() => {
      if ([...running.values()].some((tool) => !tool.done)) {
        touch();

        return;
      }

      idleFailure = new Error(
        `${agent.name} sent nothing for ${spoken(timeout)}, so the turn was ended. Send again to go on.`,
      );
      void client.kill();
    }, timeout);
  };

  const handler: SessionHandler = {
    update(update) {
      touch();
      follow(view, update);

      if (update.type === "text") writer.text(update.text);
      else if (update.type === "thinking") writer.thinking(update.text);
      else if (update.type === "tool") onTool(update.call);
      else if (update.type === "plan") {
        const said = planText(update.entries);

        if (said !== plan) writer.thinking(said);
        plan = said;
      }
    },

    async permission(request) {
      touch();

      return agent.asksUser?.(request) === true
        ? await question(turn, request)
        : allowOption(request.options);
    },
  };

  const onTool = (call: ToolCall): void => {
    let tool = running.get(call.id);

    if (tool === undefined) {
      const own = call.name ?? agent.toolName?.(call) ?? call.kind ?? "tool";
      const nyte = nyteTool(own, warm.nyteTools);

      tool = { name: nyte ?? own, nyte: nyte !== undefined, content: [], shown: "", done: false };
      running.set(call.id, tool);
      writer.tool({ id: call.id, name: tool.name, input: call.rawInput ?? {} });
    } else if (call.rawInput !== undefined) {
      writer.tool({ id: call.id, name: tool.name, input: call.rawInput });
    }

    if (tool.done) return;
    if (call.content !== undefined) tool.content = call.content;
    if (call.rawOutput !== undefined) tool.rawOutput = call.rawOutput;
    const output = joinToolText(tool.content);

    if (output.startsWith(tool.shown) && output !== tool.shown) {
      writer.toolOutput(call.id, output.slice(tool.shown.length));
      tool.shown = output;
    }

    if (call.status !== "completed" && call.status !== "failed") return;
    tool.done = true;
    const edits = collectEdits(tool.content);

    writer.toolResult(call.id, {
      text: resultText(tool),
      outcome: call.status === "failed" ? "error" : "ok",
      edits: tool.nyte ? [...edits, ...(warm.tools?.takeEdits() ?? [])] : edits,
    });
  };

  let unanswered = 0;

  const send = (blocks: readonly PromptBlock[]): void => {
    const prompt = client.prompt(session, blocks);

    unanswered += 1;
    prompts.add(prompt);
    prompt.then(
      (result) => {
        unanswered -= 1;
        results.push(result);
      },
      () => {
        unanswered -= 1;
      },
    );
    touch();
  };

  const deliver = async (entries: readonly ChatsEntry[]): Promise<void> => {
    const users = entries.filter((entry) => entry.message.role === "user");

    if (users.length === 0) return;
    const blocks = toBlocks(await promptFrom(users, turn, { images: client.info.images }));

    if (warm.steering === "extension" && (await client.steer(session, blocks)) === "injected") {
      return;
    }

    send(blocks);
  };

  const stop = (): void => {
    if (prompts.size === 0 || cancelled) return;
    cancelled = true;
    void client.cancel(session).catch(() => undefined);
    killer = setTimeout(() => void client.kill(), STOP_GRACE_MS);
  };

  const listening = client.listen(session, handler);
  let steering: Steerer | undefined;

  warm.tools?.attach(turn);
  stopping.addEventListener("abort", stop, { once: true });

  try {
    if (!(await selectModel(client, session, view, turn.model?.id ?? "", setupOptions(stopping)))) {
      throw new Error(
        `${agent.name} no longer offers the model ${turn.model?.id}. Choose another model, then send again.`,
      );
    }

    await applyThinking(client, session, view, turn.thinking, setupOptions(stopping));
    const prompt = await promptFrom(asked(turn), turn, { images: client.info.images });
    const before = fresh ? replay(turn) : undefined;

    stopping.throwIfAborted();
    send(
      toBlocks(before === undefined ? prompt : { ...prompt, text: `${before}\n\n${prompt.text}` }),
    );

    steering = warm.steering === undefined ? undefined : steerer(turn, deliver);

    for (;;) {
      await settle(prompts);
      if (steering === undefined || stopping.aborted) break;
      await steering.pause();

      if (unanswered === 0) {
        const late = await turn.take();

        if (!late.some((entry) => entry.message.role === "user")) break;
        await deliver(late);
      }

      steering.resume();
    }

    const used = sumUsage(results, costBefore, view.cost);

    if (Object.values(used).some((count) => count !== undefined)) writer.usage(used);
    await writer.finish();

    return { prompted: true, results };
  } catch (error) {
    await writer.finish().catch(() => undefined);

    return {
      prompted: prompts.size > 0,
      results,
      failed: stopping.aborted ? undefined : (idleFailure ?? error),
    };
  } finally {
    await steering?.pause().catch(() => undefined);
    clearTimeout(idle);
    clearTimeout(killer);
    stopping.removeEventListener("abort", stop);
    warm.tools?.attach(undefined);
    listening();
  }
}

function spoken(ms: number): string {
  return ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 1000)} seconds`;
}

export function setupOptions(signal: AbortSignal): { signal: AbortSignal; timeoutMs: number } {
  return { signal, timeoutMs: SETUP_TIMEOUT_MS };
}

function toBlocks(prompt: AgentPrompt): PromptBlock[] {
  return [
    { type: "text", text: prompt.text },
    ...prompt.images.map((image): PromptBlock => ({
      type: "image",
      data: image.base64,
      mimeType: image.mime,
    })),
  ];
}

async function settle(prompts: ReadonlySet<Promise<PromptResult>>): Promise<void> {
  for (;;) {
    const sent = [...prompts];

    await Promise.all(sent);
    if (prompts.size === sent.length) return;
  }
}

interface Steerer {
  pause(): Promise<void>;
  resume(): void;
}

function steerer(turn: Turn, deliver: (entries: readonly ChatsEntry[]) => Promise<void>): Steerer {
  let stop = new AbortController();
  let taking = Promise.resolve();
  let failure: unknown;

  const resume = (): void => {
    const signal = (stop = new AbortController()).signal;

    taking = (async () => {
      while (!signal.aborted) {
        let entries: ChatsEntry[];

        try {
          entries = await turn.take({ wait: true, signal });
        } catch (error) {
          if (signal.aborted) return;

          throw error;
        }

        await deliver(entries);
      }
    })().catch((error: unknown) => {
      failure ??= error;
    });
  };

  resume();

  return {
    async pause() {
      stop.abort();
      await taking;
      if (failure !== undefined) {
        throw failure instanceof Error
          ? failure
          : new Error("Taking the messages sent mid-turn failed.", { cause: failure });
      }
    },
    resume,
  };
}

async function question(turn: Turn, request: PermissionRequest): Promise<string | undefined> {
  const actions: ActivityAction[] = request.options.map((option) => ({
    id: option.optionId,
    label: option.name,
  }));
  const act = await turn.ask(request.title ?? "Choose an option.", actions);

  return request.options.some((option) => option.optionId === act.action) ? act.action : undefined;
}

function nyteTool(name: string, offered: ReadonlySet<string>): string | undefined {
  const bare = name.replace(/^mcp_+/u, "");

  if (!bare.startsWith(TOOLS_SERVER_NAME)) return undefined;
  const tool = bare.slice(TOOLS_SERVER_NAME.length).replace(/^[_.:/-]+/u, "");

  return offered.has(tool) ? tool : undefined;
}

function joinToolText(content: readonly ToolContent[]): string {
  return content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n");
}

function collectEdits(content: readonly ToolContent[]): ChatsWrite[] {
  return content.flatMap((item) =>
    item.type === "diff"
      ? [{ path: item.path, old_text: item.oldText, new_text: item.newText }]
      : [],
  );
}

function resultText(tool: Running): string {
  const output = joinToolText(tool.content);

  if (output !== "") return output;
  if (typeof tool.rawOutput === "string") return tool.rawOutput;
  const edited = collectEdits(tool.content).map((edit) => `Edited ${edit.path}`);

  if (edited.length > 0) return edited.join("\n");

  return tool.rawOutput === undefined || tool.rawOutput === null
    ? ""
    : JSON.stringify(tool.rawOutput);
}

function planText(
  entries: readonly { readonly content: string; readonly status: string }[],
): string {
  const marks: Record<string, string> = { completed: "[x]", in_progress: "[~]" };

  return `Plan:\n${entries.map((entry) => `${marks[entry.status] ?? "[ ]"} ${entry.content}`).join("\n")}\n`;
}

function sumUsage(
  results: readonly PromptResult[],
  costBefore: number | undefined,
  costAfter: number | undefined,
): StoreUsage {
  let used: StoreUsage = {};

  for (const result of results) if (result.usage !== undefined) used = addUsage(used, result.usage);

  return costBefore === undefined || costAfter === undefined || costAfter < costBefore
    ? used
    : { ...used, cost: costAfter - costBefore };
}

/** Why the turn ended short of an answer, when the agent stopped for a reason the owner should know. */
export function endedEarly(agent: AcpAgent, results: readonly PromptResult[]): Error | undefined {
  const reasons = new Set(results.map((result) => result.stopReason));

  if (reasons.has("refusal")) {
    return new RunFailure("provider", `${agent.name} refused to answer this.`);
  }
  if (reasons.has("max_tokens")) {
    return new Error(
      `${agent.name} stopped at its model's output limit before it finished. Send again to let it go on.`,
    );
  }

  if (reasons.has("max_turn_requests")) {
    return new Error(
      `${agent.name} stopped after the most model requests it makes in one turn. Send again to let it go on.`,
    );
  }

  return undefined;
}
