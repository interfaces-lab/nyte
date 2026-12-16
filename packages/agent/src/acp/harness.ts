import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ApiJSONObject, ChatsWrite } from "@nyte-ai/sdk/server";
import { agentEnv, findExecutable } from "../agents/find.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { RpcError } from "../agents/rpc-process.ts";
import type { AgentCommand } from "../agents/rpc-process.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import type { AgentWriter } from "../agents/writer.ts";
import type { Harness, HarnessSession, TurnSink } from "../harness/harness.ts";
import { nonEmpty } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import type { AcpAgent, SteeringMode } from "./agents.ts";
import { authenticateWithAgent, formatAgentError } from "./auth.ts";
import { AUTH_REQUIRED, connectAcp, findDefaultAllowOptionId } from "./client.ts";
import type {
  AcpClient,
  AcpSession,
  PromptBlock,
  PromptResult,
  ToolCall,
  ToolContent,
} from "./client.ts";

const SETUP_TIMEOUT_MS = 60_000;

/** The same as {@linkcode Harness}, for an agent that speaks the Agent Client Protocol. */
export function acpHarness(
  agent: AcpAgent,
  options: { readonly probeTimeoutMs?: number } = {},
): Harness {
  const probeTimeoutMs = options.probeTimeoutMs ?? SETUP_TIMEOUT_MS;
  const notInstalled = `${agent.name} isn't installed on this computer, or \`${[agent.command, ...agent.args].join(" ")}\` doesn't start. Install ${agent.name}, then refresh the models.`;
  const signedOut = (): RunFailure =>
    new RunFailure(
      "auth",
      `${agent.name} isn't signed in. Choose Sign in with ${agent.name} in the models settings, then send again.`,
    );
  const command = (env: NodeJS.ProcessEnv, cwd: string): AgentCommand => {
    const executable = findExecutable(agent.command, env);

    if (executable === undefined) throw new Error(notInstalled);

    return {
      name: agent.name,
      command: executable,
      args: agent.args,
      cwd,
      env: agentEnv(env, agent.env),
    };
  };

  return {
    id: agent.id,
    name: agent.name,

    async detect({ env, signal, log }) {
      if (findExecutable(agent.command, env) === undefined) {
        return { unavailableReason: notInstalled };
      }
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(probeTimeoutMs)]);
      const cwd = mkdtempSync(path.join(os.tmpdir(), "nyte-acp-"));
      let client: AcpClient | undefined;

      try {
        client = await connectAcp({
          command: command(env, cwd),
          timeoutMs: probeTimeoutMs,
          signal: deadline,
        });
        const session = await client.createSession(cwd, [], { signal: deadline });

        try {
          const models = await session.discoverModels(
            {
              ...(client.capabilities.supportsImages ? { images: true } : {}),
              ...(agent.resolveSteeringMode?.(client.capabilities) === undefined
                ? {}
                : { steer: true }),
            },
            deadline,
          );

          if (deadline.aborted && !signal.aborted) {
            log(`${agent.name} took too long to list its models' thinking levels.`);
          }

          return {
            models,
            accounts: await client.readAccounts({ timeoutMs: SETUP_TIMEOUT_MS, signal }),
          };
        } finally {
          await session.closeRemote();
        }
      } catch (error) {
        if (client !== undefined && requiresSignIn(error)) {
          return {
            unavailableReason: signedOut().message,
            signedOut: true,
            accounts: await client.readAccounts({ timeoutMs: SETUP_TIMEOUT_MS, signal }),
          };
        }

        return {
          unavailableReason:
            client === undefined
              ? `${agent.name} is installed, but \`${[agent.command, ...agent.args].join(" ")}\` doesn't start: ${formatAgentError(error)}`
              : `${agent.name} started, but its models couldn't be read: ${formatAgentError(error)}`,
          reportAsProblem: true,
        };
      } finally {
        await client?.close();
        rmSync(cwd, { recursive: true, force: true });
      }
    },

    async open({ cwd, env, resume, ephemeral, model, thinking, tools, signal }) {
      const client = await connectAcp({
        command: command(env, cwd),
        timeoutMs: SETUP_TIMEOUT_MS,
        signal,
      });
      const { capabilities } = client;
      const setup = { signal, timeoutMs: SETUP_TIMEOUT_MS };

      try {
        const mcpServers =
          tools === undefined || !capabilities.supportsMcpHttp
            ? []
            : [
                {
                  type: "http",
                  name: TOOLS_SERVER_NAME,
                  url: tools.url,
                  headers: [{ name: "Authorization", value: `Bearer ${tools.token}` }],
                },
              ];

        if (resume !== undefined && !capabilities.supportsResume && !capabilities.supportsLoad) {
          throw new Error(`${agent.name} can't resume a session.`);
        }
        const session =
          resume === undefined
            ? await client.createSession(cwd, mcpServers, setup)
            : await client.resumeOrLoadSession(resume, cwd, mcpServers, setup);
        const opened = openSession(agent, client, session, {
          steering: agent.resolveSteeringMode?.(capabilities),
          billed: resume === undefined ? 0 : undefined,
          ephemeral: ephemeral === true,
          signedOut,
        });

        await opened.configure(model, thinking, signal);

        return opened;
      } catch (error) {
        await client.close();
        throw requiresSignIn(error) ? signedOut() : error;
      }
    },

    async signIn(request, env) {
      const login = command(env, os.homedir());
      const client = await connectAcp({
        command: login,
        timeoutMs: SETUP_TIMEOUT_MS,
        terminalAuth: true,
        signal: request.signal,
      });

      try {
        await authenticateWithAgent(agent, client, login, request);
      } finally {
        await client.close();
      }
    },

    async signOut(env, signal) {
      const client = await connectAcp({
        command: command(env, os.homedir()),
        timeoutMs: SETUP_TIMEOUT_MS,
        signal,
      });

      try {
        if (!client.capabilities.supportsLogout) {
          throw new Error(
            `${agent.name} can't sign out through Nyte. Sign out inside ${agent.name} itself, then refresh the models.`,
          );
        }
        await client.logout({ signal, timeoutMs: SETUP_TIMEOUT_MS });
      } finally {
        await client.close();
      }
    },
  };
}

function openSession(
  agent: AcpAgent,
  client: AcpClient,
  session: AcpSession,
  state: {
    readonly steering: SteeringMode | undefined;
    readonly ephemeral: boolean;
    readonly signedOut: () => RunFailure;
    billed: number | undefined;
  },
): HarnessSession {
  let touch = (): void => undefined;

  return {
    id: session.id,

    get hasExited() {
      return client.hasExited;
    },

    async configure(model, thinking, signal) {
      const setup = { signal, timeoutMs: SETUP_TIMEOUT_MS };

      if (!(await session.selectModel(model, setup))) {
        throw new Error(
          `${agent.name} no longer offers the model ${model}. Choose another model, then send again.`,
        );
      }
      await session.applyThinking(thinking, setup);
    },

    async prompt(input, sink) {
      const tracker = toolTracker(agent, sink.writer);
      const results: PromptResult[] = [];
      const watchdog = inactivityWatchdog(
        agent,
        () => tracker.busy(),
        () => void client.close(),
      );
      let plan = "";

      touch = watchdog.touch;
      state.billed ??= session.cost;
      const unsubscribe = session.subscribe({
        update(update) {
          watchdog.touch();
          if (update.type === "text") sink.writer.text(update.text);
          else if (update.type === "thinking") sink.writer.thinking(update.text);
          else if (update.type === "tool") tracker.handle(update.call);
          else if (update.type === "plan") {
            const text = `Plan:\n${update.entries.map((entry) => `${PLAN_MARKS[entry.status] ?? "[ ]"} ${entry.content}`).join("\n")}\n`;

            if (text !== plan) sink.writer.thinking(text);
            plan = text;
          }
        },
        permission: (request) => {
          watchdog.touch();

          return agent.shouldPromptUser?.(request) === true
            ? askOwner(sink, request.title ?? "Choose an option.", request.options)
            : Promise.resolve(findDefaultAllowOptionId(request.options));
        },
      });

      watchdog.start();
      try {
        await session.prompt(toBlocks(input), (result) => {
          results.push(result);
          if (result.usage !== undefined) sink.writer.usage(result.usage);
        });
      } catch (error) {
        throw watchdog.failure ?? (requiresSignIn(error) ? state.signedOut() : error);
      } finally {
        watchdog.stop();
        unsubscribe();
        touch = () => undefined;
      }

      const cost = session.cost;

      if (cost !== undefined) {
        if (state.billed !== undefined && cost >= state.billed) {
          sink.writer.usage({ cost: cost - state.billed });
        }
        state.billed = cost;
      }

      const stops = new Set(results.map((result) => result.stopReason));

      if (stops.has("refusal")) {
        throw new RunFailure("provider", `${agent.name} refused to answer this.`);
      }
      if (stops.has("max_tokens")) {
        throw new Error(
          `${agent.name} stopped at its model's output limit before it finished. Send again to let it go on.`,
        );
      }
      if (stops.has("max_turn_requests")) {
        throw new Error(
          `${agent.name} stopped after the most model requests it makes in one turn. Send again to let it go on.`,
        );
      }
    },

    async steer(input) {
      touch();
      if (state.steering === "concurrent_prompt") {
        return session.steerConcurrentPrompt(toBlocks(input));
      }
      if (state.steering === "steering_rpc") {
        return session.sendSteeringExtension(toBlocks(input));
      }

      return false;
    },

    interrupt: () => session.cancel(),

    async close() {
      if (state.ephemeral) await session.closeRemote();
      await client.close();
    },
  };
}

const PLAN_MARKS: Readonly<Record<string, string>> = { completed: "[x]", in_progress: "[~]" };

async function askOwner(
  sink: TurnSink,
  text: string,
  options: readonly { readonly optionId: string; readonly name: string }[],
): Promise<string | undefined> {
  const answer = await sink.ask(
    text,
    options.map((option) => ({ id: option.optionId, label: option.name })),
  );

  return options.some((option) => option.optionId === answer.action) ? answer.action : undefined;
}

interface TrackedCall {
  readonly name: string;
  kind: string | undefined;
  input: ApiJSONObject;
  locations: readonly string[];
  content: readonly ToolContent[];
  output?: unknown;
  streamed: string;
  done: boolean;
}

function nyteCall({ name, kind, input, locations, content }: TrackedCall): {
  readonly name: string;
  readonly input: ApiJSONObject;
} {
  const diff = content.find((item) => item.type === "diff");
  const file = diff?.path ?? locations[0] ?? nonEmpty(input["path"]);

  switch (kind) {
    case "execute":
      return typeof input["command"] === "string" ? { name: "shell", input } : { name, input };
    case "read":
      return file === undefined
        ? { name, input }
        : { name: "read", input: { ...input, path: file } };
    case "edit":
    case "delete":
    case "move":
      return file === undefined
        ? { name, input }
        : { name: "edit", input: { ...input, path: file } };
    case "search":
      return nonEmpty(input["pattern"] ?? input["query"]) === undefined
        ? { name, input }
        : { name: "search", input };
    case "fetch":
      return nonEmpty(input["url"]) === undefined ? { name, input } : { name: "web_fetch", input };
    default:
      return { name, input };
  }
}

function toolTracker(agent: AcpAgent, writer: AgentWriter) {
  const calls = new Map<string, TrackedCall>();

  return {
    busy: () => [...calls.values()].some((call) => !call.done),

    handle(call: ToolCall) {
      let active = calls.get(call.id);

      if (active === undefined) {
        active = {
          name: call.name ?? agent.extractToolName?.(call) ?? call.kind ?? "tool",
          kind: call.kind,
          input: {},
          locations: [],
          content: [],
          streamed: "",
          done: false,
        };
        calls.set(call.id, active);
      }

      if (active.done) return;
      active.kind = call.kind ?? active.kind;
      if (call.rawInput !== undefined) active.input = call.rawInput;
      if (call.locations !== undefined) active.locations = call.locations;
      if (call.content !== undefined) active.content = call.content;
      if (call.rawOutput !== undefined) active.output = call.rawOutput;
      writer.tool({ id: call.id, ...nyteCall(active) });

      const text = active.content
        .flatMap((item) => (item.type === "text" ? [item.text] : []))
        .join("\n");

      if (text.startsWith(active.streamed) && text !== active.streamed) {
        writer.toolOutput(call.id, text.slice(active.streamed.length));
        active.streamed = text;
      }

      if (call.status !== "completed" && call.status !== "failed") return;
      active.done = true;

      const edits: ChatsWrite[] = active.content.flatMap((item) =>
        item.type === "diff"
          ? [{ path: item.path, old_text: item.oldText, new_text: item.newText }]
          : [],
      );
      const { output } = active;

      writer.toolResult(call.id, {
        text:
          text !== ""
            ? text
            : typeof output === "string"
              ? output
              : edits.length > 0
                ? edits.map((edit) => `Edited ${edit.path}`).join("\n")
                : output == null
                  ? ""
                  : JSON.stringify(output),
        outcome: call.status === "failed" ? "error" : "ok",
        edits,
      });
    },
  };
}

function inactivityWatchdog(agent: AcpAgent, busy: () => boolean, onTimeout: () => void) {
  const timeoutMs = agent.idleTimeoutMs;
  let timer: NodeJS.Timeout | undefined;
  let active = false;
  let failure: Error | undefined;

  const arm = (): void => {
    if (timeoutMs === undefined || !active) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (busy()) {
        arm();

        return;
      }
      const silence =
        timeoutMs >= 60_000
          ? `${Math.round(timeoutMs / 60_000)} minutes`
          : `${Math.round(timeoutMs / 1000)} seconds`;

      failure = new Error(
        `${agent.name} sent nothing for ${silence}, so the turn was ended. Send again to go on.`,
      );
      onTimeout();
    }, timeoutMs);
    timer.unref();
  };

  return {
    get failure() {
      return failure;
    },
    start() {
      active = true;
      arm();
    },
    touch: arm,
    stop() {
      active = false;
      clearTimeout(timer);
    },
  };
}

function requiresSignIn(error: unknown): boolean {
  return error instanceof RpcError && error.code === AUTH_REQUIRED;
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
