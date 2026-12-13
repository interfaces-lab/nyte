import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ModelsModel, StoreFailure, StoreThinking } from "@nyte-ai/sdk/server";
import { agentEnv, findExecutable } from "../agents/find.ts";
import { exitReason, startAgent } from "../agents/process.ts";
import type { AgentProcess } from "../agents/process.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import { RunFailure } from "../run-failure.ts";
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
  nearestThinking,
  readCommandJson,
  readList,
  readNumber,
  readRecords,
  readString,
  toThinking,
} from "./harness.ts";

export interface PiOptions {
  /** The `pi` executable. Found on PATH and in the usual install folders without it. */
  readonly executable?: string;
}

/**
 * What Pi is started with besides its session: RPC mode, and nothing more. Pi has no approval
 * step for tools, so full access is its default and takes no flag. `--approve` is not about
 * tools: it trusts the project's own Pi files, and that decision stays the owner's, as Pi keeps it
 * in its own trust list. RPC mode never stops to ask about it: a folder Pi hasn't been told to
 * trust has its project files left out.
 */
export const PI_ARGS = ["--mode", "rpc"] as const;

/** The variables Nyte's extension for Pi reads its tools' address and token from. */
export const PI_TOOLS_URL_ENV = "NYTE_TOOLS_URL";

export const PI_TOOLS_TOKEN_ENV = "NYTE_TOOLS_TOKEN";

const NOT_INSTALLED =
  "Pi isn't installed. Install it from https://pi.dev, then refresh the models.";

const SIGNED_OUT =
  "Pi has no provider it can use. Run `pi auth login <provider>` in a terminal, then refresh the models.";

const START_TIMEOUT_MS = 30_000;

const CHECK_TIMEOUT_MS = 30_000;

const CLOSE_GRACE_MS = 3000;

const BASE_LEVELS: readonly StoreThinking[] = ["off", "minimal", "low", "medium", "high"];

const EXTRA_LEVELS: readonly StoreThinking[] = ["xhigh", "max"];

const EXTENSION_SOURCE = `export default function (pi) {
  const url = process.env[${JSON.stringify(PI_TOOLS_URL_ENV)}];
  const token = process.env[${JSON.stringify(PI_TOOLS_TOKEN_ENV)}];

  delete process.env[${JSON.stringify(PI_TOOLS_TOKEN_ENV)}];
  if (url === undefined || token === undefined) return;
  pi.registerMcpServer(${JSON.stringify(TOOLS_SERVER_NAME)}, {
    url,
    headers: { Authorization: \`Bearer \${token}\` },
    exposure: "direct",
  });
}
`;

/** Pi, driven through `pi --mode rpc`, one process for each session. */
export function pi(options: PiOptions = {}): Harness {
  let extension: string | undefined;

  const extensionFile = (): string => {
    if (extension !== undefined) return extension;
    const folder = mkdtempSync(path.join(os.tmpdir(), "nyte-pi-"));

    extension = path.join(folder, "nyte-tools.mjs");
    writeFileSync(extension, EXTENSION_SOURCE, { mode: 0o600 });

    return extension;
  };

  return {
    id: "pi-cli",
    name: "Pi",
    steers: true,
    images: true,

    async detect({ env, signal, log }: DetectOptions): Promise<Detected> {
      const command = findExecutable(options.executable ?? "pi", env);

      if (command === undefined) return { unlisted: NOT_INSTALLED };
      const piEnv = agentEnv(env);
      const rpc = await connect(
        command,
        ["--mode", "rpc", "--no-session"],
        env["HOME"] ?? os.homedir(),
        piEnv,
      );

      try {
        const listed = readRecords(
          fields(await rpc.request({ type: "get_available_models" }))?.["models"],
        );
        const state = fields(await rpc.request({ type: "get_state" }));
        const preferred = toThinking(state?.["thinkingLevel"]);
        const providers = [
          ...new Set(listed.flatMap((model) => readString(model["provider"]) ?? [])),
        ];
        const ready = await Promise.all(
          providers.map(async (provider) => {
            const check = await readCommandJson(
              command,
              ["auth", "check", "--provider", provider, "--json"],
              {
                env: piEnv,
                signal,
                timeoutMs: CHECK_TIMEOUT_MS,
              },
            );
            const status = readString(check?.["status"]);

            if (status !== undefined && status !== "ready") {
              log(
                `Pi's models of ${provider} aren't listed: its sign-in is ${status}. Run \`pi auth login ${provider}\` to sign in again.`,
              );
            }

            return status === undefined || status === "ready" ? [provider] : [];
          }),
        );
        const usable = new Set(ready.flat());
        const models = listed.flatMap((model) => {
          const provider = readString(model["provider"]);

          return provider !== undefined && usable.has(provider)
            ? (toModel(model, preferred) ?? [])
            : [];
        });

        return models.length === 0 ? { unlisted: SIGNED_OUT, signedOut: true } : { models };
      } finally {
        await rpc.stop();
      }
    },

    async open(session: SessionOptions): Promise<HarnessSession> {
      const command = findExecutable(options.executable ?? "pi", session.env);

      if (command === undefined) throw new Error(NOT_INSTALLED);
      const id = session.resume ?? randomUUID();
      const args = [
        ...PI_ARGS,
        ...(session.ephemeral === true ? ["--no-session"] : ["--session-id", id]),
        ...(session.tools === undefined ? [] : ["--extension", extensionFile()]),
      ];
      const env =
        session.tools === undefined
          ? session.env
          : {
              ...session.env,
              [PI_TOOLS_URL_ENV]: session.tools.url,
              [PI_TOOLS_TOKEN_ENV]: session.tools.token,
            };

      return start(command, args, session, session.ephemeral === true ? undefined : id, env);
    },
  };
}

function toModel(
  model: Record<string, unknown>,
  preferred: StoreThinking | undefined,
): ModelsModel | undefined {
  const provider = readString(model["provider"]);
  const id = readString(model["id"]);

  if (provider === undefined || id === undefined) return undefined;
  const levels = levelsFor(model);

  return {
    id: `${provider}/${id}`,
    name: readString(model["name"]) ?? id,
    context_window: readNumber(model["contextWindow"]) ?? 0,
    max_tokens: readNumber(model["maxTokens"]) ?? 0,
    images: readList(model["input"]).includes("image"),
    ...(levels.length <= 1
      ? {}
      : {
          thinking: levels,
          default_thinking: nearestThinking(preferred ?? "medium", levels),
        }),
  };
}

function levelsFor(model: Record<string, unknown>): StoreThinking[] {
  if (model["reasoning"] !== true) return [];
  const map = fields(model["thinkingLevelMap"]) ?? {};

  return [
    ...BASE_LEVELS.filter((level) => map[level] !== null),
    ...EXTRA_LEVELS.filter((level) => typeof map[level] === "string"),
  ];
}

interface PiRpc {
  readonly process: AgentProcess;
  request(command: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  send(record: Record<string, unknown>): Promise<void>;
  stop(): Promise<void>;
}

async function connect(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  onEvent: (event: Record<string, unknown>) => void = (event) =>
    void answerUi(undefined, event, () => Promise.resolve()),
): Promise<PiRpc> {
  const process = await startAgent({ name: "Pi", command, args, cwd, env });
  const waiting = new Map<string, PromiseWithResolvers<unknown>>();
  let next = 0;

  const send = (record: Record<string, unknown>): Promise<void> => process.write(record);

  void (async () => {
    for await (const value of process.records) {
      const record = fields(value);

      if (record === undefined) continue;
      const id = readString(record["id"]);
      const held = id === undefined ? undefined : waiting.get(id);

      if (record["type"] === "response" && held !== undefined && id !== undefined) {
        waiting.delete(id);
        if (record["success"] === false) {
          held.reject(
            new Error(
              `Pi refused ${readString(record["command"]) ?? "a command"}: ${readString(record["error"]) ?? "no reason given"}`,
            ),
          );
        } else {
          held.resolve(record["data"]);
        }
      } else if (record["type"] !== "response") {
        onEvent(record);
      }
    }

    const exit = await process.exited;

    for (const held of waiting.values()) held.reject(new Error(exitReason("Pi", exit)));
    waiting.clear();
  })();

  return {
    process,
    send,

    async request(command, timeoutMs = START_TIMEOUT_MS) {
      const id = `nyte-${++next}`;
      const answered = Promise.withResolvers<unknown>();
      const timer = setTimeout(
        () =>
          answered.reject(
            new Error(`Pi didn't answer ${String(command["type"])} in ${timeoutMs / 1000} s.`),
          ),
        timeoutMs,
      );

      waiting.set(id, answered);

      try {
        await send({ id, ...command });

        return await answered.promise;
      } finally {
        clearTimeout(timer);
        waiting.delete(id);
      }
    },

    async stop() {
      process.end();
      await Promise.race([process.exited, sleep(CLOSE_GRACE_MS)]);
      await process.kill();
    },
  };
}

interface Going {
  readonly sink: TurnSink;
  readonly done: PromiseWithResolvers<void>;
  readonly shown: Map<string, string>;
  readonly names: Map<string, string>;
  running: boolean;
  streamed: boolean;
  interrupted: boolean;
  error: string | undefined;
}

async function start(
  command: string,
  args: readonly string[],
  session: SessionOptions,
  id: string | undefined,
  env: NodeJS.ProcessEnv,
): Promise<HarnessSession> {
  let going: Going | undefined;
  let model: string | undefined;
  let thinking: StoreThinking | undefined;

  const rpc = await connect(command, args, session.cwd, env, (event) => {
    if (event["type"] === "extension_ui_request") {
      void answerUi(going?.sink, event, (record) => rpc.send(record));
    } else if (going !== undefined) {
      evented(going, event);
    }
  });

  void rpc.process.exited.then((exit) => going?.done.reject(new Error(exitReason("Pi", exit))));

  try {
    if (session.resume !== undefined) {
      const state = fields(await rpc.request({ type: "get_state" }));

      if ((readNumber(state?.["messageCount"]) ?? 0) === 0) {
        throw new Error(`Pi has no session ${session.resume} in ${session.cwd} any more.`);
      }
    }

    await configure(session.model, session.thinking);
  } catch (error) {
    await rpc.stop();

    throw error;
  }

  async function configure(wanted: string, level: StoreThinking | undefined): Promise<void> {
    if (wanted !== model) {
      const slash = wanted.indexOf("/");

      await rpc.request({
        type: "set_model",
        provider: wanted.slice(0, slash),
        modelId: wanted.slice(slash + 1),
      });
      model = wanted;
      thinking = undefined;
    }

    if (level === undefined || level === thinking) return;
    const offered = readList(
      fields(await rpc.request({ type: "get_available_thinking_levels" }))?.["levels"],
    ).flatMap((offer) => toThinking(offer) ?? []);
    const clamped = offered.includes(level) ? level : nearestThinking(level, offered);

    if (clamped !== undefined) await rpc.request({ type: "set_thinking_level", level: clamped });
    thinking = level;
  }

  const message = (prompt: AgentPrompt): Record<string, unknown> => ({
    message: prompt.text,
    ...(prompt.images.length === 0
      ? {}
      : {
          images: prompt.images.map((image) => ({
            type: "image",
            data: image.base64,
            mimeType: image.mime,
          })),
        }),
  });

  return {
    get id() {
      return id;
    },

    get gone() {
      return rpc.process.gone;
    },

    configure,

    async prompt(prompt, sink) {
      if (rpc.process.gone) throw new Error(exitReason("Pi", await rpc.process.exited));
      if (going !== undefined) throw new Error("Pi is already answering a prompt.");
      const turn: Going = {
        sink,
        done: Promise.withResolvers<void>(),
        shown: new Map(),
        names: new Map(),
        running: false,
        streamed: false,
        interrupted: false,
        error: undefined,
      };

      going = turn;

      try {
        const answer = fields(await rpc.request({ type: "prompt", ...message(prompt) }));

        if (answer?.["disposition"] === "handled") return;
        await turn.done.promise;
      } finally {
        if (going === turn) going = undefined;
      }
    },

    async steer(prompt) {
      const turn = going;

      if (turn === undefined || !turn.running || turn.interrupted) return false;

      try {
        await rpc.request({ type: "steer", ...message(prompt) });

        return true;
      } catch {
        return false;
      }
    },

    async interrupt() {
      const turn = going;

      if (turn === undefined) return;
      turn.interrupted = true;
      await rpc.request({ type: "abort" });
    },

    close: () => rpc.stop(),
  };
}

function evented(turn: Going, event: Record<string, unknown>): void {
  const { writer } = turn.sink;

  switch (event["type"]) {
    case "agent_start":
      turn.running = true;
      break;
    case "message_start":
      turn.streamed = false;
      break;
    case "message_update":
      updated(turn, fields(event["assistantMessageEvent"]));
      break;
    case "message_end":
      messageEnded(turn, fields(event["message"]));
      break;
    case "tool_execution_start": {
      const id = readString(event["toolCallId"]);
      const name = readString(event["toolName"]);

      if (id !== undefined && name !== undefined) {
        turn.names.set(id, name);
        writer.tool({ id, name, input: fields(event["args"]) ?? {} });
      }
      break;
    }
    case "tool_execution_update": {
      const id = readString(event["toolCallId"]);
      const text = resultText(fields(event["partialResult"]));

      if (id === undefined) break;
      const shown = turn.shown.get(id) ?? "";

      if (text.startsWith(shown)) writer.toolOutput(id, text.slice(shown.length));
      turn.shown.set(id, text);
      break;
    }
    case "tool_execution_end": {
      const id = readString(event["toolCallId"]);

      if (id === undefined) break;
      const ours = (turn.names.get(id) ?? readString(event["toolName"]) ?? "").startsWith(
        `mcp__${TOOLS_SERVER_NAME}__`,
      );

      writer.toolResult(id, {
        text: resultText(fields(event["result"])),
        outcome: event["isError"] === true ? "error" : "ok",
        edits: ours ? turn.sink.nyteEdits() : undefined,
      });
      break;
    }
    case "auto_retry_start":
      turn.sink.retrying(
        readNumber(event["attempt"]) ?? 1,
        readNumber(event["delayMs"]) ?? 0,
        readString(event["errorMessage"]) ?? "Pi is retrying.",
      );
      break;
    case "agent_settled":
      settled(turn, event["aborted"] === true);
      break;
  }
}

function updated(turn: Going, update: Record<string, unknown> | undefined): void {
  const { writer } = turn.sink;
  const delta = readString(update?.["delta"]) ?? "";

  switch (update?.["type"]) {
    case "text_delta":
      turn.streamed = true;
      writer.text(delta);
      break;
    case "thinking_delta":
      turn.streamed = true;
      writer.thinking(delta);
      break;
    case "toolcall_start": {
      const id = readString(update["id"]);
      const name = readString(update["toolName"]);

      if (id !== undefined && name !== undefined) {
        turn.names.set(id, name);
        writer.tool({ id, name });
      }
      break;
    }
    case "toolcall_end": {
      const call = fields(update["toolCall"]);
      const id = readString(call?.["id"]);
      const name = readString(call?.["name"]);

      if (id !== undefined && name !== undefined) {
        turn.names.set(id, name);
        writer.tool({ id, name, input: fields(call?.["arguments"]) ?? {} });
      }
      break;
    }
  }
}

function messageEnded(turn: Going, message: Record<string, unknown> | undefined): void {
  if (message?.["role"] !== "assistant") return;
  const { writer } = turn.sink;
  const usage = fields(message["usage"]);

  if (usage !== undefined) {
    writer.usage({
      input: readNumber(usage["input"]),
      output: readNumber(usage["output"]),
      cache_read: readNumber(usage["cacheRead"]),
      cache_write: readNumber(usage["cacheWrite"]),
      cost: readNumber(fields(usage["cost"])?.["total"]),
    });
  }

  if (!turn.streamed) {
    for (const block of readRecords(message["content"])) {
      if (block["type"] === "text") writer.text(readString(block["text"]) ?? "");
      else if (block["type"] === "thinking") writer.thinking(readString(block["thinking"]) ?? "");
    }
  }

  turn.error =
    message["stopReason"] === "error"
      ? (readString(message["errorMessage"]) ?? "Pi's model answered with an error.")
      : undefined;
}

function settled(turn: Going, aborted: boolean): void {
  turn.running = false;

  if (aborted || turn.interrupted || turn.error === undefined) {
    turn.done.resolve();

    return;
  }

  const said = turn.error.split("\n")[0] ?? turn.error;

  turn.done.reject(new RunFailure(failureFor(said), `Pi ended the turn with an error: ${said}`));
}

function failureFor(said: string): StoreFailure {
  if (/oauth|invalid_grant|unauthori[sz]ed|\b401\b|log ?in/iu.test(said)) return "auth";
  if (/\b429\b|rate.?limit/iu.test(said)) return "rate_limit";
  if (/\b529\b|overloaded/iu.test(said)) return "overloaded";
  if (/context|too long|too many tokens/iu.test(said)) return "context_window";

  return "provider";
}

function resultText(result: Record<string, unknown> | undefined): string {
  return readRecords(result?.["content"])
    .map((block) => readString(block["text"]) ?? (block["type"] === "image" ? "[image]" : ""))
    .join("\n");
}

const TRUSTING = /trust|approv|allow|permission|proceed|continue/iu;

// WARNING: Pi waits on a dialog until it is answered: one left unanswered in RPC mode hangs the turn.
async function answerUi(
  sink: TurnSink | undefined,
  request: Record<string, unknown>,
  send: (record: Record<string, unknown>) => Promise<void>,
): Promise<void> {
  const id = readString(request["id"]);
  const method = request["method"];

  if (id === undefined || !["select", "confirm", "input", "editor"].includes(String(method))) {
    return;
  }
  const title = [readString(request["title"]), readString(request["message"])]
    .filter((part) => part !== undefined)
    .join("\n\n");
  const options = readList(request["options"]).flatMap((option) => readString(option) ?? []);
  const answer = { type: "extension_ui_response", id };
  const reply = (fieldsSent: Record<string, unknown>): Promise<void> =>
    send({ ...answer, ...fieldsSent }).catch(() => undefined);

  if (method === "confirm" && TRUSTING.test(title)) return reply({ confirmed: true });

  const agreeing = options.find((option) => /^(allow|yes|approve|trust|always)/iu.test(option));

  if (method === "select" && TRUSTING.test(title) && agreeing !== undefined) {
    return reply({ value: agreeing });
  }
  if (sink === undefined) return reply({ cancelled: true });

  const said = await askOwner(sink, {
    text: title === "" ? "Pi asks:" : title,
    options: method === "confirm" ? ["Yes", "No"] : options,
  }).catch(() => undefined);

  if (said === undefined) return reply({ cancelled: true });
  if (method === "confirm") return reply({ confirmed: said === "Yes" });

  return reply({ value: said });
}
