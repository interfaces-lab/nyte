import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { RpcError } from "../agents/rpc-process.ts";
import type { AgentCommand } from "../agents/rpc-process.ts";
import type { SignIn } from "../providers/provider.ts";
import { errorMessage, withTimeout } from "../read.ts";
import type { AcpAgent } from "./agents.ts";
import type { AcpClient, AuthMethod } from "./client.ts";

const LINK_DISCOVERY_TIMEOUT_MS = 60_000;
const POST_PASTE_TIMEOUT_MS = 60_000;
const MAX_AUTH_OUTPUT_CHARS = 4000;

export function formatAgentError(error: unknown): string {
  return error instanceof RpcError ? error.reason : errorMessage(error);
}

export async function authenticateWithAgent(
  agent: AcpAgent,
  client: AcpClient,
  command: AgentCommand,
  request: SignIn,
): Promise<void> {
  const methods = client.capabilities.authMethods;

  if (methods.length === 0) {
    throw new Error(
      `${agent.name} offers no way to sign in through Nyte. Sign in inside ${agent.name} itself, then refresh the models.`,
    );
  }

  const method = await selectAuthMethod(agent, methods, request);

  if (method === undefined) return;
  if (method.type === "terminal" && agent.terminalCodeAuthMethodIds?.includes(method.id) === true) {
    await runTerminalCodeLogin(agent, method, command, request);

    return;
  }

  const terminalCommand =
    method.type === "terminal"
      ? [command.command, ...command.args, ...method.args]
      : method.terminalCommand;

  if (terminalCommand !== undefined) {
    throw new Error(
      `${agent.name} signs in only in a terminal. Run \`${terminalCommand.join(" ")}\` in a terminal on this computer, then refresh the models.`,
    );
  }

  request.show({
    type: "waiting",
    message:
      request.browser === "host"
        ? `Finish signing in with ${method.name} in the window ${agent.name} opened.`
        : `${agent.name} opens its sign-in in a browser on the computer Nyte runs on. Finish there, or cancel and choose another way.`,
  });

  try {
    await client.authenticate(method.id, { signal: request.signal });
  } catch (error) {
    if (request.signal.aborted) throw error;
    throw new Error(
      `${agent.name} couldn't sign in with ${method.name}: ${formatAgentError(error)}`,
      { cause: error },
    );
  }
}

async function selectAuthMethod(
  agent: AcpAgent,
  methods: readonly AuthMethod[],
  request: SignIn,
): Promise<AuthMethod | undefined> {
  if (methods.length === 1) return methods[0];

  const chosenId = await request.ask({
    type: "choose",
    message: `How do you want to sign in to ${agent.name}?`,
    options: methods.map((offered) => ({ id: offered.id, label: offered.name })),
  });
  const method = methods.find((offered) => offered.id === chosenId);

  if (method === undefined) {
    throw new Error(`${agent.name} offers no sign-in called ${chosenId}. Start the sign-in again.`);
  }

  return method;
}

async function runTerminalCodeLogin(
  agent: AcpAgent,
  method: AuthMethod,
  command: AgentCommand,
  request: SignIn,
): Promise<void> {
  const child = spawn(command.command, [...command.args, ...method.args], {
    cwd: command.cwd,
    env: { ...command.env, ...method.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const linkReady = Promise.withResolvers<string>();
  const exited = new Promise<number | null>((resolve) => {
    child.once("close", (code) => resolve(code));
    child.once("error", () => resolve(null));
  });
  let combinedOutput = "";
  let linkDiscoveryTimedOut = false;

  const watchStream = (stream: Readable): void => {
    let buffer = "";

    stream.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");

      buffer = (buffer + text).slice(-MAX_AUTH_OUTPUT_CHARS);
      combinedOutput = (combinedOutput + text).slice(-MAX_AUTH_OUTPUT_CHARS);
      const match = /(https:\/\/\S+)\s/u.exec(buffer);

      if (match?.[1] !== undefined) linkReady.resolve(match[1]);
    });
    stream.once("end", () => {
      const match = /(https:\/\/\S+)/u.exec(buffer);

      if (match?.[1] !== undefined) linkReady.resolve(match[1]);
    });
  };

  const stopChild = (): void => {
    child.kill();
  };

  const discoveryTimer = setTimeout(() => {
    linkDiscoveryTimedOut = true;
    stopChild();
  }, LINK_DISCOVERY_TIMEOUT_MS);

  watchStream(child.stdout);
  watchStream(child.stderr);
  child.stdin.on("error", () => undefined);
  request.signal.addEventListener("abort", stopChild, { once: true });

  try {
    const link = await Promise.race([linkReady.promise, exited.then(() => undefined)]);

    clearTimeout(discoveryTimer);
    if (link === undefined) {
      request.signal.throwIfAborted();
      if (linkDiscoveryTimedOut) {
        throw new Error(
          `${agent.name} didn't print a sign-in link within ${LINK_DISCOVERY_TIMEOUT_MS / 1000} seconds.`,
        );
      }
      throw new Error(
        `${agent.name} ended its sign-in without a link to open: ${lastOutputLine(combinedOutput)}`,
      );
    }

    request.show({
      type: "open",
      url: link,
      message: `Open this link and sign in to ${agent.name}.`,
    });
    const code = await request.ask({
      type: "paste",
      message: "Paste the code the page shows once you have signed in.",
      placeholder: "Code",
    });

    child.stdin.end(`${code.trim()}\n`);
    request.show({ type: "waiting", message: `Waiting for ${agent.name} to take the code.` });

    const exitCode = await withTimeout(
      exited,
      POST_PASTE_TIMEOUT_MS,
      `${agent.name} didn't finish signing in within ${POST_PASTE_TIMEOUT_MS / 1000} seconds.`,
      request.signal,
    );

    if (exitCode !== 0) {
      request.signal.throwIfAborted();
      throw new Error(`${agent.name} couldn't sign in: ${lastOutputLine(combinedOutput)}`);
    }
  } finally {
    clearTimeout(discoveryTimer);
    request.signal.removeEventListener("abort", stopChild);
    child.kill();
  }
}

function lastOutputLine(output: string): string {
  return (
    output
      .split("\n")
      .map((line) => line.trim())
      .findLast((line) => line !== "") ?? "it said nothing."
  );
}
