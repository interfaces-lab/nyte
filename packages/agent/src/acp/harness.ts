import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentEnv, findCommand, findExecutable } from "../agents/find.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { RpcError } from "../agents/rpc-process.ts";
import type { AgentCommand } from "../agents/rpc-process.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import type { Harness, HarnessSession, SessionOptions, TurnSink } from "../harness/harness.ts";
import { RunFailure } from "../run-failure.ts";
import type { AcpAgent, SteeringMode } from "./agents.ts";
import { authenticateWithAgent, formatAgentError } from "./auth.ts";
import { AUTH_REQUIRED, connectAcp, findDefaultAllowOptionId } from "./client.ts";
import type { AcpClient, AcpSession, PromptBlock, PromptResult } from "./client.ts";
import { createTurnUpdateTracker } from "./updates.ts";
import type { TurnUpdateTracker } from "./updates.ts";

const SETUP_TIMEOUT_MS = 60_000;

export function acpHarness(agent: AcpAgent): Harness {
  const notInstalled = `${agent.name} isn't installed on this computer, or \`${[agent.command, ...agent.args].join(" ")}\` doesn't start. Install ${agent.name}, then refresh the models.`;
  const signedOut = (): RunFailure =>
    new RunFailure(
      "auth",
      `${agent.name} isn't signed in. Choose Sign in with ${agent.name} in the models settings, then send again.`,
    );
  const command = async (
    env: NodeJS.ProcessEnv,
    cwd: string,
    find: SessionOptions["find"] = (name) => findCommand(name, env, undefined),
  ): Promise<AgentCommand> => {
    const [executable, ...before] = (await find(agent.command)) ?? [];

    if (executable === undefined) throw new Error(notInstalled);

    return {
      name: agent.name,
      command: executable,
      args: [...before, ...agent.args],
      cwd,
      env: agentEnv(env, agent.env),
    };
  };

  return {
    id: agent.id,
    name: agent.name,
    maxToolWaitS: agent.maxToolWaitS,

    async detect({ env, signal, log }) {
      if (findExecutable(agent.command, env) === undefined) {
        return { unavailableReason: notInstalled };
      }
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(SETUP_TIMEOUT_MS)]);
      const cwd = mkdtempSync(path.join(os.tmpdir(), "nyte-acp-"));
      let client: AcpClient | undefined;

      try {
        client = await connectAcp({
          command: await command(env, cwd),
          timeoutMs: SETUP_TIMEOUT_MS,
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
            accounts: await client.readAccounts({ timeoutMs: SETUP_TIMEOUT_MS, signal: deadline }),
          };
        } finally {
          await session.closeRemote();
        }
      } catch (error) {
        if (client !== undefined && requiresSignIn(error)) {
          return {
            unavailableReason: signedOut().message,
            signedOut: true,
            accounts: await client.readAccounts({
              timeoutMs: SETUP_TIMEOUT_MS,
              signal: deadline,
            }),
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

    async open({ cwd, env, find, resume, ephemeral, model, tools, signal }) {
      const client = await connectAcp({
        command: await command(env, cwd, find),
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

        await opened.configure(model, signal);

        return opened;
      } catch (error) {
        await client.close();
        throw requiresSignIn(error) ? signedOut() : error;
      }
    },

    async signIn(request, env) {
      const login = await command(env, os.homedir());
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
        command: await command(env, os.homedir()),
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
  const trackers = new WeakMap<TurnSink, TurnUpdateTracker>();

  return {
    id: session.id,

    get hasExited() {
      return client.hasExited;
    },

    async configure({ id: model, thinking }, signal) {
      const setup = { signal, timeoutMs: SETUP_TIMEOUT_MS };

      if (!(await session.selectModel(model, setup))) {
        throw new Error(
          `${agent.name} no longer offers the model ${model}. Choose another model, then send again.`,
        );
      }
      await session.applyThinking(thinking, setup);
    },

    async prompt(input, sink) {
      const tracker = trackers.get(sink) ?? createTurnUpdateTracker(agent, sink);

      trackers.set(sink, tracker);
      const results: PromptResult[] = [];
      let asking = 0;
      const watchdog = inactivityWatchdog(
        agent,
        () => asking > 0 || tracker.hasActiveWork(),
        () => void client.close(),
      );

      touch = watchdog.touch;
      state.billed ??= session.cost;
      const unsubscribe = session.subscribe({
        update(update) {
          watchdog.touch();
          tracker.handleUpdate(update);
        },
        permission: (request) => {
          watchdog.touch();

          if (agent.shouldPromptUser?.(request) !== true) {
            return Promise.resolve(findDefaultAllowOptionId(request.options));
          }
          asking += 1;

          return askOwner(sink, request.title ?? "Choose an option.", request.options).finally(
            () => {
              asking -= 1;
              watchdog.touch();
            },
          );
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

      const failed = results.find((result) => result.error !== undefined)?.error;

      if (failed !== undefined) {
        throw failed.code === AUTH_REQUIRED
          ? state.signedOut()
          : new RunFailure("provider", failed.message);
      }

      const stops = new Set(results.map((result) => result.stopReason));

      if (stops.has("error")) {
        throw new RunFailure("provider", `${agent.name} failed the turn.`);
      }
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

async function askOwner(
  sink: TurnSink,
  text: string,
  options: readonly { readonly optionId: string; readonly name: string }[],
): Promise<string | undefined> {
  const answer = await sink.ask(text, [
    ...options.map((option) => ({ id: option.optionId, label: option.name })),
    { id: "dismiss", label: "Dismiss" },
  ]);

  return options.some((option) => option.optionId === answer.action) ? answer.action : undefined;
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
    ...(prompt.context === undefined ? [] : [{ type: "text" as const, text: prompt.context }]),
    { type: "text", text: prompt.text },
    ...prompt.images.map((image): PromptBlock => ({
      type: "image",
      data: image.base64,
      mimeType: image.mime,
    })),
  ];
}
