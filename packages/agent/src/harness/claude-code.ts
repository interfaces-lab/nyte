import { randomUUID } from "node:crypto";
import os from "node:os";
import type {
  EffortLevel,
  ModelInfo,
  Options,
  PermissionResult,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { ModelsModel, StoreFailure, StoreThinking, StoreUsage } from "@nyte-ai/sdk/server";
import { agentEnv, findExecutable } from "../agents/find.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import { RunFailure } from "../run-failure.ts";
import { VERSION } from "../version.ts";
import type {
  DetectOptions,
  Detected,
  Harness,
  HarnessSession,
  SessionOptions,
  TurnSink,
} from "./harness.ts";
import {
  askOwner,
  fields,
  readCommandJson,
  readList,
  readNumber,
  describeError,
  readRecords,
  readString,
  toThinking,
} from "./harness.ts";

/** A running `query` of the Claude Agent SDK, as far as Nyte uses one. */
export interface ClaudeRun extends AsyncIterable<unknown> {
  interrupt(): Promise<unknown>;
  setModel(model?: string): Promise<void>;
  applyFlagSettings(settings: { effortLevel?: EffortLevel | null }): Promise<void>;
  initializationResult(): Promise<{ readonly models: readonly ModelInfo[] }>;
  close(): void;
}

/** The SDK's `query`, which a test replaces with a fake. */
export type ClaudeQuery = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => ClaudeRun;

export interface ClaudeCodeOptions {
  /** The `claude` executable. Found on PATH and in the usual install folders without it. */
  readonly executable?: string;
  /** Stands in for the SDK's `query`, for a test. The installed SDK's without it. */
  readonly query?: ClaudeQuery;
  /** The worker's user ID, for a test. The process's own without it. */
  readonly uid?: () => number;
}

export const ROOT_REFUSAL =
  "Claude Code refuses to skip permissions when it runs as root, and Nyte runs harness agents in full-access mode only. Run Nyte as a normal user, then send again.";

const NOT_INSTALLED =
  "Claude Code isn't installed. Install it from https://code.claude.com, then refresh the models.";

const SIGNED_OUT =
  "Claude Code isn't signed in. Run `claude` in a terminal and sign in, then refresh the models.";

const START_TIMEOUT_MS = 60_000;

const STATUS_TIMEOUT_MS = 15_000;

const CLOSE_GRACE_MS = 5000;

const STDERR_KEPT = 4000;

const EFFORTS: readonly EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

const API_DEFAULT_EFFORT: StoreThinking = "high";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

const NYTE_TOOL_PREFIX = `mcp__${TOOLS_SERVER_NAME}__`;

const FAILURES: Readonly<Record<string, StoreFailure>> = {
  authentication_failed: "auth",
  oauth_org_not_allowed: "auth",
  account_on_hold: "auth",
  verification_required: "auth",
  billing_error: "quota",
  rate_limit: "rate_limit",
  overloaded: "overloaded",
  model_not_found: "provider",
  server_error: "provider",
  invalid_request: "provider",
  max_output_tokens: "provider",
};

/** Claude Code, driven through the Claude Agent SDK. */
export function claudeCode(options: ClaudeCodeOptions = {}): Harness {
  const uid = options.uid ?? (() => process.getuid?.() ?? -1);
  const loadQuery = async (): Promise<ClaudeQuery> => options.query ?? (await sdkQuery());
  const refusesRoot = (env: NodeJS.ProcessEnv): boolean => uid() === 0 && env["IS_SANDBOX"] !== "1";

  return {
    id: "claude-code",
    name: "Claude Code",
    steers: true,
    images: true,

    async detect({ env, signal }: DetectOptions): Promise<Detected> {
      const claude = findExecutable(options.executable ?? "claude", env);

      if (claude === undefined) return { unlisted: NOT_INSTALLED };
      if (refusesRoot(env)) return { unlisted: ROOT_REFUSAL, problem: true };
      if ((await signedIn(claude, env, signal)) === false) {
        return { unlisted: SIGNED_OUT, signedOut: true };
      }

      const query = await loadQuery();
      const quiet = Promise.withResolvers<void>();
      const run = query({
        prompt: silent(quiet.promise),
        options: {
          pathToClaudeCodeExecutable: claude,
          cwd: env["HOME"] ?? os.homedir(),
          env: agentEnv(env, { CLAUDE_AGENT_SDK_CLIENT_APP: `nyte/${VERSION}` }),
          persistSession: false,
        },
      });

      try {
        const { models } = await within(run.initializationResult(), START_TIMEOUT_MS, signal);

        if (models.length === 0) return { unlisted: SIGNED_OUT, signedOut: true };

        return { models: models.map((model) => toModel(model)) };
      } finally {
        quiet.resolve();
        run.close();
      }
    },

    async open(session: SessionOptions): Promise<HarnessSession> {
      const claude = findExecutable(options.executable ?? "claude", session.env);

      if (claude === undefined) throw new Error(NOT_INSTALLED);
      if (refusesRoot(session.env)) throw new RunFailure("runner", ROOT_REFUSAL);

      const query = await loadQuery();

      try {
        return await start(query, claude, session, true);
      } catch (error) {
        if (session.tools === undefined || error instanceof RunFailure) throw error;
        session.log(
          `Claude Code didn't start with Nyte's tools, so it goes on without them: ${describeError(error)}`,
        );

        return start(query, claude, session, false);
      }
    },
  };
}

async function sdkQuery(): Promise<ClaudeQuery> {
  const sdk = await import("@anthropic-ai/claude-agent-sdk");

  return sdk.query;
}

async function signedIn(
  claude: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<boolean | undefined> {
  const status = await readCommandJson(claude, ["auth", "status"], {
    env: agentEnv(env),
    signal,
    timeoutMs: STATUS_TIMEOUT_MS,
  });
  const loggedIn = status?.["loggedIn"];

  return typeof loggedIn === "boolean" ? loggedIn : undefined;
}

function silent(until: Promise<void>): AsyncIterable<SDKUserMessage> {
  return {
    [Symbol.asyncIterator]: () => ({
      async next(): Promise<IteratorResult<SDKUserMessage>> {
        await until;

        return { done: true, value: undefined };
      },
    }),
  };
}

function toModel(model: ModelInfo): ModelsModel {
  const levels = (model.supportedEffortLevels ?? []).flatMap((level) => {
    const thinking = toThinking(level);

    return thinking === undefined ? [] : [thinking];
  });

  return {
    id: model.value,
    name: model.displayName,
    context_window: 0,
    max_tokens: 0,
    images: true,
    ...(levels.length === 0
      ? {}
      : {
          thinking: levels,
          default_thinking: levels.includes(API_DEFAULT_EFFORT)
            ? API_DEFAULT_EFFORT
            : levels.at(-1),
        }),
  };
}

function toEffort(thinking: StoreThinking | undefined): EffortLevel | undefined {
  return EFFORTS.find((effort) => effort === thinking);
}

async function within<Value>(
  work: Promise<Value>,
  ms: number,
  signal?: AbortSignal,
): Promise<Value> {
  const limit = AbortSignal.any([
    AbortSignal.timeout(ms),
    ...(signal === undefined ? [] : [signal]),
  ]);
  const gaveUp = Promise.withResolvers<never>();
  const giveUp = (): void =>
    gaveUp.reject(
      signal?.aborted === true
        ? signal.reason
        : new Error(`Claude Code didn't answer in ${ms / 1000} s.`),
    );

  limit.addEventListener("abort", giveUp, { once: true });

  try {
    return await Promise.race([work, gaveUp.promise]);
  } finally {
    limit.removeEventListener("abort", giveUp);
  }
}

interface Inbox {
  readonly messages: AsyncIterable<SDKUserMessage>;
  push(message: SDKUserMessage): void;
  end(): void;
}

function inbox(): Inbox {
  const queued: SDKUserMessage[] = [];
  let wake = Promise.withResolvers<void>();
  let ended = false;

  async function* messages(): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      const next = queued.shift();

      if (next !== undefined) {
        yield next;

        continue;
      }

      if (ended) return;
      await wake.promise;
      wake = Promise.withResolvers<void>();
    }
  }

  return {
    messages: messages(),
    push(message) {
      queued.push(message);
      wake.resolve();
    },
    end() {
      ended = true;
      wake.resolve();
    },
  };
}

function userMessage(input: AgentPrompt, uuid: SDKUserMessage["uuid"]): SDKUserMessage {
  const images = input.images.flatMap((image) => {
    const mediaType = IMAGE_TYPES.find((type) => type === image.mime);

    return mediaType === undefined
      ? []
      : [
          {
            type: "image" as const,
            source: { type: "base64" as const, media_type: mediaType, data: image.base64 },
          },
        ];
  });
  const text = input.text === "" && images.length === 0 ? " " : input.text;

  return {
    type: "user",
    message: {
      role: "user",
      content: [...(text === "" ? [] : [{ type: "text" as const, text }]), ...images],
    },
    parent_tool_use_id: null,
    uuid,
  };
}

interface Going {
  readonly sink: TurnSink;
  readonly pending: Set<string>;
  readonly streamed: Set<string>;
  readonly names: Map<string, string>;
  readonly done: PromiseWithResolvers<void>;
  streaming: string | undefined;
  interrupted: boolean;
  error: string | undefined;
}

async function start(
  query: ClaudeQuery,
  claude: string,
  session: SessionOptions,
  withTools: boolean,
): Promise<HarnessSession> {
  const input = inbox();
  let stderr = "";
  let id = session.resume;
  let gone = false;
  let lost: unknown;
  let going: Going | undefined;
  let model = session.model;
  let effort = toEffort(session.thinking);
  let costSoFar: number | undefined = session.resume === undefined ? 0 : undefined;

  const ask = async (tool: string, asked: Record<string, unknown>): Promise<PermissionResult> => {
    if (tool !== "AskUserQuestion") return { behavior: "allow", updatedInput: asked };
    const sink = going?.sink;

    if (sink === undefined) return { behavior: "deny", message: "No one is there to answer." };
    const answers = await answerQuestions(sink, asked);

    return answers === undefined
      ? { behavior: "deny", message: "The user dismissed the question." }
      : { behavior: "allow", updatedInput: { ...asked, answers } };
  };

  const run = query({
    prompt: input.messages,
    options: {
      pathToClaudeCodeExecutable: claude,
      cwd: session.cwd,
      env: { ...session.env, CLAUDE_AGENT_SDK_CLIENT_APP: `nyte/${VERSION}` },
      model: session.model,
      effort,
      resume: session.resume,
      persistSession: session.ephemeral !== true,
      systemPrompt: { type: "preset", preset: "claude_code" },
      tools: { type: "preset", preset: "claude_code" },
      settingSources: ["user", "project", "local"],
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      // WARNING: The SDK warns on every session that bypassPermissions shadows this callback. That is wrong for AskUserQuestion: Claude Code still sends it here, and this is how its question reaches the owner. Don't remove it.
      canUseTool: (tool, asked) => ask(tool, asked),
      includePartialMessages: true,
      // WARNING: the flag the SDK sends for `thinking.display`; setting `thinking` instead forces a thinking type some models refuse.
      extraArgs: { "thinking-display": "summarized" },
      ...(withTools && session.tools !== undefined
        ? {
            mcpServers: {
              [TOOLS_SERVER_NAME]: {
                type: "http",
                url: session.tools.url,
                headers: { Authorization: `Bearer ${session.tools.token}` },
              },
            },
          }
        : {}),
      stderr: (text) => {
        stderr = (stderr + text).slice(-STDERR_KEPT);
      },
    },
  });

  const failure = (error: unknown): Error => {
    const said = `${describeError(error)}\n${stderr}`;

    if (refusedAsRoot(said)) return new RunFailure("runner", ROOT_REFUSAL);
    const tail = stderr.trim().split("\n").slice(-6).join("\n");

    return new Error(
      `Claude Code stopped before the turn ended: ${describeError(error)}${tail === "" ? "" : `\n${tail}`}`,
    );
  };

  const handle = (message: unknown): void => {
    const sent = fields(message);

    if (sent === undefined) return;
    id = readString(sent["session_id"]) ?? id;
    const turn = going;

    if (turn === undefined) return;

    switch (sent["type"]) {
      case "stream_event":
        if (sent["parent_tool_use_id"] === null) streamed(turn, fields(sent["event"]));
        break;
      case "assistant":
        assistant(turn, sent);
        break;
      case "user":
        toolResults(turn, sent);
        break;
      case "system":
        system(turn, sent);
        break;
      case "result":
        costSoFar = ended(turn, sent, costSoFar);
        break;
    }
  };

  const pumped = (async () => {
    try {
      for await (const message of run) handle(message);
    } catch (error) {
      lost = error;
    } finally {
      gone = true;
      input.end();
      going?.done.reject(failure(lost ?? new Error("its process ended")));
    }
  })();

  try {
    await within(run.initializationResult(), START_TIMEOUT_MS);
  } catch (error) {
    run.close();
    input.end();
    await within(pumped, CLOSE_GRACE_MS).catch(() => undefined);

    throw failure(error);
  }

  return {
    get id() {
      return id;
    },

    get gone() {
      return gone;
    },

    async configure(wanted, thinking) {
      if (wanted !== model) {
        await run.setModel(wanted);
        model = wanted;
      }

      const wantedEffort = toEffort(thinking);

      if (wantedEffort !== undefined && wantedEffort !== effort) {
        await run.applyFlagSettings({ effortLevel: wantedEffort });
        effort = wantedEffort;
      }
    },

    async prompt(prompt, sink) {
      if (gone) throw failure(lost ?? new Error("its process ended"));
      if (going !== undefined) throw new Error("Claude Code is already answering a prompt.");
      const uuid = randomUUID();
      const turn: Going = {
        sink,
        pending: new Set([uuid]),
        streamed: new Set(),
        names: new Map(),
        done: Promise.withResolvers<void>(),
        streaming: undefined,
        interrupted: false,
        error: undefined,
      };

      going = turn;
      input.push(userMessage(prompt, uuid));

      try {
        await turn.done.promise;
      } finally {
        if (going === turn) going = undefined;
      }
    },

    async steer(prompt) {
      const turn = going;

      if (turn === undefined || turn.interrupted || gone) return false;
      const uuid = randomUUID();

      turn.pending.add(uuid);
      input.push(userMessage(prompt, uuid));

      return true;
    },

    async interrupt() {
      if (going === undefined) return;
      going.interrupted = true;
      await run.interrupt();
    },

    async close() {
      input.end();
      run.close();
      await within(pumped, CLOSE_GRACE_MS).catch(() => undefined);
    },
  };
}

function streamed(turn: Going, event: Record<string, unknown> | undefined): void {
  if (event === undefined) return;
  const { writer } = turn.sink;

  switch (event["type"]) {
    case "message_start":
      turn.streaming = readString(fields(event["message"])?.["id"]);
      break;
    case "content_block_start": {
      const block = fields(event["content_block"]);
      const id = readString(block?.["id"]);
      const name = readString(block?.["name"]);

      if (block?.["type"] === "tool_use" && id !== undefined && name !== undefined) {
        turn.names.set(id, name);
        writer.tool({ id, name });
      }
      break;
    }
    case "content_block_delta": {
      const delta = fields(event["delta"]);
      const text = readString(delta?.["text"]);
      const thinking = readString(delta?.["thinking"]);

      if (delta?.["type"] === "text_delta" && text !== undefined) writer.text(text);
      else if (delta?.["type"] === "thinking_delta" && thinking !== undefined) {
        writer.thinking(thinking);
      } else break;
      if (turn.streaming !== undefined) turn.streamed.add(turn.streaming);
      break;
    }
  }
}

function assistant(turn: Going, sent: Record<string, unknown>): void {
  const message = fields(sent["message"]);
  const blocks = readRecords(message?.["content"]);
  const parent = readString(sent["parent_tool_use_id"]);
  const { writer } = turn.sink;

  if (typeof sent["error"] === "string") {
    turn.error = sent["error"];

    return;
  }

  if (parent !== undefined) {
    for (const block of blocks) {
      if (block["type"] !== "tool_use") continue;
      writer.toolOutput(
        parent,
        `${readString(block["name"]) ?? "tool"} ${JSON.stringify(block["input"] ?? {})}\n`,
      );
    }

    return;
  }

  const shown = turn.streamed.has(readString(message?.["id"]) ?? "");

  for (const block of blocks) {
    const text = readString(block["text"]);
    const thinking = readString(block["thinking"]);
    const id = readString(block["id"]);
    const name = readString(block["name"]);

    if (block["type"] === "tool_use" && id !== undefined && name !== undefined) {
      turn.names.set(id, name);
      writer.tool({ id, name, input: fields(block["input"]) ?? {} });
    } else if (!shown && block["type"] === "text" && text !== undefined) {
      writer.text(text);
    } else if (!shown && block["type"] === "thinking" && thinking !== undefined) {
      writer.thinking(thinking);
    }
  }
}

function toolResults(turn: Going, sent: Record<string, unknown>): void {
  if (readString(sent["parent_tool_use_id"]) !== undefined) return;
  for (const block of readRecords(fields(sent["message"])?.["content"])) {
    const id = readString(block["tool_use_id"]);

    if (block["type"] !== "tool_result" || id === undefined) continue;
    const ours = turn.names.get(id)?.startsWith(NYTE_TOOL_PREFIX) === true;

    turn.sink.writer.toolResult(id, {
      text: resultText(block["content"]),
      outcome: block["is_error"] === true ? "error" : "ok",
      edits: ours ? turn.sink.nyteEdits() : undefined,
    });
  }
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;

  return readList(content)
    .flatMap((item) => {
      const block = fields(item);

      if (block?.["type"] === "text") return [readString(block["text"]) ?? ""];

      return block?.["type"] === "image" ? ["[image]"] : [];
    })
    .join("\n");
}

function system(turn: Going, sent: Record<string, unknown>): void {
  if (sent["subtype"] === "api_retry") {
    const status = readNumber(sent["error_status"]);
    const why = readString(sent["error"]) ?? "error";

    turn.sink.retrying(
      readNumber(sent["attempt"]) ?? 1,
      readNumber(sent["retry_delay_ms"]) ?? 0,
      status === undefined ? why : `${status} ${why}`,
    );
  } else if (sent["subtype"] === "local_command_output") {
    turn.sink.writer.text(readString(sent["content"]) ?? "");
  }
}

function ended(
  turn: Going,
  result: Record<string, unknown>,
  costSoFar: number | undefined,
): number | undefined {
  const total = readNumber(result["total_cost_usd"]);

  turn.sink.writer.usage(readUsage(result, costSoFar));

  const answered = [...readList(result["user_message_uuids"]), result["user_message_uuid"]].flatMap(
    (uuid) => (typeof uuid === "string" ? [uuid] : []),
  );

  if (answered.length > 0) for (const uuid of answered) turn.pending.delete(uuid);
  else if ((readNumber(result["queued_turn_count"]) ?? 0) === 0) turn.pending.clear();

  const failed = result["subtype"] !== "success" || result["is_error"] === true;

  if (turn.interrupted) turn.done.resolve();
  else if (failed) turn.done.reject(resultFailure(turn, result));
  else if (turn.pending.size === 0) turn.done.resolve();

  return total ?? costSoFar;
}

function resultFailure(turn: Going, result: Record<string, unknown>): Error {
  const errors = readList(result["errors"]).flatMap((error) =>
    typeof error === "string" ? [error] : [],
  );
  const said = readString(result["result"]) ?? errors.join("\n");

  if (result["startup_failure_reason"] === "bypass_root" || refusedAsRoot(said)) {
    return new RunFailure("runner", ROOT_REFUSAL);
  }

  const status = readNumber(result["api_error_status"]);
  const failure =
    (turn.error === undefined ? undefined : FAILURES[turn.error]) ??
    (status === 429 ? "rate_limit" : status === 529 ? "overloaded" : undefined);
  const message = `Claude Code ended the turn with an error: ${said.trim() === "" ? String(result["subtype"]) : said.trim()}`;

  return failure === undefined ? new Error(message) : new RunFailure(failure, message);
}

function refusedAsRoot(said: string): boolean {
  return /root\/sudo|bypass_root|running as root/iu.test(said);
}

function readUsage(result: Record<string, unknown>, costSoFar: number | undefined): StoreUsage {
  const since = fields(result["model_usage_since_last_result"]);

  if (since !== undefined) {
    const used: Required<StoreUsage> = {
      input: 0,
      output: 0,
      cache_read: 0,
      cache_write: 0,
      cost: 0,
    };

    for (const value of Object.values(since)) {
      const model = fields(value);

      used.input += readNumber(model?.["inputTokens"]) ?? 0;
      used.output += readNumber(model?.["outputTokens"]) ?? 0;
      used.cache_read += readNumber(model?.["cacheReadInputTokens"]) ?? 0;
      used.cache_write += readNumber(model?.["cacheCreationInputTokens"]) ?? 0;
      used.cost += readNumber(model?.["costUSD"]) ?? 0;
    }

    return used;
  }

  const usage = fields(result["usage"]);
  const total = readNumber(result["total_cost_usd"]);

  return {
    input: readNumber(usage?.["input_tokens"]),
    output: readNumber(usage?.["output_tokens"]),
    cache_read: readNumber(usage?.["cache_read_input_tokens"]),
    cache_write: readNumber(usage?.["cache_creation_input_tokens"]),
    cost:
      total === undefined || costSoFar === undefined ? undefined : Math.max(0, total - costSoFar),
  };
}

async function answerQuestions(
  sink: TurnSink,
  asked: Record<string, unknown>,
): Promise<Record<string, string> | undefined> {
  const answers: Record<string, string> = {};

  for (const question of readRecords(asked["questions"])) {
    const text = readString(question["question"]);

    if (text === undefined) continue;
    const options = readRecords(question["options"]).flatMap(
      (option) => readString(option["label"]) ?? [],
    );
    const answer = await askOwner(sink, {
      text,
      options,
      several: question["multiSelect"] === true,
    });

    if (answer === undefined) return undefined;
    answers[text] = answer;
  }

  return answers;
}
