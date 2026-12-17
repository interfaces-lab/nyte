import { open } from "@nyte-ai/sdk/connect";
import type { SavedHost } from "@nyte-ai/sdk/connect";
import type { IdChat } from "@nyte-ai/sdk/server";
import process from "node:process";
import { CliRenderEvents, NativeSession } from "@opentui/core";
import { resolveMode } from "../cli/mode.ts";
import { createHandle, uuidIds } from "../effects/ports.ts";
import type { Ports } from "../effects/ports.ts";
import { terminalPort } from "../effects/terminal-port.ts";
import type { Flags } from "../flags.ts";
import { exitStatus, exitWithin, onEnding, watchTerminal } from "../lifecycle.ts";
import type { Ending } from "../lifecycle.ts";
import { createProgramReports } from "../lib/program-reports.ts";
import { takeResumeToken } from "../lib/program-resume.ts";
import type { Relaunch } from "../lib/program-resume.ts";
import { dialer, reachServer, remoteEndpoint } from "../server/endpoint.ts";
import type { Endpoint } from "../server/endpoint.ts";
import { fileHostStore, hostsPath } from "../server/hosts.ts";
import { remotePort } from "../server/remote.ts";
import { remoteUploader } from "../server/remote-files.ts";
import { openTuiRenderer } from "../services/rendering.ts";
import { registerSyntaxParsers } from "../services/syntax-parsers.ts";
import { mountApp } from "./mount.ts";

function hostLabel(endpoint: Endpoint): string | null {
  if (endpoint.kind === "local") return null;
  if (endpoint.host !== null) return endpoint.host.name;

  try {
    const host = new URL(endpoint.url).hostname;

    if (host === "") return endpoint.url;
    if (host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(host)) return host;

    return host.split(".")[0] || host;
  } catch {
    return endpoint.url;
  }
}

function openConnection(to: Endpoint) {
  return open(
    dialer(to),
    to.kind === "local"
      ? {}
      : { upload: remoteUploader(to.url), ...(to.host === null ? {} : { server: to.host.id }) },
  );
}

/**
 * Runs the full-screen chat until the user quits or the terminal goes away, and answers with the exit code.
 * `pnpm dev` passes a `mount` that swaps the app for edited code on the same renderer and connection.
 */
export async function runTui(
  flags: Flags,
  endpoint: Endpoint,
  mount: typeof mountApp = mountApp,
): Promise<number> {
  // WARNING: take the token before anything is spawned. A child that inherits it can register a command the terminal later runs as the user.
  const resumeToken = takeResumeToken(process.env);

  if (endpoint.kind === "local") await reachServer(endpoint, process.env);
  const { color } = resolveMode(process, false).stdout;

  const signalled = Promise.withResolvers<Ending>();

  const stopEnding = onEnding((ending) => {
    exitWithin(exitStatus(ending));
    signalled.resolve(ending);
  });

  let initialConnection: ReturnType<typeof openConnection> | null =
    endpoint.kind === "remote" ? openConnection(endpoint) : null;

  registerSyntaxParsers();
  const native = new NativeSession(process.stdout);

  let renderer: Awaited<ReturnType<typeof openTuiRenderer>>;

  try {
    renderer = await openTuiRenderer(process.stdin, process.stdout, native);
  } catch (cause) {
    initialConnection?.close();
    stopEnding();
    throw cause;
  }

  const encoder = new TextEncoder();

  const reports = createProgramReports({
    write: (text) => native.write(encoder.encode(text)),
    token: resumeToken,
    pid: process.pid,
    windows: process.platform === "win32",
    now: () => Date.now(),
  });

  const cwd = process.cwd();
  const hosts = fileHostStore(hostsPath(process.env));
  const relaunchFor = (to: Endpoint): Relaunch => ({
    cwd,
    home:
      to.kind === "local" && (flags.home ?? process.env["NYTE_HOME"]) !== undefined
        ? to.home
        : null,
    host: to.kind === "remote" ? (to.host?.name ?? null) : null,
    hostUrl: to.kind === "remote" ? to.url : null,
  });
  let relaunch = relaunchFor(endpoint);

  const terminal = terminalPort(renderer, { reports, relaunch: () => relaunch });

  const continued = (): void => {
    session?.wake();
    reports.regained();
  };

  if (process.platform !== "win32") process.on("SIGCONT", continued);

  const hungUp = Promise.withResolvers<number>();
  const hangUp = (): void => hungUp.resolve(exitStatus("SIGHUP"));
  const unwatchTerminal = watchTerminal(renderer.stdin, [process.stdout, process.stderr], hangUp);
  renderer.once(CliRenderEvents.DESTROY, hangUp);

  const startSession = (to: Endpoint, notice?: string) => {
    const rejoined = Promise.withResolvers<SavedHost>();
    const connection = initialConnection ?? openConnection(to);

    initialConnection = null;
    const remote =
      to.kind === "local"
        ? null
        : remotePort({
            address: to.url,
            host: to.host,
            connection,
            hosts,
            rejoin: (host) => rejoined.resolve(host),
          });
    const ports: Ports = {
      connection,
      terminal,
      composer: createHandle(),
      scroll: createHandle(),
      ids: uuidIds(),
      remote,
    };
    const target: IdChat = flags.target.kind === "chat" ? flags.target.id : ports.ids.chat();
    const app = mount(renderer, ports, {
      cwd,
      target,
      created: flags.target.kind === "chat",
      resumeLatest: flags.target.kind === "latest",
      model: flags.model ?? null,
      thinking: flags.thinking ?? null,
      browser: hasLocalBrowser(process.env) ? "host" : "elsewhere",
      color,
      host: hostLabel(to),
      ...(notice === undefined ? {} : { notice }),
    });

    return {
      app,
      rejoined: rejoined.promise,
      wake() {
        connection.wake();
      },
      close() {
        app.close();
        remote?.close();
        connection.close();
      },
    };
  };

  let session: ReturnType<typeof startSession> | null = null;

  session = startSession(endpoint);
  let status: number;

  for (;;) {
    const ended = await Promise.race([
      session.app.runner.exited.then((code) => ({ kind: "exit", code }) as const),
      session.rejoined.then((host) => ({ kind: "rejoin", host }) as const),
      hungUp.promise.then((code) => ({ kind: "exit", code }) as const),
      signalled.promise.then((signal) => ({ kind: "exit", code: exitStatus(signal) }) as const),
    ]);

    if (ended.kind === "exit") {
      status = ended.code;
      break;
    }

    session.close();
    const next = remoteEndpoint(ended.host);

    relaunch = relaunchFor(next);
    session = startSession(next, `Paired with ${ended.host.name}.`);
  }

  stopEnding();
  exitWithin(status);
  process.off("SIGCONT", continued);
  const endedByUser = status === 0 || status === exitStatus("SIGINT");
  reports.end(endedByUser ? "user" : "other");
  session.close();
  unwatchTerminal();
  await terminal.dispose().catch(() => undefined);
  renderer.destroy();
  await renderer.closed.catch(() => undefined);

  return status;
}

/** Whether a browser this program opens is in front of the person: not over SSH. */
export function hasLocalBrowser(env: Readonly<Record<string, string | undefined>>): boolean {
  return ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"].every((name) => (env[name] ?? "") === "");
}
