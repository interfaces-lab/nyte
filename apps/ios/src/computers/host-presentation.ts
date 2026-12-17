import type { ConnectionState, Live } from "@nyte-ai/sdk/connect";
import { rawStatus, statusShown } from "./host-status.ts";
import type { HostStatus } from "./host-status.ts";
import type { Reachability } from "./network.ts";
import type { TailnetGate } from "./tailnet-gate.ts";

/**
 * How long a loss shows nothing, from its first drop; and how long an open must hold to end one on
 * screen. A redial over a relayed tailnet path takes about this long, and the screen keeps what it
 * had meanwhile.
 */
export const STATUS_GRACE_MS = 3000;

/** How long a lost host reads as reconnecting before it reads as unreachable. */
export const UNREACHABLE_MS = 10_000;

/** How long an open must hold to end a loss, so a quick reopen and drop can't restart its clock. */
export const HELD_MS = 5000;

/** The active host as the screen shows it, which a brief loss leaves as it was. */
export interface HostPresentation {
  /** Never `syncing`: a screen knows whether its own data is current. */
  readonly status: HostStatus;
  /** When what the screen shows was last current, while it shows a loss. */
  readonly since: number | undefined;
  /** The name the host's server last gave, kept through every loss. */
  readonly server: string | undefined;
}

export interface HostPresentationStore extends Live<HostPresentation> {
  close(): void;
}

export interface PresentationSources {
  readonly state: Live<ConnectionState>;
  readonly path: Live<Reachability>;
  readonly gate: Live<TailnetGate>;
  /** Whether the app is in front. Nobody sees a loss in the background, so its clock waits for the return. */
  readonly foreground: Live<boolean>;
  /** Keeps when the host last held a connection, after a loss the person saw. */
  readonly seen: (at: number) => void;
}

export const selectLive = (shown: HostPresentation): boolean => shown.status.kind === "live";

/**
 * The host as indicators draw it, publishing only when that changes. Blocked and an unstable
 * connection show at once. Any other loss, offline included, leaves the screen as it was for three
 * seconds from its first drop, then reads reconnecting or offline, and unreachable at ten. Only an
 * open that holds five seconds ends the loss, so a flapping connection reads as one loss; and a
 * loss on screen stays until an open has held three seconds. In the background the screen keeps
 * what it showed, and a loss there is timed from the return to the foreground, so coming back
 * never shows a loss that a quick redial ends.
 */
export function presentHost(sources: PresentationSources): HostPresentationStore {
  const listeners = new Set<() => void>();
  let lostAt: number | undefined = Date.now();
  let openedAt: number | undefined;
  let flapped = false;
  let sawLoss = true;
  let shown: HostPresentation = {
    status: { kind: "connecting", shown: false },
    since: lostAt,
    server: undefined,
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let behind = !sources.foreground.get();
  let returnedAt = -Infinity;

  const clockFrom = (at: number): number => Math.max(at, returnedAt);

  const present = (raw: HostStatus, now: number): HostStatus => {
    if (lostAt === undefined) return raw;
    const lostFor = behind ? 0 : now - clockFrom(lostAt);
    const loss: HostStatus =
      lostFor < STATUS_GRACE_MS
        ? shown.status
        : raw.kind === "connecting"
          ? raw
          : { kind: "away", phase: lostFor < UNREACHABLE_MS ? "reconnecting" : "unreachable" };

    switch (raw.kind) {
      case "live":
        if (now - (openedAt ?? now) >= STATUS_GRACE_MS) return raw;
        if (statusShown(shown.status)) return shown.status;
        return flapped ? loss : raw;
      case "connecting":
        return loss;
      case "away":
        return raw.phase === "reconnecting" ? loss : raw;
      case "offline":
        return lostFor < STATUS_GRACE_MS ? shown.status : raw;
      default:
        return raw;
    }
  };

  const update = (): void => {
    const now = Date.now();
    const front = sources.foreground.get();
    if (front && behind) returnedAt = now;
    behind = !front;
    const state = sources.state.get();
    const raw = rawStatus(state, sources.path.get(), sources.gate.get());

    if (raw.kind === "live") {
      openedAt ??= now;
      if (lostAt !== undefined && now - openedAt >= HELD_MS) {
        if (sawLoss) sources.seen(now);
        lostAt = undefined;
        flapped = false;
        sawLoss = false;
      }
    } else {
      flapped ||= openedAt !== undefined && lostAt !== undefined;
      openedAt = undefined;
      lostAt ??= now;
    }

    const status = present(raw, now);
    const next: HostPresentation = {
      status,
      since: status.kind === "live" ? undefined : lostAt,
      server: state.kind === "open" ? state.server.name : shown.server,
    };
    sawLoss ||= statusShown(status);
    clearTimeout(timer);
    if (lostAt !== undefined) {
      const due = [clockFrom(lostAt) + STATUS_GRACE_MS, clockFrom(lostAt) + UNREACHABLE_MS];
      if (openedAt !== undefined) due.push(openedAt + STATUS_GRACE_MS, openedAt + HELD_MS);
      const wake = Math.min(...due.filter((at) => at > now));
      if (wake < Infinity) timer = setTimeout(update, wake - now);
    }
    if (JSON.stringify(next) === JSON.stringify(shown)) return;
    shown = next;
    for (const listener of listeners) listener();
  };

  const stops = [sources.state, sources.path, sources.gate, sources.foreground].map((source) =>
    source.subscribe(update),
  );
  update();

  return {
    get: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      clearTimeout(timer);
      for (const stop of stops) stop();
    },
  };
}
