import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionState, Live } from "@nyte-ai/sdk/connect";
import {
  HELD_MS,
  presentHost,
  selectLive,
  STATUS_GRACE_MS,
  UNREACHABLE_MS,
} from "../src/computers/host-presentation.ts";
import type { HostPresentation } from "../src/computers/host-presentation.ts";
import {
  awaitingHost,
  machineSymbol,
  statusCopy,
  statusShown,
} from "../src/computers/host-status.ts";
import type { Reachability } from "../src/computers/network.ts";
import type { TailnetGate } from "../src/computers/tailnet-gate.ts";

interface Cell<T> extends Live<T> {
  set(next: T): void;
}

function cell<T>(value: T): Cell<T> {
  const listeners = new Set<() => void>();

  return {
    get: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

function renders(source: Live<HostPresentation>, select: (shown: HostPresentation) => unknown) {
  let value = select(source.get());
  let count = 0;
  source.subscribe(() => {
    const next = select(source.get());
    if (Object.is(next, value)) return;
    value = next;
    count += 1;
  });

  return () => count;
}

const OPEN: ConnectionState = {
  kind: "open",
  server: { version: "1", build: "1", schema: "s", id: "server_studio", name: "Mac Studio" },
  fit: "fits",
};

const away = (unstable = false): ConnectionState => ({
  kind: "away",
  reason: "The server didn't answer.",
  since: Date.now(),
  unstable,
});

function host() {
  const state = cell<ConnectionState>({ kind: "connecting" });
  const path = cell<Reachability>({ kind: "online" });
  const gate = cell<TailnetGate>({ kind: "ready" });
  const foreground = cell(true);
  const seen: number[] = [];
  const store = presentHost({ state, path, gate, foreground, seen: (at) => seen.push(at) });
  const status = () => store.get().status;

  return { state, path, gate, foreground, seen, store, status };
}

function settled() {
  const settledHost = host();
  settledHost.state.set(OPEN);
  vi.advanceTimersByTime(HELD_MS);

  return { ...settledHost, publishes: renders(settledHost.store, (shown) => shown) };
}

function blip(state: Cell<ConnectionState>): void {
  state.set(away());
  vi.advanceTimersByTime(250);
  state.set(OPEN);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the host's presentation", () => {
  it("publishes nothing and keeps nothing through 20 brief losses", () => {
    const studio = settled();
    const before = studio.store.get();
    expect(studio.seen).toHaveLength(1);

    for (let loss = 0; loss < 20; loss += 1) {
      blip(studio.state);
      vi.advanceTimersByTime(HELD_MS + STATUS_GRACE_MS);
    }

    expect(studio.publishes()).toBe(0);
    expect(studio.store.get()).toBe(before);
    expect(studio.seen).toHaveLength(1);
  });

  it("shows a lasting loss as reconnecting at three seconds and unreachable at ten", () => {
    const studio = settled();
    studio.state.set(away());

    vi.advanceTimersByTime(STATUS_GRACE_MS - 1);
    expect(studio.status()).toEqual({ kind: "live" });
    vi.advanceTimersByTime(1);
    expect(studio.status()).toEqual({ kind: "away", phase: "reconnecting" });
    vi.advanceTimersByTime(UNREACHABLE_MS - STATUS_GRACE_MS - 1);
    expect(studio.status()).toEqual({ kind: "away", phase: "reconnecting" });
    vi.advanceTimersByTime(1);
    expect(studio.status()).toEqual({ kind: "away", phase: "unreachable" });
    expect(studio.publishes()).toBe(2);
  });

  it("times a flapping connection from its first loss, reads it as one loss, and keeps the time once it holds", () => {
    const studio = settled();
    const lost = Date.now();
    const flap = () => {
      studio.state.set(studio.state.get().kind === "open" ? away() : OPEN);
    };
    studio.state.set(away());

    for (let step = 1; step < 5; step += 1) {
      vi.advanceTimersByTime(200);
      flap();
    }
    vi.advanceTimersByTime(STATUS_GRACE_MS - 800 - 1);
    expect(studio.status()).toEqual({ kind: "live" });
    vi.advanceTimersByTime(1);
    expect(studio.status()).toEqual({ kind: "away", phase: "reconnecting" });
    expect(studio.store.get().since).toBe(lost);

    for (let step = 0; step < 20; step += 1) {
      vi.advanceTimersByTime(200);
      flap();
    }
    expect(studio.status()).toEqual({ kind: "away", phase: "reconnecting" });
    expect(studio.publishes()).toBe(1);

    if (studio.state.get().kind !== "open") studio.state.set(OPEN);
    vi.advanceTimersByTime(STATUS_GRACE_MS);
    expect(studio.status()).toEqual({ kind: "live" });
    vi.advanceTimersByTime(HELD_MS - STATUS_GRACE_MS);
    expect(studio.seen).toHaveLength(2);
  });

  it("ends a shown loss the moment the connection opens, and stays quiet through a short drop after it", () => {
    const studio = settled();
    studio.state.set(away());
    vi.advanceTimersByTime(STATUS_GRACE_MS);
    expect(studio.status()).toEqual({ kind: "away", phase: "reconnecting" });

    studio.state.set(OPEN);
    expect(studio.status()).toEqual({ kind: "live" });
    const publishes = studio.publishes();

    vi.advanceTimersByTime(200);
    blip(studio.state);
    vi.advanceTimersByTime(HELD_MS);
    expect(studio.status()).toEqual({ kind: "live" });
    expect(studio.publishes()).toBe(publishes);
  });

  it("says one thing through a first connection that takes several dials, then that the host can't be reached", () => {
    const studio = host();
    const said: string[] = [];
    studio.store.subscribe(() => said.push(statusCopy(studio.status(), "Studio").label));
    vi.advanceTimersByTime(STATUS_GRACE_MS);
    studio.state.set(away());
    studio.gate.set({ kind: "starting" });
    vi.advanceTimersByTime(500);
    studio.gate.set({ kind: "ready" });
    vi.advanceTimersByTime(UNREACHABLE_MS);

    expect(said).toEqual(["Connecting\u2026", "Can\u2019t reach"]);
  });

  it("keeps one word for a lost host while Tailscale starts again under it", () => {
    const studio = settled();
    const said: string[] = [];
    studio.store.subscribe(() => said.push(statusCopy(studio.status(), "Studio").label));
    studio.state.set(away());
    vi.advanceTimersByTime(STATUS_GRACE_MS);
    studio.gate.set({ kind: "starting" });
    vi.advanceTimersByTime(500);
    studio.gate.set({ kind: "ready" });

    expect(said).toEqual(["Reconnecting\u2026"]);
  });

  it("shows refused and unstable at once, and offline only once the connection drops and stays down", () => {
    const refused = settled();
    refused.state.set({ kind: "refused", reason: "unpaired", message: "Pair again." });
    expect(refused.status()).toEqual({ kind: "blocked", reason: "unpaired" });

    const offline = settled();
    offline.path.set({ kind: "offline", since: Date.now() });
    vi.advanceTimersByTime(STATUS_GRACE_MS * 2);
    expect(offline.status()).toEqual({ kind: "live" });
    offline.state.set(away());
    vi.advanceTimersByTime(STATUS_GRACE_MS - 1);
    expect(offline.status()).toEqual({ kind: "live" });
    vi.advanceTimersByTime(1);
    expect(offline.status()).toEqual({ kind: "offline" });

    const unstable = settled();
    unstable.state.set(away(true));
    expect(unstable.status()).toEqual({ kind: "away", phase: "unstable" });
  });

  it("dials quietly for three seconds after launch, then says so, and is live the moment it opens", () => {
    const studio = host();
    expect(statusShown(studio.status())).toBe(false);
    vi.advanceTimersByTime(STATUS_GRACE_MS);
    expect(studio.status()).toEqual({ kind: "connecting", shown: true });

    const quick = host();
    vi.advanceTimersByTime(STATUS_GRACE_MS - 1);
    quick.state.set(OPEN);
    expect(quick.status()).toEqual({ kind: "live" });
  });
});

describe("the host's presentation across the background", () => {
  it("keeps the screen as it was through a loss in the background, and times it from the return", () => {
    const studio = settled();
    const lost = Date.now();
    studio.foreground.set(false);
    studio.state.set(away());
    vi.advanceTimersByTime(UNREACHABLE_MS * 6);
    expect(studio.status()).toEqual({ kind: "live" });
    expect(studio.publishes()).toBe(0);

    studio.foreground.set(true);
    expect(studio.status()).toEqual({ kind: "syncing" });
    vi.advanceTimersByTime(STATUS_GRACE_MS - 1);
    expect(studio.status()).toEqual({ kind: "syncing" });
    vi.advanceTimersByTime(1);
    expect(studio.status()).toEqual({ kind: "away", phase: "reconnecting" });
    expect(studio.store.get().since).toBe(lost);
    vi.advanceTimersByTime(UNREACHABLE_MS - STATUS_GRACE_MS);
    expect(studio.status()).toEqual({ kind: "away", phase: "unreachable" });
  });

  it("is syncing, quietly, from the return until the server is heard, then live", () => {
    const studio = settled();
    studio.foreground.set(false);
    studio.store.heard();
    studio.foreground.set(true);

    expect(studio.status()).toEqual({ kind: "syncing" });
    expect(statusShown(studio.status())).toBe(false);
    vi.advanceTimersByTime(UNREACHABLE_MS);
    expect(studio.status()).toEqual({ kind: "syncing" });

    studio.store.heard();
    expect(studio.status()).toEqual({ kind: "live" });
    studio.store.heard();
    expect(studio.publishes()).toBe(2);
  });

  it("takes the answer on a new connection after the return as heard", () => {
    const studio = settled();
    studio.foreground.set(false);
    studio.foreground.set(true);
    studio.state.set(away());
    vi.advanceTimersByTime(STATUS_GRACE_MS - 1);
    expect(studio.status()).toEqual({ kind: "syncing" });

    studio.store.heard();
    studio.state.set({ ...OPEN });
    expect(studio.status()).toEqual({ kind: "live" });
  });
});

describe("what the presentation's readers see", () => {
  it("keeps the host menu's glyph through a loss, and changes its sections and label", () => {
    const studio = settled();
    const glyph = renders(studio.store, (shown) => machineSymbol(shown.server));
    const sections = renders(studio.store, selectLive);
    const spoken = renders(studio.store, (shown) =>
      statusShown(shown.status) ? statusCopy(shown.status, "Studio").label : "",
    );
    expect(machineSymbol(studio.store.get().server)).toBe("macstudio");

    studio.state.set(away());
    vi.advanceTimersByTime(STATUS_GRACE_MS);
    expect(machineSymbol(studio.store.get().server)).toBe("macstudio");
    expect([glyph(), sections(), spoken()]).toEqual([0, 1, 1]);
  });
});

describe("awaitingHost", () => {
  it("keeps a screen's placeholder while a dial may still answer, and gives up once the host is gone", () => {
    expect(awaitingHost({ kind: "live" })).toBe(true);
    expect(awaitingHost({ kind: "syncing" })).toBe(true);
    expect(awaitingHost({ kind: "connecting", shown: true })).toBe(true);
    expect(awaitingHost({ kind: "away", phase: "reconnecting" })).toBe(true);
    expect(awaitingHost({ kind: "away", phase: "unreachable" })).toBe(false);
    expect(awaitingHost({ kind: "away", phase: "unstable" })).toBe(false);
    expect(awaitingHost({ kind: "offline" })).toBe(false);
    expect(awaitingHost({ kind: "blocked", reason: "tailscale-sign-in" })).toBe(false);
  });
});

describe("the copy for a host that turned this phone away", () => {
  it("asks to pair again only when the host no longer knows this phone, and says why", () => {
    const unpaired = statusCopy({ kind: "blocked", reason: "unpaired" }, "Studio");
    expect(unpaired.title).toBe("Pair with Studio again to reconnect");
    expect(unpaired.detail).toContain("Nyte on Studio was set up again");
    expect(unpaired.detail).toContain("switched between Built-in Tailscale and the Tailscale app");

    const other = statusCopy({ kind: "blocked", reason: "other-server" }, "Studio");
    expect(other.title).toBe("Another Nyte answers for Studio");
    expect(other.detail).not.toContain("Pair");
  });
});
