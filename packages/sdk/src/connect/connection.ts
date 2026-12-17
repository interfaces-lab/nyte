import { connect, methods, patchFailed, schemaHash, ServerError } from "../server/client.ts";
import type {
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

/**
 * Makes a new socket to the server's control socket each time {@linkcode open} connects or
 * reconnects, such as `webSocketDial(url)`. `serve` names the services the connection answers,
 * when it serves any. A `reason` on the socket's `close` event becomes the `away` state's reason.
 */
export type Dial = (serve?: readonly string[]) => ServerSocket;
/** What the server says about itself when a connection opens. */
export type ServerInfo = Result<"server.version">;

/**
 * Why a connection stopped trying: `other-server` when a server other than
 * {@linkcode OpenOptions.server} answered, `unpaired` when the server doesn't know this device,
 * such as after the owner removed it. Pair again, then open a new connection.
 */
export type RefusedReason = "other-server" | "unpaired";

/**
 * Where a {@linkcode Connection} is. `away` retries on its own, sooner on
 * {@linkcode Connection.wake}; `since` is when it lost the server and stays put across retries.
 * `unstable` says the server kept closing the connection soon after it opened, so retries come
 * less often: that is a fault to show, though it still retries. `refused` and `closed` are final.
 *
 * @see {@linkcode Connection.state}
 */
export type ConnectionState =
  | { readonly kind: "connecting" }
  | { readonly kind: "open"; readonly server: ServerInfo; readonly sameSchema: boolean }
  | {
      readonly kind: "away";
      readonly reason: string;
      readonly since: number;
      readonly unstable: boolean;
    }
  | { readonly kind: "refused"; readonly reason: RefusedReason; readonly message: string }
  | { readonly kind: "closed" };

/** How {@linkcode open} connects. */
export interface OpenOptions {
  /** Where queued messages are kept across restarts. @default memoryOutbox() */
  readonly outbox?: OutboxStore;
  /**
   * Puts a queued message's local files on the server's host before it is sent. Without it, a
   * message can carry only files already uploaded.
   */
  readonly upload?: Upload;
  /** The server id this device paired with; another server answering is refused. */
  readonly server?: string;
  /** The services this connection answers for the server, such as `canvas`. */
  readonly serving?: Serving;
  /**
   * Resolves when a dial can reach the server, such as once a VPN is up; each dial waits on it.
   * The wait counts toward neither the dial deadline nor the backoff, and the state stays as it
   * was. `signal` aborts when the connection closes.
   */
  readonly ready?: (signal: AbortSignal) => Promise<void>;
}

/**
 * A connection to the server that reconnects on its own. A stream the API says may be opened
 * again goes out with the handshake, a round trip sooner; anything else waits for the connection
 * to open. A dropped call is sent again only when the API says it may be.
 *
 * @see {@linkcode open}
 */
export interface Connection extends Pick<Server, "call" | "watch" | "close"> {
  /** Where the connection is, as it changes. */
  readonly state: Live<ConnectionState>;
  /** When the next retry is due while the connection waits to dial again, for diagnostics. */
  readonly retry: Live<number | undefined>;
  /** Messages queued to send, kept across drops and, with an {@linkcode OutboxStore}, restarts. */
  readonly outbox: Outbox;
  /**
   * Dials now instead of waiting, once per wait, and checks that an open connection still answers.
   * Call it when the network or the route to the server changes.
   */
  wake(options?: { readonly redial?: boolean }): void;
  /**
   * Says the app is back from a suspension, which can kill its socket and a dial under way
   * without a word. A dial under way or a wait to retry gives way to a dial now. An open
   * connection that has been quiet longer than the server keeps one is dropped and dialled again
   * at once; any other is dropped when it doesn't answer within 2 s. A drop this causes doesn't
   * count toward making the connection unstable. Call it when the app returns to the foreground.
   */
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
const WAKE_PROBE_MS = 3000;
const WAKE_STALE_PROBE_MS = 1500;
const WAKE_STALE_QUIET_MS = 10_000;
const PROBE_MS = 15_000;
const RESUME_PROBE_MS = 2000;
const HEARTBEAT_MS = 10_000;
const SERVER_DROPS_AFTER_MS = 45_000;
const CLOSED = "The connection to the server closed.";
const SILENT = "The server didn't answer.";

type ProbeAsk = "beat" | "wake" | "resume";

interface ActiveProbe {
  readonly server: Server;
  readonly escalate: () => void;
  readonly resume: () => void;
  readonly heard: () => void;
  readonly cancel: () => void;
}

interface DialWaiter {
  readonly resolve: (server: Server) => void;
  readonly reject: (cause: unknown) => void;
}

const msg = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));
const aborted = (signal?: AbortSignal): boolean => signal?.aborted === true;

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

/**
 * Opens a connection to the server through `dial`, retrying with backoff while it is away.
 *
 * A connection that stayed open 5 s and carried more than its handshake is healthy; when it drops,
 * the next dial goes at once. Every failed dial, and every drop before a connection was healthy,
 * doubles the wait from 250 ms up to 5 s. Three such drops in a row make the connection unstable,
 * and its waits grow up to 30 s. It never stops retrying until it is closed or refused.
 *
 * An open connection the server has sent nothing on for 10 s asks the server whether it is there,
 * so the server always hears the client, and is dropped when 15 s pass without an answer. A wake
 * after 45 s with nothing heard, longer than the server keeps a silent connection, dials again at
 * once.
 *
 * @example
 * ```ts
 * const connection = open(webSocketDial(url), { server: pairedServerId, outbox: store });
 * connection.state.subscribe(() => render(connection.state.get()));
 * ```
 */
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
  let failures = 0;
  let earlyDrops = 0;
  let skipWait = false;
  let wakeSpent = false;
  let openedAt = 0;
  let heardAt = -Infinity;
  let activeProbe: ActiveProbe | undefined;
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  let gated = false;
  let retryNow = (): void => undefined;
  const ending = new AbortController();
  const dialWaiters = new Set<DialWaiter>();

  const notifyDial = (server: Server): void => {
    if (dialWaiters.size === 0) return;
    const waiting = [...dialWaiters];
    dialWaiters.clear();
    for (const waiter of waiting) waiter.resolve(server);
  };

  const failDialWaiters = (cause: unknown): void => {
    if (dialWaiters.size === 0) return;
    const waiting = [...dialWaiters];
    dialWaiters.clear();
    for (const waiter of waiting) waiter.reject(cause);
  };

  const markHeard = (server: Server): void => {
    if (current !== server) return;
    heardAt = Date.now();
    if (activeProbe?.server === server) activeProbe.heard();
  };

  const startHeartbeat = (server: Server): void => {
    clearTimeout(heartbeat);
    const beat = (): void => {
      if (current !== server) return;
      if (quietFor() >= HEARTBEAT_MS) probe(server, "beat");
      heartbeat = setTimeout(beat, HEARTBEAT_MS);
    };
    heartbeat = setTimeout(beat, HEARTBEAT_MS);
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

  const attempt = async (): Promise<Server> => {
    const socket = serve.length > 0 ? dial(serve) : dial();
    const server = connect(socket, serve.length > 0 ? options.serving : undefined);
    const quit = new AbortController();
    const deadline = setTimeout(
      () => quit.abort(new ServerError("unavailable", SILENT)),
      DIAL_DEADLINE_MS,
    );
    dialing = { started: Date.now(), quit, server };
    let ended: string | undefined;
    socket.addEventListener("close", (event?: { readonly reason?: string }) => {
      if (event?.reason) ended = event.reason;
      drop(server, ended ?? CLOSED);
    });
    socket.addEventListener("message", () => {
      markHeard(server);
    });
    try {
      const handshake = server
        .call("server.version", {}, { signal: quit.signal })
        .catch((cause: unknown) => {
          if (cause instanceof ServerError && cause.code === "denied" && !closed) {
            state.set({ kind: "refused", reason: "unpaired", message: msg(cause) });
            throw stopped();
          }
          throw cause;
        });
      notifyDial(server);
      const info = await handshake;
      if (quit.signal.aborted) throw quit.signal.reason;
      if (socket.readyState !== OPEN) throw new ServerError("unavailable", CLOSED);
      if (options.server !== undefined && info.id !== options.server) {
        state.set({
          kind: "refused",
          reason: "other-server",
          message: `Server ${info.id} answered, not ${options.server}.`,
        });
        throw stopped();
      }
      connecting = null;
      current = server;
      openedAt = Date.now();
      heardAt = -Infinity;
      if (earlyDrops < UNSTABLE_AFTER_EARLY_DROPS) wakeSpent = false;
      startHeartbeat(server);
      state.set({ kind: "open", server: info, sameSchema: info.schema === schemaHash });
      return server;
    } catch (cause) {
      server.close();
      throw ended === undefined ? cause : new ServerError("unavailable", ended);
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
        const jitter = 0.8 + Math.random() * 0.4;
        const pause = Math.min(Math.round(FIRST_RETRY_MS * 2 ** (failures - 1) * jitter), longest);
        retry.set(Date.now() + pause);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            wakeSpent = false;
            retryNow();
          }, pause);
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
    const err = stopped();
    failDialWaiters(err);
    throw err;
  };

  const connected = (signal?: AbortSignal): Promise<Server> => {
    if (current !== null) return Promise.resolve(current);
    const ready = (connecting ??= run());
    if (signal === undefined) return ready;

    return new Promise((resolve, reject) => {
      const abort = (): void => reject(signal.reason);
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort, { once: true });
      void ready.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    });
  };

  const activeDial = (): Server | undefined => dialing?.server;

  const repeatableServer = (signal?: AbortSignal): Promise<Server> => {
    if (current !== null) return Promise.resolve(current);
    const inFlight = activeDial();
    if (inFlight !== undefined) return Promise.resolve(inFlight);
    if (halted()) return Promise.reject(stopped());
    const ready = (connecting ??= run());
    if (current !== null) return Promise.resolve(current);
    const started = activeDial();
    if (started !== undefined) return Promise.resolve(started);

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const cleanup = (): void => {
        dialWaiters.delete(waiter);
        signal?.removeEventListener("abort", onAbort);
      };
      const waiter: DialWaiter = {
        resolve: (server) => {
          cleanup();
          resolve(server);
        },
        reject: (cause) => {
          cleanup();
          reject(cause);
        },
      };
      const onAbort = (): void => {
        cleanup();
        reject(signal?.reason);
      };
      dialWaiters.add(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
      void ready.then(
        (server) => waiter.resolve(server),
        (cause: unknown) => waiter.reject(cause),
      );
    });
  };

  const onLost = (live: Server, method: Method, cause: unknown, signal?: AbortSignal): void => {
    if (
      !(cause instanceof ServerError) ||
      aborted(signal) ||
      (cause.code !== "unavailable" && cause.code !== "canceled")
    ) {
      throw cause;
    }
    drop(live, cause.message);
    if (methods[method].repeatable !== true) {
      const detail = methods[method].stream
        ? "ended when the connection dropped, and isn't safe to open again."
        : "may have run: the connection dropped before the server answered.";
      throw new ServerError("unknown", `${method} ${detail}`);
    }
  };

  const call: Server["call"] = async (method, params, opts) => {
    for (;;) {
      const live = await connected(opts?.signal);
      try {
        return await live.call(method, params, opts);
      } catch (cause) {
        onLost(live, method, cause, opts?.signal);
      }
    }
  };

  const quietFor = (): number => Date.now() - Math.max(openedAt, heardAt);

  const probe = (live: Server, ask: ProbeAsk): void => {
    if (activeProbe !== undefined) {
      if (activeProbe.server === live) {
        if (ask === "wake") activeProbe.escalate();
        if (ask === "resume") activeProbe.resume();
        return;
      }
      activeProbe.cancel();
    }
    const asked = Date.now();
    const late = new AbortController();
    let settled = false;
    let wake = ask === "wake";
    let blameless = ask === "resume";
    let due = Infinity;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let raceTimer: ReturnType<typeof setTimeout> | undefined;
    let raceQuit: AbortController | undefined;
    let replacement: Server | undefined;

    const wakeTimeoutMs = (): number =>
      quietFor() >= WAKE_STALE_QUIET_MS ? WAKE_STALE_PROBE_MS : WAKE_PROBE_MS;

    const stopRace = (): void => {
      if (raceTimer !== undefined) {
        clearTimeout(raceTimer);
        raceTimer = undefined;
      }
      if (raceQuit !== undefined) {
        raceQuit.abort();
        raceQuit = undefined;
      }
      if (replacement !== undefined) {
        const loser = replacement;
        replacement = undefined;
        loser.close();
      }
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

    const startReplacement = (): void => {
      raceTimer = undefined;
      if (settled || current !== live || halted() || gated || heardAt >= asked) return;
      const quit = new AbortController();
      raceQuit = quit;
      void (async () => {
        let nextServer: Server | undefined;
        try {
          if (options.ready !== undefined) {
            await options.ready(quit.signal);
            if (
              quit.signal.aborted ||
              settled ||
              current !== live ||
              halted() ||
              heardAt >= asked
            ) {
              return;
            }
          }
          const socket = serve.length > 0 ? dial(serve) : dial();
          nextServer = connect(socket, serve.length > 0 ? options.serving : undefined);
          replacement = nextServer;
          let ended: string | undefined;
          socket.addEventListener("close", (event?: { readonly reason?: string }) => {
            if (event?.reason) ended = event.reason;
            if (current === nextServer) drop(nextServer, ended ?? CLOSED);
          });
          socket.addEventListener("message", () => {
            if (nextServer !== undefined) markHeard(nextServer);
          });
          const info = await nextServer
            .call("server.version", {}, { signal: quit.signal })
            .catch((cause: unknown) => {
              if (cause instanceof ServerError && cause.code === "denied" && !closed) {
                state.set({ kind: "refused", reason: "unpaired", message: msg(cause) });
                throw stopped();
              }
              throw cause;
            });
          if (
            quit.signal.aborted ||
            settled ||
            current !== live ||
            halted() ||
            heardAt >= asked ||
            socket.readyState !== OPEN
          ) {
            nextServer.close();
            return;
          }
          if (options.server !== undefined && info.id !== options.server) {
            state.set({
              kind: "refused",
              reason: "other-server",
              message: `Server ${info.id} answered, not ${options.server}.`,
            });
            nextServer.close();
            cleanup();
            late.abort();
            current = null;
            clearTimeout(heartbeat);
            live.close();
            return;
          }
          replacement = undefined;
          raceQuit = undefined;
          cleanup();
          current = nextServer;
          openedAt = Date.now();
          heardAt = -Infinity;
          failures = 0;
          earlyDrops = 0;
          wakeSpent = false;
          startHeartbeat(nextServer);
          state.set({ kind: "open", server: info, sameSchema: info.schema === schemaHash });
          late.abort();
          live.close();
        } catch {
          if (replacement === nextServer) replacement = undefined;
          nextServer?.close();
          if (halted() && current === live) {
            cleanup();
            late.abort();
            current = null;
            clearTimeout(heartbeat);
            live.close();
          }
        }
      })();
    };

    const handle: ActiveProbe = {
      server: live,
      escalate() {
        if (settled || wake) return;
        wake = true;
        answerBy(asked + wakeTimeoutMs());
        const raceRemaining = Math.max(0, asked + WAKE_RACE_MS - Date.now());
        if (raceRemaining === 0) startReplacement();
        else raceTimer = setTimeout(startReplacement, raceRemaining);
      },
      resume() {
        if (settled) return;
        blameless = true;
        answerBy(Date.now() + RESUME_PROBE_MS);
      },
      heard() {
        stopRace();
      },
      cancel() {
        cleanup();
        late.abort();
      },
    };
    activeProbe = handle;
    if (ask === "beat") answerBy(asked + PROBE_MS);
    if (ask === "wake") {
      answerBy(asked + wakeTimeoutMs());
      raceTimer = setTimeout(startReplacement, WAKE_RACE_MS);
    }
    if (ask === "resume") answerBy(asked + RESUME_PROBE_MS);

    void live.call("server.version", {}, { signal: late.signal }).then(
      () => {
        cleanup();
      },
      (cause: unknown) => {
        const wasSettled = settled;
        cleanup();
        if (wasSettled || current !== live || heardAt >= asked) return;
        drop(live, late.signal.aborted ? SILENT : msg(cause), blameless);
      },
    );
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
            : await connected(opts?.signal);
        let done = false;
        const nextParams = watchParams(method, params, lastSequence, clearAfter);
        const iter = live.watch(method, nextParams, opts)[Symbol.asyncIterator]();
        try {
          for (;;) {
            const step = await iter.next();
            if (step.done) {
              done = true;
              return step.value;
            }
            patchFailures = 0;
            if (method === "turns.watch") {
              clearAfter = false;
              const seq = eventSequence(step.value);
              if (seq !== undefined) lastSequence = seq;
            }
            yield step.value;
          }
        } catch (cause) {
          done = true;
          throw cause;
        } finally {
          if (!done) await iter.return?.();
        }
      } catch (cause) {
        if (aborted(opts?.signal)) return undefined;
        if (live === undefined) throw cause;
        if (patchFailed(cause) && methods[method].repeatable === true && patchFailures < 2) {
          patchFailures += 1;
          lastSequence = undefined;
          clearAfter = true;
          continue;
        }
        onLost(live, method, cause, opts?.signal);
      }
    }
    return undefined;
  };

  void connected().catch(() => undefined);

  return {
    state,
    retry,
    outbox: createOutbox({
      call,
      ready: connected,
      signal: ending.signal,
      store: options.outbox,
      upload: options.upload,
    }),
    call,
    watch,
    wake(wakeOptions) {
      const live = current;
      if (live === null) {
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
      if (wakeOptions?.redial === true) {
        skipWait = true;
        return drop(live, SILENT);
      }
      probe(live, "wake");
    },
    resume() {
      if (halted()) return;
      wakeSpent = false;
      const live = current;
      if (live === null) {
        if (gated) return;
        skipWait = true;
        dialing?.quit.abort(new ServerError("unavailable", SILENT));
        retryNow();
        return;
      }
      if (quietFor() >= SERVER_DROPS_AFTER_MS) return drop(live, SILENT, true);
      probe(live, "resume");
    },
    close() {
      closed = true;
      ending.abort();
      activeProbe?.cancel();
      dialing?.quit.abort(stopped());
      if (current !== null) drop(current, "The connection was closed.");
      retryNow();
      failDialWaiters(stopped());
      state.set({ kind: "closed" });
    },
  };
}
