import { afterEach, describe, expect, it, vi } from "vitest";
import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import type { Connection, Dial, SavedHost } from "@nyte-ai/sdk/connect";
import type { TailnetStatus } from "../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { controlUrl } from "../src/computers/connection.ts";
import { createResume } from "../src/computers/resume.ts";
import {
  dialReady,
  NODE_WAKE_BUDGET_MS,
  sameStatus,
  tailnetGate,
  settledRoute,
  waitForGate,
} from "../src/computers/tailnet-gate.ts";
import type { TailnetGates } from "../src/computers/tailnet-gate.ts";
import { tailnetSocket } from "../src/computers/tailnet-socket.ts";
import type { TailnetSocketEvents } from "../src/computers/tailnet-socket.ts";

const STUDIO: SavedHost = {
  id: "server_studio",
  name: "Studio",
  address: "https://studio.tail1234.ts.net",
};
const MINI: SavedHost = {
  id: "server_mini",
  name: "Mini",
  address: "https://mini.tail1234.ts.net",
};
const RUNNING: TailnetStatus = {
  state: "running",
  name: "nyte-iphone.tail1234.ts.net",
  tailnet: "tail1234.ts.net",
  login: "owner@example.com",
};

interface FakeTailnet extends TailnetGates {
  readonly listeners: Set<() => void>;
  set(status: TailnetStatus): void;
  wake(): Promise<void>;
  woke(): void;
}

function fakeTailnet(): FakeTailnet {
  let status: TailnetStatus = { state: "starting" };
  let waking: PromiseWithResolvers<void> | undefined;
  const listeners = new Set<() => void>();

  return {
    listeners,
    gate: (url) => tailnetGate("builtIn", status, url),
    awake: () => waking?.promise ?? Promise.resolve(),
    wake() {
      waking ??= Promise.withResolvers<void>();
      return waking.promise;
    },
    woke() {
      waking?.resolve();
      waking = undefined;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      status = next;
      for (const listener of listeners) listener();
    },
  };
}

const connections: Connection[] = [];
const sockets: string[] = [];
let events: { readonly [Event in keyof TailnetSocketEvents]: Set<TailnetSocketEvents[Event]> };

function dialTo(host: SavedHost): Dial {
  return webSocketDial(controlUrl(host.address), {
    create: (url) => {
      sockets.push(url);
      const heard: typeof events = { open: new Set(), message: new Set(), close: new Set() };
      events = heard;
      return tailnetSocket({
        sendText: () => undefined,
        sendBytes: () => undefined,
        close: () => undefined,
        release: () => undefined,
        addListener: (event, listener) => {
          heard[event].add(listener);
          return { remove: () => undefined };
        },
      });
    },
  });
}

function openHost(tailnet: TailnetGates, host: SavedHost): Connection {
  const connection = open(dialTo(host), {
    server: host.id,
    ready: dialReady(tailnet, host.address),
  });
  connections.push(connection);
  return connection;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  sockets.length = 0;
});

describe("the host connection's gate", () => {
  it("makes no native socket while the node starts, asks for sign-in or approval, or stopped, and one once it runs", async () => {
    const tailnet = fakeTailnet();
    openHost(tailnet, STUDIO);

    for (const status of [
      { state: "starting" },
      { state: "needsLogin" },
      { state: "needsApproval" },
      { state: "error", message: "The node stopped." },
      { state: "stopped" },
    ] satisfies TailnetStatus[]) {
      tailnet.set(status);
      await flush();
      expect(sockets).toEqual([]);
    }

    tailnet.set(RUNNING);
    await flush();
    expect(sockets).toEqual(["wss://studio.tail1234.ts.net/api/control?hello=1"]);
  });

  it("ends the old host's wait when the host switches, and dials only the new one", async () => {
    const tailnet = fakeTailnet();
    const studio = openHost(tailnet, STUDIO);
    await flush();
    expect(tailnet.listeners.size).toBe(1);

    studio.close();
    openHost(tailnet, MINI);
    await flush();
    expect(tailnet.listeners.size).toBe(1);

    tailnet.set(RUNNING);
    await flush();
    expect(sockets).toEqual(["wss://mini.tail1234.ts.net/api/control?hello=1"]);
  });

  it("waits for nothing once the host is closed", async () => {
    const tailnet = fakeTailnet();
    const waited = waitForGate(
      tailnet,
      STUDIO.address,
      AbortSignal.abort(),
      (gate) => gate.kind === "ready",
    );

    expect(tailnet.listeners.size).toBe(0);
    await expect(waited).resolves.toBeUndefined();
  });

  it("takes a new status object that says the same as the same status", () => {
    expect(sameStatus({ ...RUNNING }, { ...RUNNING })).toBe(true);
    expect(sameStatus(RUNNING, { ...RUNNING, login: "other@example.com" })).toBe(false);
    expect(
      sameStatus({ state: "needsLogin" }, { state: "needsLogin", authURL: "https://login" }),
    ).toBe(false);
  });
});

function resumeWith(wakeNode: (awayMs: number) => Promise<void> = () => Promise.resolve()) {
  const node = vi.fn(wakeNode);
  const connections = vi.fn();
  const wake = vi.fn();
  const resume = createResume({ backgrounded: false, wakeNode: node, resume: connections, wake });
  return { resume, node, connections, wake };
}

describe("resume", () => {
  it("does nothing when the app comes back from inactive, and stays in the foreground", async () => {
    const { resume, node, connections, wake } = resumeWith();
    const foreground: boolean[] = [];

    for (const state of ["inactive", "active", "inactive", "active"] as const) {
      resume.appState(state);
      foreground.push(resume.foreground());
    }
    await flush();
    expect(node).not.toHaveBeenCalled();
    expect(connections).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
    expect(foreground).toEqual([true, true, true, true]);
  });

  it("after the background, resumes the connections at once and wakes them once the node is back, joining a trigger that overlaps", async () => {
    const woken = Promise.withResolvers<void>();
    const { resume, node, connections, wake } = resumeWith(() => woken.promise);

    resume.appState("inactive");
    resume.appState("background");
    expect(resume.foreground()).toBe(false);
    resume.appState("active");
    expect(resume.foreground()).toBe(true);
    expect(connections).toHaveBeenCalledTimes(1);
    expect(node.mock.invocationCallOrder[0]).toBeLessThan(
      connections.mock.invocationCallOrder[0] ?? 0,
    );
    resume.appState("background");
    resume.appState("active");
    resume.path({ satisfied: false, interfaces: "" });
    resume.path({ satisfied: true, interfaces: "wifi:en0" });
    await flush();
    expect(node).toHaveBeenCalledTimes(1);
    expect(connections).toHaveBeenCalledTimes(2);
    expect(wake).not.toHaveBeenCalled();

    woken.resolve();
    await flush();
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it("starts on the way back in, before the app is active, and only once a return", async () => {
    const { resume, node, connections } = resumeWith();

    resume.returning();
    expect(node).not.toHaveBeenCalled();

    resume.appState("background");
    resume.returning();
    expect(node).toHaveBeenCalledTimes(1);
    expect(connections).toHaveBeenCalledTimes(1);
    expect(resume.foreground()).toBe(false);
    await flush();
    resume.appState("active");
    expect(resume.foreground()).toBe(true);
    expect(node).toHaveBeenCalledTimes(1);
    expect(connections).toHaveBeenCalledTimes(1);

    resume.appState("background");
    resume.appState("active");
    expect(node).toHaveBeenCalledTimes(2);
    expect(connections).toHaveBeenCalledTimes(2);
  });

  it("starts again on the next way in when the app went back without being active", async () => {
    const { resume, node, connections } = resumeWith();

    resume.appState("background");
    resume.returning();
    await flush();
    resume.returning();
    expect(node).toHaveBeenCalledTimes(2);
    expect(connections).toHaveBeenCalledTimes(2);
  });

  it("tells the node how long the app was away, and a change of network that it wasn't", async () => {
    vi.useFakeTimers();
    try {
      const { resume, node } = resumeWith();
      resume.appState("background");
      await vi.advanceTimersByTimeAsync(60_000);
      resume.appState("active");
      await vi.advanceTimersByTimeAsync(0);
      resume.path({ satisfied: true, interfaces: "wifi:en0" });
      resume.path({ satisfied: true, interfaces: "cellular:pdp_ip0" });
      await vi.advanceTimersByTimeAsync(0);

      expect(node.mock.calls).toEqual([[60_000], [0]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("wakes the connections even when the node fails to wake", async () => {
    const { resume, wake } = resumeWith(() => Promise.reject(new Error("The node stopped.")));

    resume.appState("background");
    resume.appState("active");
    await flush();
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it("wakes on a change of interfaces or a return online, never on a repeated path, and resumes nothing", async () => {
    const { resume, node, connections, wake } = resumeWith();

    resume.path({ satisfied: true, interfaces: "wifi:en0" });
    resume.path({ satisfied: true, interfaces: "wifi:en0" });
    resume.path({ satisfied: true, interfaces: "wifi:en0" });
    await flush();
    expect(node).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();

    resume.path({ satisfied: true, interfaces: "cellular:pdp_ip0,wifi:en0" });
    await flush();
    expect(node).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledTimes(1);

    resume.path({ satisfied: false, interfaces: "" });
    resume.path({ satisfied: true, interfaces: "cellular:pdp_ip0,wifi:en0" });
    await flush();
    expect(wake).toHaveBeenCalledTimes(2);
    expect(connections).not.toHaveBeenCalled();
  });
});

describe("the return to the foreground", () => {
  it("gives up a dial from before the background at once, and sends the new one once the node is awake", async () => {
    const tailnet = fakeTailnet();
    tailnet.set(RUNNING);
    const connection = openHost(tailnet, STUDIO);
    await flush();
    expect(sockets).toHaveLength(1);

    const resume = createResume({
      backgrounded: false,
      wakeNode: () => tailnet.wake(),
      resume: () => connection.resume(),
      wake: () => connection.wake(),
    });
    resume.appState("background");
    resume.appState("active");
    await flush();
    expect(sockets).toHaveLength(1);

    tailnet.woke();
    await flush();
    expect(sockets).toHaveLength(2);
  });

  it("dials once when the socket closes as the app comes back, however late iOS says it is active", async () => {
    const tailnet = fakeTailnet();
    tailnet.set(RUNNING);
    const connection = openHost(tailnet, STUDIO);
    await flush();
    expect(sockets).toHaveLength(1);

    const resume = createResume({
      backgrounded: false,
      wakeNode: () => tailnet.wake(),
      resume: () => connection.resume(),
      wake: () => connection.wake(),
    });
    resume.appState("background");
    resume.returning();
    for (const closed of events.close) closed({ code: 1006, reason: "" });
    await flush();
    expect(sockets).toHaveLength(1);

    tailnet.woke();
    await flush();
    expect(sockets).toHaveLength(2);

    resume.appState("active");
    await flush();
    expect(sockets).toHaveLength(2);
  });

  it("dials without the node's wake once it has run for 1.5 s", async () => {
    vi.useFakeTimers();
    try {
      const tailnet = fakeTailnet();
      tailnet.set(RUNNING);
      void tailnet.wake();
      openHost(tailnet, STUDIO);
      await vi.advanceTimersByTimeAsync(NODE_WAKE_BUDGET_MS - 1);
      expect(sockets).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("queues one follow-up node wake when a path change arrives while a wake is already in flight", async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    let calls = 0;
    const { resume, node, wake } = resumeWith(() => {
      calls += 1;
      return calls === 1 ? first.promise : second.promise;
    });

    resume.path({ satisfied: true, interfaces: "wifi:en0" });
    resume.appState("background");
    resume.appState("active");
    await flush();
    expect(node).toHaveBeenCalledTimes(1);
    expect(wake).not.toHaveBeenCalled();

    resume.path({ satisfied: true, interfaces: "cellular:pdp_ip0" });
    resume.path({ satisfied: true, interfaces: "cellular:pdp_ip0,wifi:en0" });
    await flush();
    expect(node).toHaveBeenCalledTimes(1);

    first.resolve();
    await flush();
    expect(node).toHaveBeenCalledTimes(2);
    expect(wake).not.toHaveBeenCalled();

    second.resolve();
    await flush();
    expect(node).toHaveBeenCalledTimes(2);
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it("wakes connections immediately without waiting on the node when the route does not use it", () => {
    const node = vi.fn(() => new Promise<void>(() => undefined));
    const wake = vi.fn();
    const resume = createResume({
      backgrounded: false,
      resume: vi.fn(),
      usesNode: () => false,
      wakeNode: node,
      wake,
      nodeWakeBudgetMs: 1500,
    });

    resume.appState("background");
    resume.appState("active");
    expect(node).not.toHaveBeenCalled();
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it("wakes connections once the node wake budget elapses, and cancels the timer if the node finishes sooner", async () => {
    vi.useFakeTimers();
    try {
      const stalled = Promise.withResolvers<void>();
      const node = vi.fn(() => stalled.promise);
      const wake = vi.fn();
      const resume = createResume({
        backgrounded: false,
        resume: vi.fn(),
        wakeNode: node,
        wake,
        nodeWakeBudgetMs: 1500,
      });

      resume.appState("background");
      resume.appState("active");
      expect(node).toHaveBeenCalledTimes(1);
      expect(wake).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1499);
      expect(wake).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(wake).toHaveBeenCalledTimes(1);

      stalled.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(wake).toHaveBeenCalledTimes(2);

      const fast = Promise.withResolvers<void>();
      const fastWake = vi.fn();
      const fastResume = createResume({
        backgrounded: false,
        resume: vi.fn(),
        wakeNode: () => fast.promise,
        wake: fastWake,
        nodeWakeBudgetMs: 1500,
      });

      fastResume.appState("background");
      fastResume.appState("active");
      await vi.advanceTimersByTimeAsync(200);
      fast.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(fastWake).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(5000);
      expect(fastWake).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the way to the Mac an earlier version settled on", () => {
  it("is Nyte's own Tailscale after a reinstall, which keeps the saved Mac and nothing else", () => {
    expect(settledRoute(undefined, false)).toBe("builtIn");
    expect(settledRoute("app", false)).toBe("builtIn");
  });

  it("stays what it was where it has reached the Mac", () => {
    expect(settledRoute(undefined, true)).toBe("app");
    expect(settledRoute("app", true)).toBe("app");
    expect(settledRoute("builtIn", true)).toBe("builtIn");
  });
});
