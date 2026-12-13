import { spawn } from "node:child_process";
import { RpcError } from "../agents/rpc.ts";
import type { SignIn } from "../providers/provider.ts";
import type { AcpAgent } from "./agents.ts";
import type { AcpClient, AuthMethod } from "./client.ts";

const LINK_TIMEOUT_MS = 60_000;

const LINK = /https:\/\/\S+/u;

const OUTPUT_KEPT = 4000;

export interface Launch {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
}

/**
 * Walks the owner through one of the sign-ins the agent offers: they choose the method when there
 * are several, and every step the agent needs is shown or asked. Resolves once the agent has
 * signed in; rejects with what to do instead when Nyte can't do the method for them.
 */
export async function signInWith(
  agent: AcpAgent,
  client: AcpClient,
  launch: Launch,
  request: SignIn,
): Promise<void> {
  const methods = client.info.authMethods;
  const method = methods.length === 1 ? methods[0] : await choose(agent, methods, request);

  if (method === undefined) {
    throw new Error(
      `${agent.name} offers no way to sign in through Nyte. Sign in inside ${agent.name} itself, then refresh the models.`,
    );
  }

  if (method.type === "terminal") {
    if (agent.pasteLogin?.includes(method.id) === true) {
      await relayLogin(agent, method, launch, request);

      return;
    }

    throw terminalOnly(agent, [launch.command, ...launch.args, ...method.args]);
  }

  if (method.terminalCommand !== undefined) throw terminalOnly(agent, method.terminalCommand);

  request.show({
    type: "waiting",
    message:
      request.browser === "host"
        ? `Finish signing in with ${method.name} in the window ${agent.name} opened.`
        : `${agent.name} opens its sign-in in a browser on the computer Nyte runs on. Finish there, or cancel and choose another way.`,
  });

  try {
    await client.authenticate(method.id, request.signal);
  } catch (error) {
    if (request.signal.aborted) throw error;

    throw new Error(`${agent.name} couldn't sign in with ${method.name}: ${said(error)}`, {
      cause: error,
    });
  }
}

async function choose(
  agent: AcpAgent,
  methods: readonly AuthMethod[],
  request: SignIn,
): Promise<AuthMethod | undefined> {
  if (methods.length === 0) return undefined;
  const answer = await request.ask({
    type: "choose",
    message: `How do you want to sign in to ${agent.name}?`,
    options: methods.map((method) => ({ id: method.id, label: method.name })),
  });
  const method = methods.find((offered) => offered.id === answer);

  if (method === undefined) {
    throw new Error(`${agent.name} offers no sign-in called ${answer}. Start the sign-in again.`);
  }

  return method;
}

async function relayLogin(
  agent: AcpAgent,
  method: AuthMethod,
  launch: Launch,
  request: SignIn,
): Promise<void> {
  const child = spawn(launch.command, [...launch.args, ...method.args], {
    cwd: launch.cwd,
    env: { ...launch.env, ...method.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "";
  const linked = Promise.withResolvers<string>();
  const exited = new Promise<number | null>((resolve) => {
    child.once("close", (code) => resolve(code));
    child.once("error", () => resolve(null));
  });
  const read = (chunk: Buffer): void => {
    output = (output + chunk.toString("utf8")).slice(-OUTPUT_KEPT);
    const link = LINK.exec(output)?.[0];

    if (link !== undefined) linked.resolve(link);
  };
  const stop = (): void => {
    child.kill();
  };
  const tooLong = setTimeout(stop, LINK_TIMEOUT_MS);

  child.stdout.on("data", read);
  child.stderr.on("data", read);
  child.stdin.on("error", () => undefined);
  request.signal.addEventListener("abort", stop, { once: true });

  try {
    const link = await Promise.race([linked.promise, exited.then(() => undefined)]);

    clearTimeout(tooLong);

    if (link === undefined) {
      throw new Error(
        `${agent.name} ended its sign-in without a link to open: ${lastLine(output)}`,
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

    if ((await exited) !== 0) {
      request.signal.throwIfAborted();

      throw new Error(`${agent.name} couldn't sign in: ${lastLine(output)}`);
    }
  } finally {
    clearTimeout(tooLong);
    request.signal.removeEventListener("abort", stop);
    child.kill();
  }
}

function terminalOnly(agent: AcpAgent, command: readonly string[]): Error {
  return new Error(
    `${agent.name} signs in only in a terminal. Run \`${command.join(" ")}\` in a terminal on this computer, then refresh the models.`,
  );
}

/** What an agent said when it refused a request, without the method's name in front. */
export function said(error: unknown): string {
  if (error instanceof RpcError) return error.message.slice(error.message.indexOf(": ") + 2);

  return error instanceof Error ? error.message : String(error);
}

function lastLine(output: string): string {
  return (
    output
      .split("\n")
      .map((line) => line.trim())
      .findLast((line) => line !== "") ?? "it said nothing."
  );
}
