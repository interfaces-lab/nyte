import { api, connect, methods, patchFailed, ServerError } from "../server/client.ts";
import type {
  CallOptions,
  Method,
  Params,
  Result,
  Server,
  ServerSocket,
  Serving,
  Stream,
} from "../server/client.ts";
import { cell } from "./live.ts";
import type { Live } from "./live.ts";
import { createOutbox } from "./outbox.ts";
import type { Outbox, OutboxStore, Upload } from "./outbox.ts";

export type { CallOptions, Serving } from "../server/client.ts";

export type Dial = (serve?: readonly string[]) => ServerSocket;
export type ServerInfo = Result<"server.version">;

export type RefusedReason = "other-server" | "unpaired";

export type Fit = "fits" | "update_client" | "update_server";

export type ConnectionState =
  | { readonly kind: "connecting" }
  | { readonly kind: "open"; readonly server: ServerInfo; readonly fit: Fit }
  | {
      readonly kind: "away";
      readonly reason: string;
      readonly since: number;
      readonly unstable: boolean;
    }
  | { readonly kind: "refused"; readonly reason: RefusedReason; readonly message: string }
  | { readonly kind: "closed" };

export interface OpenOptions {
  readonly outbox?: OutboxStore;
  readonly upload?: Upload;
  readonly server?: string;
  readonly serving?: Serving;
  readonly ready?: (signal: AbortSignal) => Promise<void>;
  readonly onUnsupported?: (method: Method) => void;
}

export interface ConnectionCallOptions extends CallOptions {
  /**
   * Whether the call waits however long the server is away. By default a read does, and so do a
   * message, typing, and a window's own state on the server. Any other call is an action: it is given up
   * after a short wait, so it can't land long after the owner asked. Give false to a read that an
   * action follows.
   */
  readonly waits?: boolean;
}

export interface Connection extends Pick<Server, "watch" | "close"> {
  readonly state: Live<ConnectionState>;
  readonly retry: Live<number | undefined>;
  readonly outbox: Outbox;
  call<M extends Method>(
    method: M,
    params: Params<M>,
    options?: ConnectionCallOptions,
  ): Promise<Result<M>>;
  supports<M extends Method>(method: M, param?: keyof Params<M> & string): boolean;
  wake(): void;
  resume(): void;
}

const OPEN = 1;
const FIRST_RETRY_MS = 250;
const LONGEST_RETRY_MS = 5000;
const LONGEST_UNSTABLE_RETRY_MS = 30_000;
const UNSTABLE_AFTER_EARLY_DROPS = 3;
const HEALTHY_AFTER_MS = 5000;
const DIAL_DEADLINE_MS = 15_000;
const WAKE_REDIALS_AFTER_MS = 5000;
const WAKE_QUIET_MS = 1000;
const WAKE_RACE_MS = 110;
const WAKE_LONGEST_RACE_MS = 1000;
const WAKE_PROBE_MS = 3000;
const WAKE_STALE_PROBE_MS = 1500;
const WAKE_STALE_QUIET_MS = 10_000;
const PROBE_MS = 15_000;
const RESUME_PROBE_MS = 2000;
const HEARTBEAT_MS = 10_000;
const SERVER_DROPS_AFTER_MS = 45_000;
const ACTION_WAIT_MS = 10_000;
const CLOSED = "The connection to the server closed.";
const SILENT = "The server didn't answer.";
const UNSENT = "Couldn't reach the Nyte server. Try again once it's connected.";
const UNANSWERED =
  "The connection dropped before the server answered, so this may have gone through.";
const CUT_SHORT = "The connection dropped before this finished.";

const STARTING: ReadonlySet<Method> = new Set<Method>(["tests.follow"]);

const WAITING: ReadonlySet<Method> = new Set<Method>([
  "blobs.read",
  "canvas.read",
  "canvas.report",
  "canvas.state",
  "chats.create",
  "chats.list",
  "chats.read",
  "chats.send",
  "commands.list",
  "desks.change",
  "desks.create",
  "documents.change",
  "documents.read",
  "entries.list",
  "entries.read",
  "files.list",
  "files.read",
  "files.stat",
  "git.blame",
  "git.blob",
  "git.changes",
  "git.file",
  "git.log",
  "git.patches",
  "git.refs",
  "git.status",
  "github.status",
  "language.request",
  "language.status",
  "language.tokens",
  "secrets.list",
  "server.memory",
  "server.version",
  "server.work",
  "terminals.connect",
  "terminals.input",
  "terminals.read",
  "terminals.start",
  "terminals.write",
  "tools.list",
  "turns.list",
  "usage.list",
  "work.list",
]);

interface Dialed {
  readonly socket: ServerSocket;
  readonly server: Server;
  openedAt: number;
  roundTripMs?: number;
  ended?: string;
}

interface Probe {
  readonly server: Server;
  readonly wake: () => void;
  readonly resume: () => void;
  readonly heard: () => void;
  readonly cancel: () => void;
}

interface DialWaiter {
  readonly resolve: (server: Server) => void;
  readonly reject: (cause: unknown) => void;
}

const msg = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));
const UNSUPPORTED = "This needs a newer Nyte server.";

function judgeFit(server: ServerInfo): Fit {
  if ((server.oldest_client ?? 0) > api.revision) return "update_client";

  return (server.revision ?? 0) < api.oldestServer ? "update_server" : "fits";
}

function supportedAt(revision: number, method: Method, param?: string): boolean {
  const facts = methods[method];
  const since = param === undefined ? undefined : facts.params?.[param];

  return Math.max(facts.since ?? 0, since ?? 0) <= revision;
}

const aborted = (signal?: AbortSignal): boolean => signal?.aborted === true;

function backoff(failures: number, longest: number): number {
  const jitter = 0.8 + Math.random() * 0.4;
  return Math.min(Math.round(FIRST_RETRY_MS * 2 ** (failures - 1) * jitter), longest);
}

function pause(ms: number, signals: readonly (AbortSignal | undefined)[]): Promise<void> {
  if (ms === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      for (const signal of signals) signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    for (const signal of signals) signal?.addEventListener("abort", done, { once: true });
  });
}

function eventSequence(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("sequence" in value)) return undefined;
  const seq = value.sequence;
  return typeof seq === "string" && seq !== "" ? seq : undefined;
}

function watchParams<M extends Stream>(
  method: M,
  params: Params<M>,
  after: string | undefined,
  clearAfter: boolean,
): Params<M> {
  if (method !== "turns.watch") return params;
  if (after !== undefined) return Object.assign({}, params, { after });
  if (clearAfter && "after" in params) return Object.assign({}, params, { after: undefined });
  return params;
}

export function open(dial: Dial, options: OpenOptions = {}): Connection {
  const state = cell<ConnectionState>({ kind: "connecting" });
  const retry = cell<number | undefined>(undefined);
  const serve = Object.entries(options.serving ?? {}).flatMap(([name, h]) => (h ? [name] : []));
  let closed = false;
  let current: Server | null = null;
  let connecting: Promise<Server> | null = null;
  let dialing:
    | { readonly started: number; readonly quit: AbortController; readonly server: Server }
    | undefined;
  let revision: number | undefined;
  let failures = 0;
  let earlyDrops = 0;
  let skipWait = false;
  let wakeSpent = false;
  let openedAt = 0;
  let heardAt = -Infinity;
  let actionsWaitUntil = Date.now() + ACTION_WAIT_MS;
  let currentLink: Dialed | undefined;
  let activeProbe: Probe | undefined;
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  let gated = false;
  let retryNow = (): void => undefined;
  const ending = new AbortController();
  const dialWaiters = new Set<DialWaiter>();

  const markHeard = (server: Server): void => {
    if (current !== server) return;
    heardAt = Date.now();
    if (activeProbe?.server === server) activeProbe.heard();
  };

  const halted = (): boolean => closed || state.get().kind === "refused";
  const stopped = (): ServerError => {
    const now = state.get();

    return new ServerError(
      "unavailable",
      now.kind === "refused" ? now.message : "The connection was closed.",
    );
  };

  const lose = (reason: string): void => {
    const now = state.get();
    const unstable = earlyDrops >= UNSTABLE_AFTER_EARLY_DROPS;
    if (now.kind === "away" && now.unstable === unstable && now.reason === reason) return;
    state.set({
      kind: "away",
      reason,
      since: now.kind === "away" ? now.since : Date.now(),
      unstable,
    });
  };

  const drop = (server: Server, reason: string, blameless = false): void => {
    const active = current === server;
    if (active) {
      if (activeProbe?.server === server) activeProbe.cancel();
      current = null;
      clearTimeout(heartbeat);
    }
    server.close();
    if (!active || halted()) return;
    actionsWaitUntil = Date.now() + ACTION_WAIT_MS;
    if (blameless) {
      skipWait = true;
    } else if (heardAt > -Infinity && Date.now() - openedAt >= HEALTHY_AFTER_MS) {
      failures = 0;
      earlyDrops = 0;
      wakeSpent = false;
    } else {
      failures += 1;
      earlyDrops += 1;
    }
    lose(reason);
    void connected().catch(() => undefined);
  };

  const dialServer = (): Dialed => {
    const socket = serve.length > 0 ? dial(serve) : dial();
    const server = connect(socket, serve.length > 0 ? options.serving : undefined);
    const link: Dialed = { socket, server, openedAt: Date.now() };
    socket.addEventListener("open", () => {
      link.openedAt = Date.now();
    });
    socket.addEventListener("close", (event?: { readonly reason?: string }) => {
      if (event?.reason) link.ended = event.reason;
      drop(server, link.ended ?? CLOSED);
    });
    socket.addEventListener("message", () => {
      markHeard(server);
    });
    return link;
  };

  const hello = (link: Dialed, signal: AbortSignal): Promise<ServerInfo> => {
    const answered = link.server.call("server.version", {}, { signal }).then((info) => {
      link.roundTripMs = Date.now() - link.openedAt;
      return info;
    });

    return Promise.race([link.server.hello, answered]).catch((cause: unknown) => {
      if (cause instanceof ServerError && cause.code === "denied" && !closed) {
        state.set({ kind: "refused", reason: "unpaired", message: msg(cause) });
        throw stopped();
      }
      throw cause;
    });
  };

  const refuseOther = (info: ServerInfo): void => {
    if (options.server === undefined || info.id === options.server) return;
    state.set({
      kind: "refused",
      reason: "other-server",
      message: `Server ${info.id} answered, not ${options.server}.`,
    });
    throw stopped();
  };

  const adopt = (link: Dialed, info: ServerInfo): void => {
    const { server } = link;
    current = server;
    currentLink = link;
    openedAt = Date.now();
    heardAt = -Infinity;
    clearTimeout(heartbeat);
    const beat = (): void => {
      if (current !== server) return;
      if (quietFor() >= HEARTBEAT_MS) probe(server);
      heartbeat = setTimeout(beat, HEARTBEAT_MS);
    };
    heartbeat = setTimeout(beat, HEARTBEAT_MS);
    revision = info.revision ?? 0;
    state.set({ kind: "open", server: info, fit: judgeFit(info) });
  };

  const attempt = async (): Promise<Server> => {
    const link = dialServer();
    const { socket, server } = link;
    const quit = new AbortController();
    const deadline = setTimeout(
      () => quit.abort(new ServerError("unavailable", SILENT)),
      DIAL_DEADLINE_MS,
    );
    dialing = { started: Date.now(), quit, server };
    try {
      const handshake = hello(link, quit.signal);
      for (const waiter of dialWaiters) waiter.resolve(server);
      const info = await handshake;
      if (quit.signal.aborted) throw quit.signal.reason;
      if (socket.readyState !== OPEN) throw new ServerError("unavailable", CLOSED);
      refuseOther(info);
      connecting = null;
      if (earlyDrops < UNSTABLE_AFTER_EARLY_DROPS) wakeSpent = false;
      adopt(link, info);
      return server;
    } catch (cause) {
      server.close();
      throw link.ended === undefined ? cause : new ServerError("unavailable", link.ended);
    } finally {
      clearTimeout(deadline);
      dialing = undefined;
    }
  };

  const run = async (): Promise<Server> => {
    for (;;) {
      if (failures > 0 && !skipWait && !halted()) {
        const longest =
          earlyDrops >= UNSTABLE_AFTER_EARLY_DROPS ? LONGEST_UNSTABLE_RETRY_MS : LONGEST_RETRY_MS;
        const wait = backoff(failures, longest);
        retry.set(Date.now() + wait);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            wakeSpent = false;
            retryNow();
          }, wait);
          retryNow = () => {
            clearTimeout(timer);
            retryNow = () => undefined;
            retry.set(undefined);
            resolve();
          };
        });
      }
      skipWait = false;
      if (halted()) break;
      try {
        if (options.ready !== undefined) {
          gated = true;
          await options.ready(ending.signal).finally(() => {
            gated = false;
          });
          if (halted()) break;
        }
        return await attempt();
      } catch (cause) {
        if (halted()) break;
        failures += 1;
        if (earlyDrops < UNSTABLE_AFTER_EARLY_DROPS) wakeSpent = false;
        lose(msg(cause));
      }
    }
    connecting = null;
    throw stopped();
  };

  const connected = (signal?: AbortSignal, late?: ServerError): Promise<Server> => {
    if (current !== null) return Promise.resolve(current);
    const ready = (connecting ??= run());
    if (signal === undefined && late === undefined) return ready;

    return new Promise((resolve, reject) => {
      const abort = (): void => reject(signal?.reason);
      if (aborted(signal)) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      const until = Math.max(actionsWaitUntil, Date.now());
      const timer =
        late === undefined ? undefined : setTimeout(() => reject(late), until - Date.now());
      void ready
        .then((server) => {
          // WARNING: timers stand still while the machine sleeps, so the clock has the last word.
          if (late !== undefined && Date.now() > until) reject(late);
          else resolve(server);
        }, reject)
        .finally(() => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
        });
    });
  };

  const repeatableServer = (signal?: AbortSignal): Promise<Server> => {
    const now = current ?? dialing?.server;
    if (now !== undefined) return Promise.resolve(now);
    if (halted()) return Promise.reject(stopped());
    const ready = (connecting ??= run());
    const started = dialing?.server;
    if (started !== undefined) return Promise.resolve(started);

    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const waiter: DialWaiter = {
        resolve: (server) => {
          dialWaiters.delete(waiter);
          signal?.removeEventListener("abort", onAbort);
          resolve(server);
        },
        reject: (cause) => {
          dialWaiters.delete(waiter);
          signal?.removeEventListener("abort", onAbort);
          reject(cause);
        },
      };
      const onAbort = (): void => waiter.reject(signal?.reason);
      dialWaiters.add(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
      void ready.then(waiter.resolve, waiter.reject);
    });
  };

  const supports = (method: Method, param?: string): boolean =>
    revision === undefined || supportedAt(revision, method, param);

  const refuseUnsupported = (method: Method, params: object): void => {
    const sent = Object.entries(params).flatMap(([name, value]) =>
      value === undefined ? [] : [name],
    );

    if (supports(method) && sent.every((name) => supports(method, name))) return;
    throw new ServerError("unsupported", UNSUPPORTED);
  };

  const onLost = (
    live: Server,
    method: Method,
    repeats: boolean,
    cause: unknown,
    signal?: AbortSignal,
  ): void => {
    if (
      !(cause instanceof ServerError) ||
      aborted(signal) ||
      (cause.code !== "unavailable" && cause.code !== "canceled")
    ) {
      throw cause;
    }
    drop(live, cause.message);
    if (!repeats) {
      throw new ServerError("unknown", methods[method].stream ? CUT_SHORT : UNANSWERED);
    }
  };

  const call: Connection["call"] = async (method, params, opts) => {
    const waits = opts?.waits ?? WAITING.has(method);
    const asked = Date.now();
    let late = waits ? undefined : new ServerError("unavailable", UNSENT);
    for (;;) {
      const live = await connected(opts?.signal, late);
      try {
        refuseUnsupported(method, params);
      } catch (cause) {
        options.onUnsupported?.(method);
        throw cause;
      }
      try {
        return await live.call(method, params, opts);
      } catch (cause) {
        // WARNING: a Stop can take the owner's message out of the chat, and only its answer has it.
        const recovers = waits || method === "runs.stop";
        const repeats =
          methods[method].repeatable === true &&
          (recovers || Date.now() - asked < SERVER_DROPS_AFTER_MS);
        onLost(live, method, repeats, cause, opts?.signal);
        late = recovers ? undefined : new ServerError("unknown", UNANSWERED);
      }
    }
  };

  const quietFor = (): number => Date.now() - Math.max(openedAt, heardAt);

  const probe = (live: Server): Probe => {
    if (activeProbe?.server === live) return activeProbe;
    activeProbe?.cancel();
    let asked = Date.now();
    const late = new AbortController();
    let settled = false;
    let woken = false;
    let blameless = false;
    let due = Infinity;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let raceTimer: ReturnType<typeof setTimeout> | undefined;
    let raceQuit: AbortController | undefined;
    let replacement: Server | undefined;

    const racing = (): boolean => !settled && current === live && !halted() && heardAt < asked;

    const stopRace = (): void => {
      clearTimeout(raceTimer);
      raceTimer = undefined;
      raceQuit?.abort();
      raceQuit = undefined;
      const loser = replacement;
      replacement = undefined;
      loser?.close();
    };

    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      stopRace();
      if (activeProbe === handle) activeProbe = undefined;
    };

    const answerBy = (at: number): void => {
      if (at >= due) return;
      due = at;
      clearTimeout(timeout);
      timeout = setTimeout(() => late.abort(), Math.max(0, at - Date.now()));
    };

    const race = async (): Promise<void> => {
      raceTimer = undefined;
      if (!racing() || gated) return;
      const quit = new AbortController();
      raceQuit = quit;
      let next: Server | undefined;
      try {
        if (options.ready !== undefined) {
          await options.ready(quit.signal);
          if (!racing()) return;
        }
        const link = dialServer();
        next = link.server;
        replacement = next;
        const info = await hello(link, quit.signal);
        if (!racing() || link.socket.readyState !== OPEN) {
          next.close();
          return;
        }
        refuseOther(info);
        replacement = undefined;
        raceQuit = undefined;
        cleanup();
        failures = 0;
        earlyDrops = 0;
        wakeSpent = false;
        adopt(link, info);
        late.abort();
        live.close();
      } catch {
        if (replacement === next) replacement = undefined;
        next?.close();
        if (halted() && current === live) drop(live, CLOSED);
      }
    };

    const handle: Probe = {
      server: live,
      wake() {
        if (settled || woken) return;
        woken = true;
        asked = Date.now();
        due = Infinity;
        answerBy(asked + (quietFor() >= WAKE_STALE_QUIET_MS ? WAKE_STALE_PROBE_MS : WAKE_PROBE_MS));
        const roundTripMs = currentLink?.roundTripMs ?? WAKE_LONGEST_RACE_MS;
        const wait = Math.min(Math.max(WAKE_RACE_MS, 2 * roundTripMs), WAKE_LONGEST_RACE_MS);
        raceTimer = setTimeout(() => void race(), wait);
      },
      resume() {
        if (settled) return;
        blameless = true;
        answerBy(Date.now() + RESUME_PROBE_MS);
      },
      heard: stopRace,
      cancel() {
        cleanup();
        late.abort();
      },
    };
    activeProbe = handle;
    answerBy(asked + PROBE_MS);
    void live
      .call("server.version", {}, { signal: late.signal })
      .then(cleanup, (cause: unknown) => {
        const wasSettled = settled;
        cleanup();
        if (wasSettled || current !== live || heardAt >= asked) return;
        drop(live, late.signal.aborted ? SILENT : msg(cause), blameless);
      });
    return handle;
  };

  const watch: Server["watch"] = async function* (method, params, opts) {
    let patchFailures = 0;
    let lastSequence: string | undefined;
    let clearAfter = false;
    while (!aborted(opts?.signal)) {
      let live: Server | undefined;
      try {
        live =
          methods[method].repeatable === true
            ? await repeatableServer(opts?.signal)
            : await connected(
                opts?.signal,
                STARTING.has(method) ? new ServerError("unavailable", UNSENT) : undefined,
              );
        const nextParams = watchParams(method, params, lastSequence, clearAfter);
        const iter = live.watch(method, nextParams, opts)[Symbol.asyncIterator]();
        let events = 0;
        try {
          for (;;) {
            const step = await iter.next();
            if (step.done) return step.value;
            events += 1;
            if (events > 1) patchFailures = 0;
            if (method === "turns.watch") {
              clearAfter = false;
              const seq = eventSequence(step.value);
              if (seq !== undefined) lastSequence = seq;
            }
            yield step.value;
          }
        } finally {
          await iter.return?.();
        }
      } catch (cause) {
        if (aborted(opts?.signal)) return undefined;
        if (live === undefined) throw cause;
        if (cause instanceof ServerError && cause.code === "not_found") {
          refuseUnsupported(method, params);
        }
        if (patchFailed(cause) && methods[method].repeatable === true) {
          patchFailures += 1;
          lastSequence = undefined;
          clearAfter = true;
          await pause(patchFailures === 1 ? 0 : backoff(patchFailures - 1, LONGEST_RETRY_MS), [
            opts?.signal,
            ending.signal,
          ]);
          continue;
        }
        onLost(live, method, methods[method].repeatable === true, cause, opts?.signal);
      }
    }
    return undefined;
  };

  void connected().catch(() => undefined);

  return {
    state,
    retry,
    outbox: createOutbox({
      call: (method, params, opts) => call(method, params, { ...opts, waits: true }),
      ready: connected,
      signal: ending.signal,
      store: options.outbox,
      upload: options.upload,
    }),
    call,
    watch,
    supports,
    wake() {
      const live = current;
      if (live === null) {
        actionsWaitUntil = Date.now() + ACTION_WAIT_MS;
        const fresh =
          dialing !== undefined && Date.now() - dialing.started <= WAKE_REDIALS_AFTER_MS;
        if (gated || wakeSpent || fresh) return;
        wakeSpent = true;
        skipWait = true;
        dialing?.quit.abort(new ServerError("unavailable", SILENT));
        retryNow();
        return;
      }
      if (quietFor() >= SERVER_DROPS_AFTER_MS) {
        skipWait = true;
        return drop(live, SILENT);
      }
      if (Date.now() - heardAt < WAKE_QUIET_MS) return;
      probe(live).wake();
    },
    resume() {
      if (halted()) return;
      wakeSpent = false;
      const live = current;
      if (live === null) {
        actionsWaitUntil = Date.now() + ACTION_WAIT_MS;
        if (gated) return;
        skipWait = true;
        dialing?.quit.abort(new ServerError("unavailable", SILENT));
        retryNow();
        return;
      }
      if (quietFor() >= SERVER_DROPS_AFTER_MS) return drop(live, SILENT, true);
      probe(live).resume();
    },
    close() {
      closed = true;
      ending.abort();
      activeProbe?.cancel();
      dialing?.quit.abort(stopped());
      if (current !== null) drop(current, "The connection was closed.");
      retryNow();
      for (const waiter of dialWaiters) waiter.reject(stopped());
      state.set({ kind: "closed" });
    },
  };
}
