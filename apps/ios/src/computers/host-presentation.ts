import type { ConnectionState, Live } from "@nyte-ai/sdk/connect";
import { rawStatus, statusShown } from "./host-status.ts";
import type { HostStatus } from "./host-status.ts";
import type { Reachability } from "./network.ts";
import type { TailnetGate } from "./tailnet-gate.ts";

export const STATUS_GRACE_MS = 3000;

export const UNREACHABLE_MS = 10_000;

export const HELD_MS = 5000;

export interface HostPresentation {
  readonly status: HostStatus;
  readonly since: number | undefined;
  readonly server: string | undefined;
}

export interface HostPresentationStore extends Live<HostPresentation> {
  heard(): void;
  close(): void;
}

export interface PresentationSources {
  readonly state: Live<ConnectionState>;
  readonly path: Live<Reachability>;
  readonly gate: Live<TailnetGate>;
  readonly foreground: Live<boolean>;
  readonly seen: (at: number) => void;
}

export const selectLive = (shown: HostPresentation): boolean => shown.status.kind === "live";

export function presentHost(sources: PresentationSources): HostPresentationStore {
  const listeners = new Set<() => void>();
  let lostAt: number | undefined = Date.now();
  let openedAt: number | undefined;
  let flapped = false;
  let sawLoss = true;
  let lossShown = true;
  let everLive = false;
  let shown: HostPresentation = {
    status: { kind: "connecting", shown: false },
    since: lostAt,
    server: undefined,
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let behind = !sources.foreground.get();
  let returnedAt = -Infinity;
  let unconfirmed = false;

  const clockFrom = (at: number): number => Math.max(at, returnedAt);

  const present = (raw: HostStatus, now: number): HostStatus => {
    if (lostAt === undefined) return raw;
    const lostFor = behind ? 0 : now - clockFrom(lostAt);
    const gaveUp = shown.status.kind === "away" && shown.status.phase === "unreachable";
    const loss: HostStatus =
      lostFor < STATUS_GRACE_MS
        ? shown.status
        : lostFor >= UNREACHABLE_MS && (raw.kind !== "connecting" || gaveUp)
          ? { kind: "away", phase: "unreachable" }
          : everLive
            ? { kind: "away", phase: "reconnecting" }
            : { kind: "connecting", shown: true };

    switch (raw.kind) {
      case "live":
        return flapped && now - (openedAt ?? now) < STATUS_GRACE_MS ? loss : raw;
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
    if (front && behind) {
      returnedAt = now;
      unconfirmed = true;
    }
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
    } else if (lossShown && openedAt !== undefined && shown.status.kind === "live") {
      openedAt = undefined;
      lostAt = now;
      flapped = false;
      lossShown = false;
    } else {
      flapped ||= openedAt !== undefined && lostAt !== undefined;
      openedAt = undefined;
      lostAt ??= now;
    }

    const presented = present(raw, now);
    everLive ||= presented.kind === "live";
    const status: HostStatus =
      unconfirmed && presented.kind === "live" ? { kind: "syncing" } : presented;
    const next: HostPresentation = {
      status,
      since: status.kind === "live" ? undefined : lostAt,
      server: state.kind === "open" ? state.server.name : shown.server,
    };
    sawLoss ||= statusShown(status);
    lossShown ||= statusShown(status);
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
    heard() {
      if (!unconfirmed) return;
      unconfirmed = false;
      update();
    },
    close() {
      clearTimeout(timer);
      for (const stop of stops) stop();
    },
  };
}
