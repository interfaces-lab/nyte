import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { NetworkPath } from "../modules/nyte-network/src/nyte-network.ts";
import type { TailnetStatus } from "../modules/nyte-tailscale/src/nyte-tailscale.ts";
import type { SavedHost } from "../src/computers/connection.ts";

const fake = vi.hoisted(() => ({
  appState: "active",
  appListeners: new Set<(state: string) => void>(),
  status: { state: "starting" } as TailnetStatus,
  statusListeners: new Set<(status: TailnetStatus) => void>(),
  pathListeners: new Set<(path: NetworkPath) => void>(),
  sockets: [] as string[],
  stores: new Map<string, Map<string, string>>(),
  keychain: new Map<string, string>(),
  connections: [] as Connection[],
  waits: [] as { settled: boolean }[],
  start: vi.fn(() => Promise.resolve()),
  wake: vi.fn(() => Promise.resolve()),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios", isPad: false },
  AppState: {
    get currentState() {
      return fake.appState;
    },
    addEventListener(_type: "change", listener: (state: string) => void) {
      fake.appListeners.add(listener);
      return { remove: () => fake.appListeners.delete(listener) };
    },
  },
}));

vi.mock("react-native-mmkv", () => {
  const instance = (id: string) => {
    const data = fake.stores.get(id) ?? new Map<string, string>();
    fake.stores.set(id, data);
    return {
      getString: (key: string) => data.get(key),
      set: (key: string, value: string) => data.set(key, value),
      remove: (key: string) => data.delete(key),
      clearAll: () => data.clear(),
      trim: () => undefined,
    };
  };
  return {
    createMMKV: ({ id }: { id: string }) => instance(id),
    existsMMKV: () => false,
    deleteMMKV: () => undefined,
  };
});

vi.mock("expo-constants", () => ({ default: { deviceName: "Test iPhone", expoConfig: {} } }));

vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: (key: string) => Promise.resolve(fake.keychain.get(key) ?? null),
  setItemAsync: (key: string, value: string) => Promise.resolve(void fake.keychain.set(key, value)),
  deleteItemAsync: (key: string) => Promise.resolve(void fake.keychain.delete(key)),
}));

vi.mock("expo-crypto", () => ({ getRandomBytes: (length: number) => new Uint8Array(length) }));

vi.mock("expo-linking", () => ({ resolveScheme: () => "nyte" }));

vi.mock("expo-notifications", () => ({
  PermissionStatus: { UNDETERMINED: "undetermined" },
  addPushTokenListener: () => undefined,
  getDevicePushTokenAsync: () => new Promise(() => undefined),
  getPermissionsAsync: () => new Promise(() => undefined),
  requestPermissionsAsync: () => new Promise(() => undefined),
}));

vi.mock("@use-voltra/ios-client", () => ({
  addVoltraListener: () => undefined,
  getLiveActivityPushToStartToken: () => new Promise(() => undefined),
  getLiveActivityPushTokens: () => new Promise(() => undefined),
}));

vi.mock("../modules/nyte-quick-look/src/nyte-quick-look.ts", () => ({ quickLook: {} }));

vi.mock("../modules/nyte-network/src/nyte-network.ts", () => ({
  networkPaths: {
    addListener(_event: "onChange", listener: (path: NetworkPath) => void) {
      fake.pathListeners.add(listener);
      return { remove: () => fake.pathListeners.delete(listener) };
    },
  },
}));

vi.mock("../modules/nyte-tailscale/src/nyte-tailscale.ts", () => {
  class TailnetSocket {
    constructor(url: string) {
      fake.sockets.push(url);
    }
    ready(): void {}
    sendText(): void {}
    sendBytes(): void {}
    close(): void {}
    release(): void {}
    addListener() {
      return { remove: () => undefined };
    }
  }
  return {
    tailnetHttp: {},
    nyteTailscale: {
      TailnetSocket,
      status: () => fake.status,
      addListener(_event: "onStatus", listener: (status: TailnetStatus) => void) {
        fake.statusListeners.add(listener);
        return { remove: () => fake.statusListeners.delete(listener) };
      },
      start: () => fake.start(),
      wake: () => fake.wake(),
      stop: () => Promise.resolve(),
    },
  };
});

vi.mock("@nyte-ai/sdk/connect", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nyte-ai/sdk/connect")>();
  const open: typeof actual.open = (dial, options = {}) => {
    const { ready } = options;
    const connection = actual.open(dial, {
      ...options,
      ...(ready === undefined
        ? {}
        : {
            ready: (signal: AbortSignal) => {
              const wait = { settled: false };
              fake.waits.push(wait);
              return ready(signal).finally(() => {
                wait.settled = true;
              });
            },
          }),
    });
    fake.connections.push(connection);
    return connection;
  };
  return { ...actual, open };
});

const STUDIO: SavedHost = {
  id: "server_studio",
  name: "Studio",
  address: "https://studio.tail1234.ts.net",
};
const MINI: SavedHost = { id: "server_mini", name: "Mini", address: "https://mini.tail1234.ts.net" };
const RUNNING: TailnetStatus = {
  state: "running",
  name: "nyte-iphone.tail1234.ts.net",
  tailnet: "tail1234.ts.net",
  login: "owner@example.com",
};

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function setStatus(status: TailnetStatus): void {
  fake.status = status;
  for (const listener of fake.statusListeners) listener(status);
}

function setAppState(...states: string[]): void {
  for (const state of states) {
    fake.appState = state;
    for (const listener of fake.appListeners) listener(state);
  }
}

function setPath(path: NetworkPath): void {
  for (const listener of fake.pathListeners) listener(path);
}

async function pairedAndRunning(): Promise<Connection> {
  setStatus(RUNNING);
  const { savePairedHost } = await import("../src/computers/host-context.tsx");
  await savePairedHost(STUDIO);
  await flush();
  const [connection] = fake.connections;
  if (connection === undefined) throw new Error("No connection opened.");
  return connection;
}

beforeEach(() => {
  vi.resetModules();
  fake.appState = "active";
  fake.status = { state: "starting" };
  for (const set of [fake.appListeners, fake.statusListeners, fake.pathListeners]) set.clear();
  fake.stores.clear();
  fake.stores.set("nyte.tailscale", new Map([["route", "builtIn"]]));
  fake.keychain.clear();
  fake.sockets.length = 0;
  fake.connections.length = 0;
  fake.waits.length = 0;
  fake.start.mockClear();
  fake.wake.mockReset().mockReturnValue(Promise.resolve());
});

afterEach(() => {
  for (const connection of fake.connections) connection.close();
});

describe("the host connection's gate", () => {
  it("makes no native socket while the node starts or asks for sign-in, and one once it runs", async () => {
    const { savePairedHost } = await import("../src/computers/host-context.tsx");
    await savePairedHost(STUDIO);
    await flush();
    expect(fake.connections).toHaveLength(1);
    expect(fake.sockets).toEqual([]);

    setStatus({ state: "needsLogin" });
    await flush();
    expect(fake.sockets).toEqual([]);

    setStatus(RUNNING);
    await flush();
    expect(fake.sockets).toEqual(["wss://studio.tail1234.ts.net/api/control"]);
  });

  it("ends the old host's wait when the host switches, and dials only the new one", async () => {
    const { savePairedHost } = await import("../src/computers/host-context.tsx");
    await savePairedHost(STUDIO);
    await flush();
    await savePairedHost(MINI);
    await flush();

    expect(fake.connections.map((connection) => connection.state.get().kind)).toEqual([
      "closed",
      "connecting",
    ]);
    expect(fake.waits.map((wait) => wait.settled)).toEqual([true, false]);

    setStatus(RUNNING);
    await flush();
    expect(fake.sockets).toEqual(["wss://mini.tail1234.ts.net/api/control"]);
  });

  it("publishes an identical node status once", async () => {
    const { tailnet } = await import("../src/computers/tailnet.ts");
    const heard = vi.fn();
    tailnet.subscribe(heard);

    setStatus({ ...RUNNING });
    setStatus({ ...RUNNING });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("resume", () => {
  it("does nothing when the app comes back from inactive", async () => {
    const connection = await pairedAndRunning();
    const wake = vi.spyOn(connection, "wake");
    fake.start.mockClear();

    setAppState("inactive", "active", "inactive", "active");
    await flush();
    expect(fake.start).not.toHaveBeenCalled();
    expect(fake.wake).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
  });

  it("after the background, wakes the node first and the connection once, joining a trigger that overlaps", async () => {
    const connection = await pairedAndRunning();
    const wake = vi.spyOn(connection, "wake");
    const woken = Promise.withResolvers<void>();
    fake.wake.mockReturnValue(woken.promise);

    setAppState("inactive", "background", "active");
    await flush();
    setAppState("inactive", "background", "active");
    setPath({ satisfied: false, interfaces: "" });
    setPath({ satisfied: true, interfaces: "en0" });
    await flush();
    expect(fake.wake).toHaveBeenCalledTimes(1);
    expect(wake).not.toHaveBeenCalled();

    woken.resolve();
    await flush();
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it("wakes on a change of interfaces or a return online, never on a repeated path", async () => {
    const connection = await pairedAndRunning();
    const wake = vi.spyOn(connection, "wake");

    setPath({ satisfied: true, interfaces: "en0" });
    setPath({ satisfied: true, interfaces: "en0" });
    setPath({ satisfied: true, interfaces: "en0" });
    await flush();
    expect(fake.wake).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();

    setPath({ satisfied: true, interfaces: "en0,pdp_ip0" });
    await flush();
    expect(fake.wake).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledTimes(1);

    setPath({ satisfied: false, interfaces: "" });
    setPath({ satisfied: true, interfaces: "en0" });
    await flush();
    expect(wake).toHaveBeenCalledTimes(2);
  });

  it("keeps push.foreground held through inactive, and lets go only in the background", async () => {
    const { inForeground } = await import("../src/activity/push-registration.ts");
    const held = ["active", "inactive", "active", "background", "active"].map((state) => {
      fake.appState = state;
      return inForeground();
    });

    expect(held).toEqual([true, true, true, false, true]);
  });
});
