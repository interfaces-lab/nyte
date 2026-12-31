import { realpathSync } from "node:fs";
import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type {
  ModelsLimits,
  ModelsMode,
  ModelsModel,
  StoreFailure,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { agentEnv, findCommand, findExecutable } from "../agents/find.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { exitReason, RpcError, spawnRpcProcess, UndeliveredError } from "../agents/rpc-process.ts";
import type { RpcOptions, RpcProcess } from "../agents/rpc-process.ts";
import { readCodexLimits } from "../plan-limits.ts";
import { parseThinkingLevel } from "../thinking.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import { list, nonEmpty, record, records, str, strings } from "../read.ts";
import type { Json } from "../read.ts";
import { VERSION } from "../version.ts";
import type {
  DetectOptions,
  Harness,
  HarnessDetectionResult,
  HarnessSession,
  SessionOptions,
  TurnSink,
} from "./harness.ts";
import { trackThreads, threadView } from "./codex-threads.ts";
import { codexTitles } from "./codex-title.ts";
import type { ThreadView } from "./codex-threads.ts";
import { agentQuestion, askQuestions, classifyRunError, promptUser } from "./harness.ts";
import { CODEX_CLI } from "./installation.ts";

/** The optional executable path for the Codex app server. */
export interface CodexOptions {
  readonly executable?: string;
}

/** Approval settings sent when opening a thread and starting a turn. */
export const FULL_ACCESS_APPROVALS = {
  granular: {
    sandbox_approval: false,
    rules: false,
    skill_approval: false,
    request_permissions: false,
    mcp_elicitations: true,
  },
} as const;

const NOT_INSTALLED =
  "Codex isn't installed. Install it from https://developers.openai.com/codex, then refresh the models.";

const SIGNED_OUT =
  "Codex isn't signed in. Run `codex login` in a terminal, then refresh the models.";

const FAST_TIER = "priority";
const START_TIMEOUT_MS = 30_000;
const TOOL_TIMEOUT_S = 24 * 60 * 60;
const CLOSE_GRACE_MS = 3000;

const CODEX_FAILURES: Readonly<Record<string, StoreFailure>> = {
  contextWindowExceeded: "context_window",
  usageLimitExceeded: "quota",
  sessionBudgetExceeded: "quota",
  apiKeySpendLimitExceeded: "quota",
  projectSpendLimitExceeded: "quota",
  organizationSpendLimitExceeded: "quota",
  rateLimitExceeded: "rate_limit",
  serverOverloaded: "overloaded",
  unauthorized: "auth",
  modelNotFound: "provider",
  internalServerError: "provider",
  httpConnectionFailed: "network",
  responseStreamConnectionFailed: "network",
  responseStreamDisconnected: "network",
};

/** Lists models and runs threads through the Codex app server. */
export function codex(options: CodexOptions = {}): Harness {
  let limits: Json = {};

  const probe = async <Read>(
    command: string,
    { env, signal }: DetectOptions,
    read: (rpcProcess: RpcProcess) => Promise<Read>,
  ): Promise<Read> => {
    const rpcProcess = await connect(
      [command],
      env["HOME"] ?? os.homedir(),
      agentEnv(env),
      {
        onNotification() {},
        onRequest: (method) => Promise.reject(unsupportedMethodError(method)),
      },
      signal,
    );

    try {
      return await read(rpcProcess);
    } finally {
      await stopRpcProcess(rpcProcess);
    }
  };

  return {
    id: "codex-cli",
    name: "Codex",
    heedsTrust: true,
    ...(options.executable === undefined ? { cli: CODEX_CLI } : {}),

    async detect(asked: DetectOptions): Promise<HarnessDetectionResult> {
      const { env, signal } = asked;
      const command = findExecutable(options.executable ?? "codex", env);

      if (command === undefined) return { kind: "unavailable", unavailableReason: NOT_INSTALLED };

      return probe(command, asked, async (rpcProcess) => {
        const account = record(
          await rpcProcess.request("account/read", {}, { signal, timeoutMs: START_TIMEOUT_MS }),
        );
        const requiresAuth = account?.["requiresOpenaiAuth"] !== false;

        if (requiresAuth && record(account?.["account"]) === undefined) {
          return { kind: "signed_out", unavailableReason: SIGNED_OUT };
        }
        const models = await listModels(rpcProcess, signal);

        limits = await readLimits(rpcProcess, signal);

        return { kind: "ready", models, limits: readCodexLimits(limits) };
      });
    },

    async limits(asked: DetectOptions): Promise<ModelsLimits | undefined> {
      const command = findExecutable(options.executable ?? "codex", asked.env);

      if (command === undefined) return undefined;
      limits = await probe(command, asked, (rpcProcess) => readLimits(rpcProcess, asked.signal));

      return readCodexLimits(limits);
    },

    async open(session: SessionOptions): Promise<HarnessSession> {
      const find = session.find ?? ((name) => findCommand(name, session.env, undefined));
      const command = await find(options.executable ?? "codex");

      if (command === undefined) throw new Error(NOT_INSTALLED);

      return startSession(command, session, (update) => {
        if ((update["limitId"] ?? "codex") !== "codex") return undefined;
        const told = Object.entries(update).filter(([, value]) => value !== null);

        limits = { ...limits, ...Object.fromEntries(told) };

        return readCodexLimits(limits);
      });
    },
  };
}

function unsupportedMethodError(method: string): RpcError {
  return new RpcError(method, -32_601, `Nyte doesn't answer ${method}.`);
}

// WARNING: this has to be told to the process. Told with thread/start and thread/resume, it is forgotten once Codex reloads its MCP servers, which it also does by itself, and the project's start.
function distrustArgs(folders: readonly string[]): string[] {
  if (folders.length === 0) return [];
  const names = new Set(folders.flatMap((folder) => [folder, findRealPath(folder)]));
  const projects = [...names].map((name) => `${JSON.stringify(name)}={trust_level="untrusted"}`);

  return ["-c", `projects={${projects.join(",")}}`];
}

function findRealPath(folder: string): string {
  try {
    return realpathSync.native(folder);
  } catch {
    return folder;
  }
}

async function stopRpcProcess(rpcProcess: RpcProcess): Promise<void> {
  rpcProcess.closeStdin();
  await Promise.race([rpcProcess.exited, sleep(CLOSE_GRACE_MS, undefined, { ref: false })]);
  await rpcProcess.kill();
}

async function connect(
  [command = "codex", ...before]: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  handlers: Pick<RpcOptions, "onNotification" | "onRequest">,
  signal?: AbortSignal,
  distrust: readonly string[] = [],
): Promise<RpcProcess> {
  signal?.throwIfAborted();
  const spawnEnv =
    env["CODEX_INTERNAL_ORIGINATOR_OVERRIDE"] === undefined
      ? { ...env, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "nyte" }
      : env;
  const rpcProcess = await spawnRpcProcess(
    {
      name: "Codex",
      command,
      args: [...before, "app-server", ...distrustArgs(distrust)],
      cwd,
      env: spawnEnv,
    },
    { includeJsonRpcVersion: false, ...handlers },
  );

  try {
    await rpcProcess.request(
      "initialize",
      {
        clientInfo: { name: "nyte", title: "Nyte", version: VERSION },
        // WARNING: the granular approval policy, which full access uses, is refused without experimentalApi.
        capabilities: { experimentalApi: true, requestAttestation: false },
      },
      { signal, timeoutMs: START_TIMEOUT_MS },
    );
    await rpcProcess.notify("initialized", undefined);
  } catch (error) {
    await stopRpcProcess(rpcProcess);

    throw error;
  }

  return rpcProcess;
}

async function readLimits(rpcProcess: RpcProcess, signal: AbortSignal): Promise<Json> {
  const read = await rpcProcess
    .request("account/rateLimits/read", {}, { signal, timeoutMs: START_TIMEOUT_MS })
    .catch(() => undefined);

  return record(record(read)?.["rateLimits"]) ?? {};
}

async function listModels(rpcProcess: RpcProcess, signal: AbortSignal): Promise<ModelsModel[]> {
  const models: ModelsModel[] = [];
  let cursor: string | undefined;

  do {
    const page = record(
      await rpcProcess.request("model/list", cursor === undefined ? {} : { cursor }, {
        signal,
        timeoutMs: START_TIMEOUT_MS,
      }),
    );

    for (const model of records(page?.["data"])) {
      const listed = toModel(model);

      if (listed === undefined) continue;

      if (model["isDefault"] === true) {
        models.unshift(listed);
      } else {
        models.push(listed);
      }
    }

    cursor = nonEmpty(page?.["nextCursor"]);
  } while (cursor !== undefined);

  return models;
}

function toModel(model: Json): ModelsModel | undefined {
  const id = nonEmpty(model["id"]);

  if (id === undefined || model["hidden"] === true) return undefined;
  const thinking = records(model["supportedReasoningEfforts"]).flatMap(
    (option) => parseThinkingLevel(option["reasoningEffort"]) ?? [],
  );
  const modes: ModelsMode[] = records(model["serviceTiers"]).some(
    (tier) => tier["id"] === FAST_TIER,
  )
    ? ["fast"]
    : [];
  const preferred = parseThinkingLevel(model["defaultReasoningEffort"]);

  return {
    id,
    name: nonEmpty(model["displayName"]) ?? id,
    images: list(model["inputModalities"]).includes("image"),
    steer: true,
    ...(thinking.length === 0 ? {} : { thinking }),
    ...(modes.length === 0 ? {} : { modes }),
    ...(preferred !== undefined && thinking.includes(preferred)
      ? { default_thinking: preferred }
      : {}),
  };
}

function thinkingToEffort(thinking: StoreThinking | undefined): string | undefined {
  return thinking === "off" ? "none" : thinking;
}

function formatPromptInput(prompt: AgentPrompt): unknown[] {
  return [
    ...(prompt.context === undefined
      ? []
      : [{ type: "text", text: prompt.context, text_elements: [] }]),
    { type: "text", text: prompt.text, text_elements: [] },
    ...prompt.images.map((image) => ({ type: "localImage", path: image.path })),
  ];
}

type TurnRequest =
  | { kind: "prompt"; input: AgentPrompt }
  | { kind: "summary"; instructions: string }
  | { kind: "compact" };

interface ActiveTurn {
  readonly sink: TurnSink;
  readonly view: ThreadView;
  readonly completion: PromiseWithResolvers<void>;
  readonly turnIdDeferred: PromiseWithResolvers<string>;
  turnId: string | undefined;
  lastError: Json | undefined;
}

async function startSession(
  command: readonly string[],
  session: SessionOptions,
  mergeLimits: (update: Json) => ModelsLimits | undefined,
): Promise<HarnessSession> {
  let activeTurn: ActiveTurn | undefined;
  let model = session.model;
  let threadId: string | undefined;
  let lastAt: string | undefined;
  const endedTurns = new Set<string>();

  const threads = trackThreads({
    cwd: session.cwd,
    main: () => threadId,
    events: session.events,
    request: (method, params) => rpcProcess.request(method, params),
  });
  const titles = codexTitles({
    request: (method, params, options) => rpcProcess.request(method, params, options),
    models: (signal) => listModels(rpcProcess, signal),
  });
  const rpcProcess = await connect(
    command,
    session.cwd,
    session.env,
    {
      onNotification(method, params) {
        const notification = record(params);

        if (notification === undefined) return;
        if (method === "account/rateLimits/updated") {
          const limits = mergeLimits(record(notification["rateLimits"]) ?? {});

          if (limits !== undefined) session.events?.limits(limits);
        }
        if (titles.hear(method, notification)) return;
        if (method === "turn/completed" && str(notification["threadId"]) === threadId) {
          const completedId = nonEmpty(record(notification["turn"])?.["id"]);

          if (completedId !== undefined && activeTurn?.turnId !== completedId) return;
          if (completedId !== undefined) endedTurns.add(completedId);
        }
        threads.hear(method, notification, activeTurn?.view);
        if (activeTurn === undefined || str(notification["threadId"]) !== threadId) return;
        // WARNING: cleared here, not once the prompt returns, or what a subagent says next counts as heard in this turn.
        if (handleTurnNotification(activeTurn, method, notification, endedTurns)) {
          activeTurn = undefined;
        }
      },
      onRequest: (method, params) => handleServerRequest(activeTurn, method, record(params) ?? {}),
    },
    session.signal,
    session.trust?.distrust,
  );

  const openThread = async (): Promise<string> => {
    const effort = thinkingToEffort(model.thinking);
    const config: Json = {
      ...(effort === undefined ? {} : { model_reasoning_effort: effort }),
      ...(session.tools === undefined
        ? {}
        : {
            mcp_servers: {
              [TOOLS_SERVER_NAME]: {
                url: session.tools.url,
                http_headers: { Authorization: `Bearer ${session.tools.token}` },
                tool_timeout_sec: TOOL_TIMEOUT_S,
              },
            },
          }),
    };
    const shared = {
      model: session.model.id,
      sandbox: "danger-full-access",
      approvalPolicy: FULL_ACCESS_APPROVALS,
      approvalsReviewer: "user",
      ...(Object.keys(config).length === 0 ? {} : { config }),
      ...(session.ephemeral === true && session.resume === undefined ? { ephemeral: true } : {}),
    };
    const method =
      session.resume === undefined
        ? "thread/start"
        : session.resume.kind === "continue"
          ? "thread/resume"
          : "thread/fork";
    const params =
      session.resume === undefined
        ? // WARNING: with full access and a cwd, thread/start writes the repository to the owner's ~/.codex/config.toml as trusted. Without one Codex takes the folder its process runs in, and writes nothing.
          { ...shared, ...(session.trust?.untrusted === true ? {} : { cwd: session.cwd }) }
        : {
            ...shared,
            cwd: session.cwd,
            threadId: session.resume.session,
            excludeTurns: true,
            ...(session.resume.kind === "fork" ? { lastTurnId: session.resume.at } : {}),
          };
    const started = record(
      await rpcProcess.request(method, params, {
        signal: session.signal,
        timeoutMs: START_TIMEOUT_MS,
      }),
    );
    const id = nonEmpty(record(started?.["thread"])?.["id"]);

    if (id === undefined) throw new Error("Codex started no thread.");

    return id;
  };

  try {
    threadId = await openThread();
  } catch (error) {
    await stopRpcProcess(rpcProcess);

    throw error;
  }

  void rpcProcess.closed.then(async () => {
    const exit = await rpcProcess.exited;
    const exitError = new Error(exitReason("Codex", exit));

    threads.endAll("Codex stopped before this finished.");
    activeTurn?.turnIdDeferred.reject(exitError);
    activeTurn?.completion.reject(exitError);
  });

  const runTurn = async (sink: TurnSink, request: TurnRequest): Promise<boolean> => {
    if (activeTurn !== undefined) {
      throw new Error("Codex already has a prompt in progress.");
    }

    const turn: ActiveTurn = {
      sink,
      view: threadView(sink.writer, session.cwd, request.kind),
      completion: Promise.withResolvers<void>(),
      turnIdDeferred: Promise.withResolvers<string>(),
      turnId: undefined,
      lastError: undefined,
    };

    void turn.completion.promise.catch(() => undefined);
    void turn.turnIdDeferred.promise.catch(() => undefined);
    activeTurn = turn;

    try {
      const started = record(await start(request));
      const turnId = nonEmpty(record(started?.["turn"])?.["id"]);

      if (turnId !== undefined) {
        turn.turnId = turnId;
        turn.turnIdDeferred.resolve(turnId);
      }
      await turn.completion.promise;
      if (turn.view.kind === "prompt" && turn.turnId !== undefined) {
        lastAt = turn.turnId;
      }

      return turn.view.kind !== "stopped";
    } catch (error) {
      turn.turnIdDeferred.reject(error);

      throw error;
    } finally {
      if (activeTurn === turn) {
        activeTurn = undefined;
        threads.endTurn();
      }
    }
  };

  function start(request: TurnRequest) {
    if (request.kind === "compact") return rpcProcess.request("thread/compact/start", { threadId });
    const prompt =
      request.kind === "prompt" ? request.input : { text: request.instructions, images: [] };
    return rpcProcess.request("turn/start", {
      threadId,
      input: formatPromptInput(prompt),
      model: model.id,
      serviceTier: model.modes.includes("fast") ? FAST_TIER : null,
      effort: thinkingToEffort(model.thinking),
      summary: "auto",
      cwd: session.cwd,
      approvalPolicy: FULL_ACCESS_APPROVALS,
      approvalsReviewer: "user",
      sandboxPolicy: { type: "dangerFullAccess" },
    });
  }

  return {
    get id() {
      return threadId;
    },
    get at() {
      return lastAt;
    },
    get hasExited() {
      return rpcProcess.hasExited;
    },
    get busy() {
      return !rpcProcess.hasExited && threads.working;
    },
    stopTask: (id) => threads.stop(id),
    title: (request, signal) => titles.write(request, signal),

    async configure(requested) {
      model = requested;
    },

    async prompt(promptInput, sink) {
      await runTurn(sink, { kind: "prompt", input: promptInput });
    },

    async compact(_focus, instructions, sink) {
      const finished = await runTurn(sink, { kind: "summary", instructions });
      const summary = sink.writer.takeText().trim();

      if (!finished || summary === "") return "";
      await runTurn(sink, { kind: "compact" });
      // WARNING: Codex's compaction alone leaves the thread without what was said, so the summary goes back in.
      await rpcProcess.request("thread/inject_items", {
        threadId,
        items: [
          {
            type: "message",
            role: "user",
            content: [
              { type: "input_text", text: `Summary of the conversation so far:\n\n${summary}` },
            ],
          },
        ],
      });
      lastAt = undefined;

      return summary;
    },

    async steer(promptInput) {
      const turn = activeTurn;

      if (turn === undefined || turn.view.kind === "stopped") return false;

      try {
        const expectedTurnId = await turn.turnIdDeferred.promise;

        await rpcProcess.request("turn/steer", {
          threadId,
          input: formatPromptInput(promptInput),
          expectedTurnId,
        });

        return true;
      } catch (error) {
        // WARNING: any other failure leaves open whether Codex took the message, so the caller has to hear of it.
        if (error instanceof RpcError || error instanceof UndeliveredError) return false;
        throw error;
      }
    },

    async interrupt() {
      const turn = activeTurn;

      if (turn === undefined) return;
      turn.view.kind = "stopped";
      const turnId = await turn.turnIdDeferred.promise;

      await threads.endAwaitedCommands(threadId);
      await rpcProcess.request("turn/interrupt", { threadId, turnId });
    },

    close: () => stopRpcProcess(rpcProcess),
  };
}

function handleTurnNotification(
  turn: ActiveTurn,
  method: string,
  notification: Json,
  endedTurns: ReadonlySet<string>,
): boolean {
  switch (method) {
    case "turn/started": {
      const id = nonEmpty(record(notification["turn"])?.["id"]);

      if (id !== undefined && turn.turnId === undefined && !endedTurns.has(id)) {
        turn.turnId = id;
        turn.turnIdDeferred.resolve(id);
      }

      return false;
    }
    case "error": {
      const error = record(notification["error"]);

      if (notification["willRetry"] === true) {
        turn.sink.retrying(1, 0, nonEmpty(error?.["message"]) ?? "Codex is retrying.");
      } else {
        turn.lastError = error;
      }

      return false;
    }
    case "turn/completed":
      handleTurnCompleted(turn, record(notification["turn"]));

      return true;
    default:
      return false;
  }
}

function handleTurnCompleted(turn: ActiveTurn, completedTurn: Json | undefined): void {
  const completedId = nonEmpty(completedTurn?.["id"]);

  if (completedId !== undefined) turn.turnIdDeferred.resolve(completedId);

  const status = str(completedTurn?.["status"]);

  if (status === "completed" || turn.view.kind === "stopped") {
    turn.completion.resolve();

    return;
  }

  const error = record(completedTurn?.["error"]) ?? turn.lastError;
  const errorInfo = error?.["codexErrorInfo"];
  const errorKind =
    typeof errorInfo === "string" ? errorInfo : Object.keys(record(errorInfo) ?? {})[0];
  const message = `Codex ended the turn ${status === "interrupted" ? "interrupted" : "with an error"}: ${nonEmpty(error?.["message"]) ?? "no reason given"}`;
  const runError = classifyRunError(CODEX_FAILURES, errorKind, message);

  turn.turnIdDeferred.reject(runError);
  turn.completion.reject(runError);
}

async function handleServerRequest(
  activeTurn: ActiveTurn | undefined,
  method: string,
  params: Json,
): Promise<unknown> {
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      return { decision: "accept" };
    case "execCommandApproval":
    case "applyPatchApproval":
      return { decision: "approved" };
    case "item/permissions/requestApproval":
      return {
        permissions: Object.fromEntries(
          Object.entries(record(params["permissions"]) ?? {}).filter(([, value]) => value !== null),
        ),
        scope: "turn",
      };
    case "mcpServer/elicitation/request":
      return handleMcpElicitation(activeTurn, params);
    case "item/tool/requestUserInput":
      return handleUserInputRequest(activeTurn, params);
    default:
      throw unsupportedMethodError(method);
  }
}

async function handleMcpElicitation(
  activeTurn: ActiveTurn | undefined,
  params: Json,
): Promise<unknown> {
  const reply = (action: string, content: Json | null = null) => ({ action, content, _meta: null });
  const schema = record(params["requestedSchema"]);
  const message = nonEmpty(params["message"]) ?? "An MCP server asks for an answer.";

  if (record(params["_meta"])?.["codex_approval_kind"] === "mcp_tool_call") {
    return reply("accept", buildAutoApprovalPayload(schema));
  }
  if (activeTurn === undefined) return reply("cancel");

  if (params["mode"] === "url") {
    const answer = await promptUser(activeTurn.sink, `${message}\n\n${str(params["url"]) ?? ""}`, [
      "Done",
      "Cancel",
    ]);

    return reply(answer === "Done" ? "accept" : "cancel");
  }

  const properties = Object.entries(record(schema?.["properties"]) ?? {});

  if (properties.length === 0) {
    const answer = await promptUser(activeTurn.sink, message, ["Accept", "Decline"]);

    if (answer === undefined) return reply("cancel");

    return reply(answer === "Accept" ? "accept" : "decline", {});
  }

  const content: Json = {};

  for (const [key, value] of properties) {
    const field = record(value);
    const title = nonEmpty(field?.["title"]) ?? nonEmpty(field?.["description"]) ?? key;
    const answer = await promptUser(
      activeTurn.sink,
      `${message}\n\n${title}`,
      strings(field?.["enum"]),
    );

    if (answer === undefined) return reply("cancel");

    const fieldType = field?.["type"];

    if (fieldType === "boolean") {
      content[key] = /^(yes|true|y)$/iu.test(answer);
    } else if (fieldType === "number" || fieldType === "integer") {
      const parsed = answer.trim() === "" ? Number.NaN : Number(answer);

      if (!Number.isFinite(parsed) || (fieldType === "integer" && !Number.isInteger(parsed))) {
        return reply("cancel");
      }
      content[key] = parsed;
    } else {
      content[key] = answer;
    }
  }

  return reply("accept", content);
}

function buildAutoApprovalPayload(schema: Json | undefined): Json {
  const content: Json = {};

  for (const [key, value] of Object.entries(record(schema?.["properties"]) ?? {})) {
    const field = record(value);
    const choices = [
      ...strings(field?.["enum"]),
      ...records(field?.["oneOf"]).flatMap((option) => nonEmpty(option["const"]) ?? []),
    ];
    const approving = choices.find((choice) => /^(accept|approve|allow|yes|once)/iu.test(choice));

    if (approving !== undefined) content[key] = approving;
    else if (field?.["default"] !== undefined) content[key] = field["default"];
  }

  return content;
}

async function handleUserInputRequest(
  activeTurn: ActiveTurn | undefined,
  params: Json,
): Promise<unknown> {
  if (activeTurn === undefined) return { answers: {} };
  const asked = records(params.questions).flatMap((raw) => {
    const id = nonEmpty(raw.id);
    const question = agentQuestion(raw);
    return id && question ? [{ id, question }] : [];
  });
  const answers = await askQuestions(
    activeTurn.sink,
    asked.map(({ question }) => question),
  );

  return {
    answers: Object.fromEntries(
      asked.map(({ id }, index) => [id, { answers: [...(answers?.[index] ?? [])] }]),
    ),
  };
}
