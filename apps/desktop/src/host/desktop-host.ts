import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { asId, isJsonObject, readJson } from "@nyte-ai/schema";
import type { HostActivity } from "@nyte-ai/schema";
import { connect, SdkError } from "@nyte-ai/sdk/client";
import type { ClientConnection, LinkState, Live, SessionInfo } from "@nyte-ai/sdk/client";
import type {
  HostEvent,
  OpenWorkspaceOutcome,
  RegisterWorkspaceOutcome,
  SelectedWorkspace,
  ServerConnectOutcome,
  ServerState,
} from "@nyte-ai/app/contract/bridge.ts";
import { connectionProblem, hostAddress } from "@nyte-ai/app/contract/connection.ts";
import type {
  CallHandler,
  CallInput,
  CallOutput,
  CallPath,
  CallTable,
  HostCallPath,
} from "../shared/ipc.ts";
import { HOST_PORT_ORIGIN } from "../shared/host-port.ts";
import type { HostWindow } from "../shared/host-window.ts";
import { planAttention, reconcileReminders } from "../shared/attention.ts";
import type { AttentionDelivery, AttentionReminder, AttentionSeen } from "../shared/attention.ts";
import { DEFAULT_DESKTOP_SETTINGS } from "@nyte-ai/app/contract/desktop-settings.ts";
import type { DesktopSettings } from "@nyte-ai/app/contract/desktop-settings.ts";
import { restorableFolder } from "../shared/window-workspace.ts";
import { registerFolder } from "@nyte-ai/app/contract/register-folder.ts";
import { desktopSettings } from "./host-settings.ts";
import { ExpectedHostError } from "../shared/errors.ts";
import { callTable } from "../shared/ipc-call.ts";

export interface DesktopHostDependencies {
  readonly home: string;
  readonly connection: Promise<ClientConnection>;
  readonly appVersion: string;
  readonly keepAwake?: (awake: boolean) => void;
  readonly settingsChanged?: (settings: DesktopSettings) => void;
  readonly alert?: (delivery: AttentionDelivery) => void;
  readonly badge?: (count: number) => void;
  readonly mediaOrigin?: string;
  emitHostEvent(event: HostEvent): void;
}

type HostCalls = { readonly [P in HostCallPath]: CallHandler<P> };

function working(session: SessionInfo): boolean {
  return session.heads.some(
    (head) => head.execution.kind === "live" || head.execution.kind === "retrying",
  );
}

const WATCH_RETRY_MS = 250;

const WATCH_RETRY_CAP_MS = 30_000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const wake = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", wake);
      resolve();
    };

    const timer = setTimeout(wake, ms);
    signal.addEventListener("abort", wake, { once: true });
  });
}

function linkedServer(url: string, state: LinkState): ServerState | null {
  switch (state.kind) {
    case "connecting":
      return null;
    case "open":
      return { kind: "connected", baseUrl: url, version: state.version };
    case "away":
    case "closed":
      return { kind: "unavailable", baseUrl: url, problem: connectionProblem(null) };
    case "refused":
      return { kind: "unavailable", baseUrl: url, problem: connectionProblem(state.error) };
    default: {
      const _exhaustive: never = state;

      return _exhaustive;
    }
  }
}

export function throwForRenderer(cause: unknown): never {
  if (cause instanceof SdkError) {
    throw new ExpectedHostError({ code: cause.code, message: cause.message });
  }

  throw cause;
}

interface ServerWatch {
  readonly url: string;
  readonly stop: AbortController;
  readonly first: PromiseWithResolvers<void>;
  state: ServerState | undefined;
}

function serverClient(version: string) {
  return { kind: "app", name: "Nyte", version } as const;
}

async function probeServer(url: string, version: string): Promise<string> {
  const connection = await connect({ url, client: serverClient(version) });

  try {
    const state = await settledLink(connection.link);

    if (state.kind === "refused") throw state.error;

    if (state.kind !== "open") throw new SdkError("unavailable", "The host stopped answering.");

    return state.version;
  } finally {
    await connection.close();
  }
}

function settledLink(link: Live<LinkState>): Promise<LinkState> {
  return new Promise((resolve) => {
    const check = (): void => {
      const state = link.snapshot();

      if (state.kind === "connecting") return;
      stop();
      resolve(state);
    };

    const stop = link.subscribe(check);
    check();
  });
}

async function readSavedServer(path: string): Promise<string | undefined> {
  const saved = readJson(await readFile(path, "utf8").catch(() => ""));

  return isJsonObject(saved) && typeof saved.url === "string" ? hostAddress(saved.url) : undefined;
}

export class DesktopHost {
  private readonly deps: DesktopHostDependencies;
  private readonly serverFile: string;
  private settings: DesktopSettings = DEFAULT_DESKTOP_SETTINGS;
  private rows: readonly SessionInfo[] = [];
  private readonly watching = new AbortController();
  private awake = false;
  private readonly since = Date.now();
  private seen: AttentionSeen | undefined;
  private badge = 0;
  private readonly reminders = new Map<
    string,
    { readonly signature: string; readonly timer: ReturnType<typeof setInterval> }
  >();
  private server: Promise<ServerWatch | undefined> | undefined;
  private closing: Promise<void> | undefined;

  constructor(dependencies: DesktopHostDependencies) {
    this.deps = dependencies;
    this.serverFile = join(dependencies.home, ".nyte", "server.json");

    this.followView();
  }

  private followView(): void {
    void this.deps.connection.then(
      async (connection) => {
        this.followRows(connection);

        for await (const view of connection.watch()) {
          if (this.watching.signal.aborted) return;
          this.settings = desktopSettings(view);
          this.deps.settingsChanged?.(this.settings);
          this.holdAwake();

          if (this.seen !== undefined) this.attend();
        }
      },
      () => undefined,
    );
  }

  private followRows(connection: ClientConnection): void {
    const directory = connection.sessions.open({ parents: { kind: "all" } });

    const stop = directory.subscribe(() => {
      const snapshot = directory.snapshot();

      if (snapshot === null) return;
      this.rows = snapshot.ids.flatMap((id) => {
        const row = snapshot.rows.get(id);

        return row === undefined ? [] : [row];
      });
      this.holdAwake();
      this.attend();
    });

    this.watching.signal.addEventListener(
      "abort",
      () => {
        stop();
        directory.close();
      },
      { once: true },
    );
  }

  private readonly callHost: ClientConnection["call"] = async (name, input) =>
    (await this.deps.connection).call(name, input);

  private attend(): void {
    if (this.closing !== undefined) return;

    const plan = planAttention({
      previous: this.seen,
      rows: this.rows,
      settings: this.settings,
      since: this.since,
    });

    this.seen = plan.seen;

    for (const delivery of plan.deliveries) this.deps.alert?.(delivery);

    if (plan.badge !== this.badge) {
      this.badge = plan.badge;
      this.deps.badge?.(plan.badge);
    }

    this.remind(plan.reminders);
  }

  private remind(reminders: readonly AttentionReminder[]): void {
    const every = this.settings.remindMinutes * 60_000;
    const changes = reconcileReminders(this.reminders, reminders, every);

    for (const id of changes.stop) {
      clearInterval(this.reminders.get(id)?.timer);
      this.reminders.delete(id);
    }

    for (const reminder of changes.start) {
      const timer = setInterval(() => this.deps.alert?.(reminder.delivery), every);
      this.reminders.set(reminder.id, { signature: reminder.signature, timer });
    }
  }

  private holdAwake(): void {
    const awake = this.closing === undefined && this.settings.keepAwake && this.rows.some(working);

    if (awake === this.awake) return;
    this.awake = awake;
    this.deps.keepAwake?.(awake);
  }

  call<P extends CallPath>(
    window: HostWindow,
    path: P,
    input: CallInput<P>,
  ): Promise<CallOutput<P>> {
    return callTable(this.handlers, window, path, input);
  }

  private readonly handlers: CallTable = {
    "host.endpoint": async () => {
      await this.deps.connection;

      return {
        url: HOST_PORT_ORIGIN,
        version: this.deps.appVersion,
        ...(this.deps.mediaOrigin === undefined ? {} : { mediaOrigin: this.deps.mediaOrigin }),
      };
    },
    "host.restore": (_window, { session }) => this.chatFolder(session),
    "host.openWorkspace": (_window, { path }) => this.openWorkspace(path, false),
    "host.registerWorkspace": (_window, { path }) => this.registerWorkspace(path),
    "host.trustWorkspace": (_window, { path }) => this.openWorkspace(path, true),
    "host.server.state": () => this.serverState(),
    "host.server.connect": (_window, input) => this.connectServer(input),
    "host.server.disconnect": async () => {
      await rm(this.serverFile, { force: true });
      await this.watchServer(undefined);
      this.deps.emitHostEvent({ kind: "server_changed" });
    },
  } satisfies HostCalls;

  registerWorkspace(path: string): Promise<RegisterWorkspaceOutcome> {
    return registerFolder(() => this.deps.connection, path, false, "local");
  }

  async localWorkspaces(): Promise<readonly SelectedWorkspace[]> {
    const host = await this.deps.connection;

    return (await host.workspaces.list()).flatMap((workspace) =>
      workspace.availability.kind === "available" &&
      workspace.target.kind === "local" &&
      "path" in workspace.target
        ? [{ id: workspace.id, path: workspace.target.path, name: basename(workspace.target.path) }]
        : [],
    );
  }

  suspend(): void {
    if (!this.settings.pauseOnSleep) return;
    void this.callHost("host.execution.pause", {}).catch(() => undefined);
  }

  resume(): void {
    void this.callHost("host.execution.resume", {}).catch(() => undefined);
  }

  close(): Promise<void> {
    if (this.closing === undefined) {
      this.watching.abort();
      this.holdAwake();
      this.remind([]);
      this.closing = Promise.resolve();
    }

    return this.closing;
  }

  async updateActivity(): Promise<HostActivity> {
    return (await this.deps.connection).host.activity();
  }

  private async chatFolder(session: string): Promise<SelectedWorkspace | undefined> {
    const host = await this.deps.connection;

    const info = await host
      .session(asId<"session">(session))
      .info()
      .catch(() => null);

    if (info === null) return undefined;

    return restorableFolder(
      await host
        .workspace(info.workspace)
        .info()
        .catch(() => null),
    );
  }

  private async openWorkspace(path: string, trust: boolean): Promise<OpenWorkspaceOutcome> {
    const registered = await registerFolder(() => this.deps.connection, path, trust, "local");

    return registered.kind === "failed"
      ? registered
      : { kind: "opened", workspace: registered.workspace, needsTrust: registered.needsTrust };
  }

  private async serverState(): Promise<ServerState> {
    this.server ??= readSavedServer(this.serverFile).then((url) => this.startServer(url));
    const watch = await this.server;

    if (watch === undefined) return { kind: "none" };
    await watch.first.promise;

    return watch.state ?? { kind: "none" };
  }

  private async connectServer(input: { readonly address: string }): Promise<ServerConnectOutcome> {
    const url = hostAddress(input.address);

    if (url === undefined) {
      throw new ExpectedHostError({
        code: "invalid",
        message: "Enter the host's address, like https://studio.example.ts.net.",
      });
    }

    const answered = await probeServer(url, this.deps.appVersion).then(
      (version) => ({ kind: "connected" as const, baseUrl: url, version }),
      (cause: unknown) => ({ kind: "failed" as const, problem: connectionProblem(cause) }),
    );

    if (answered.kind === "failed") return answered;

    await mkdir(dirname(this.serverFile), { recursive: true, mode: 0o700 });
    await writeFile(this.serverFile, `${JSON.stringify({ url }, null, 2)}\n`, { mode: 0o600 });
    await this.watchServer(url);
    this.deps.emitHostEvent({ kind: "server_changed" });

    return answered;
  }

  private async watchServer(url: string | undefined): Promise<void> {
    const previous = await this.server;
    previous?.stop.abort();
    this.server = Promise.resolve(this.startServer(url));
  }

  private startServer(url: string | undefined): ServerWatch | undefined {
    if (url === undefined || this.closing !== undefined) return undefined;

    const watch: ServerWatch = {
      url,
      stop: new AbortController(),
      first: Promise.withResolvers(),
      state: undefined,
    };

    void this.followServer(watch);

    return watch;
  }

  private async followServer(watch: ServerWatch): Promise<void> {
    const { url } = watch;
    const signal = AbortSignal.any([watch.stop.signal, this.watching.signal]);
    let wait = WATCH_RETRY_MS;

    while (!signal.aborted) {
      const connection = await connect({ url, client: serverClient(this.deps.appVersion) }).catch(
        (cause: unknown) => {
          if (!signal.aborted) {
            this.serverAnswered(watch, {
              kind: "unavailable",
              baseUrl: url,
              problem: connectionProblem(cause),
            });
          }

          return null;
        },
      );

      if (connection !== null) {
        const show = (): void => {
          const state = linkedServer(url, connection.link.snapshot());

          if (state !== null) this.serverAnswered(watch, state);
        };

        const unfollow = connection.link.subscribe(show);
        show();
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve();
          else signal.addEventListener("abort", () => resolve(), { once: true });
        });
        unfollow();
        await connection.close().catch(() => undefined);

        return;
      }

      await pause(wait, signal);
      wait = Math.min(wait * 2, WATCH_RETRY_CAP_MS);
    }
  }

  private serverAnswered(watch: ServerWatch, state: ServerState): void {
    const changed =
      watch.state !== undefined && JSON.stringify(watch.state) !== JSON.stringify(state);

    watch.state = state;
    watch.first.resolve();

    if (changed) this.deps.emitHostEvent({ kind: "server_changed" });
  }
}
