import { execFile, spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { app } from "electron";
import {
  bundledHostAgentJob,
  developmentHostAgentJob,
  hostAgentPlist,
} from "../shared/host-agent-job.ts";
import { PACKAGED_BUILDS } from "../shared/desktop-builds.ts";
import type { PackagedBuild } from "../shared/desktop-builds.ts";

const execute = promisify(execFile);

export type AgentRegistration = Electron.LoginItemSettings["status"];

export interface HostAgent {
  readonly label: string;
  start(): Promise<AgentRegistration>;
  registration(): Promise<AgentRegistration>;
  pid(): Promise<number | null>;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

export interface HostAgentOptions {
  readonly build: PackagedBuild | null;
  readonly home: string;
  readonly nyteHome: string;
  readonly appPath: string;
  readonly executable: string;
  readonly entry: string;
  readonly label: string | undefined;
}

export function hostAgent(options: HostAgentOptions): HostAgent {
  if (process.platform !== "darwin") return detachedHost(options);

  return options.build === null ? developmentAgent(options) : loginItemAgent(options);
}

function loginItemAgent(options: HostAgentOptions): HostAgent {
  const job = bundledHostAgentJob({
    appId: appId(options),
    executable: basename(options.executable),
  });

  const service = { type: "agentService", serviceName: `${job.label}.plist` } as const;
  const registration = async (): Promise<AgentRegistration> =>
    app.getLoginItemSettings(service).status;

  return {
    label: job.label,
    async start() {
      app.setLoginItemSettings({ ...service, openAtLogin: true });

      return registration();
    },
    registration,
    pid: () => launchdPid(job.label),
    restart: () => kickstart(job.label),
    async stop() {
      app.setLoginItemSettings({ ...service, openAtLogin: false });
    },
  };
}

function developmentAgent(options: HostAgentOptions): HostAgent {
  const label = options.label ?? `${appId(options)}.go.dev.host`;
  const path = join(options.nyteHome, `${label}.plist`);

  const job = developmentHostAgentJob({
    label,
    server: developmentServer(options),
    executable: options.executable,
    entry: options.entry,
    home: options.home,
    nyteHome: options.nyteHome,
    environment: process.env,
  });

  const loaded = (): Promise<boolean> =>
    execute("launchctl", ["print", target(label)]).then(
      () => true,
      () => false,
    );

  const start = async (): Promise<AgentRegistration> => {
    const plist = hostAgentPlist(job);
    const written = await readFile(path, "utf8").catch(() => null);

    if (written === plist && (await loaded())) return "enabled";
    await mkdir(join(options.nyteHome, "logs"), { recursive: true, mode: 0o700 });
    await writeFile(path, plist);
    await execute("launchctl", ["bootout", target(label)]).catch(() => undefined);
    await bootstrap(path);

    return "enabled";
  };

  return {
    label,
    start,
    registration: async () => ((await loaded()) ? "enabled" : "not-registered"),
    pid: () => launchdPid(label),
    async restart() {
      await start();
      await kickstart(label);
    },
    async stop() {
      await execute("launchctl", ["bootout", target(label)]).catch(() => undefined);
    },
  };
}

function detachedHost(options: HostAgentOptions): HostAgent {
  const label = options.label ?? `${appId(options)}.go.host`;

  const serverPath =
    options.build === null
      ? developmentServer(options)
      : join(process.resourcesPath, "nyte-server");

  const launch = (): void =>
    spawn(
      serverPath,
      [
        "server",
        "--state",
        join(options.nyteHome, "server"),
        "--socket",
        join(options.nyteHome, "server", "nyte.sock"),
        "--runtime",
        options.executable,
        "--runtime-arg",
        options.entry,
      ],
      {
        detached: true,
        stdio: "ignore",
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
          HOME: options.home,
          NYTE_HOME: options.nyteHome,
        },
      },
    ).unref();

  const registration = async (): Promise<AgentRegistration> =>
    process.platform === "win32" ? "not-found" : "enabled";

  return {
    label,
    async start() {
      if (process.platform !== "win32") launch();

      return registration();
    },
    registration,
    pid: async () => null,
    async restart() {
      if (process.platform !== "win32") launch();
    },
    stop: async () => undefined,
  };
}

function appId(options: HostAgentOptions): string {
  return (options.build ?? PACKAGED_BUILDS.production).appId;
}

function developmentServer(options: HostAgentOptions): string {
  return join(options.appPath, "..", "..", "server", "nyte");
}

async function bootstrap(path: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const failed = await execute("launchctl", ["bootstrap", domain(), path]).then(
      () => null,
      (cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause), { cause })),
    );

    if (failed === null) return;

    if (attempt === 10) throw failed;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function launchdPid(label: string): Promise<number | null> {
  const printed = await execute("launchctl", ["print", target(label)]).catch(() => null);
  const found = printed === null ? undefined : /^\s*pid = (\d+)$/mu.exec(printed.stdout)?.[1];

  return found === undefined ? null : Number(found);
}

async function kickstart(label: string): Promise<void> {
  await execute("launchctl", ["kickstart", "-k", target(label)]);
}

function domain(): string {
  const uid = process.getuid?.();

  if (uid === undefined) throw new Error("launchd needs a user id.");

  return `gui/${String(uid)}`;
}

function target(label: string): string {
  return `${domain()}/${label}`;
}
