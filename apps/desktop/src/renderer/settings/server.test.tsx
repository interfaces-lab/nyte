// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import type { SettingsSetting, TailscalePairing, TailscaleStatus } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type {
  ShellBridge,
  ShellServerFound,
  ShellServerUpdate,
} from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { ServerSettings, sleepChanges, sleepChoice } from "./server.tsx";
import type { ServerState } from "./server-state.ts";
import { serverStatus, STATUS_LABEL } from "./server-state.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let reads = { status: 0, qr: 0 };

function counted<T extends object>(target: T, key: keyof typeof reads): T {
  return new Proxy(target, {
    get: (object, property, receiver) => {
      reads[key] += 1;

      // oxlint-disable-next-line eslint/no-restricted-globals -- A counting proxy forwards each read it counts.
      return Reflect.get(object, property, receiver);
    },
  });
}

const STATUS = counted<TailscaleStatus>(
  {
    enabled: true,
    state: "running",
    hostname: "studio",
    https: "available",
    address: "https://studio.tailnet.ts.net",
  },
  "status",
);

let tailscale = STATUS;

const device = (connected: number): TailscalePairing["devices"][number] => ({
  key: "nodekey:phone",
  name: "iPhone",
  login: "me@x.com",
  paired_at: "2026-01-02T00:00:00Z",
  connected,
});

const OPEN = { kind: "open", fit: "fits" } as const;

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  reads = { status: 0, qr: 0 };
  tailscale = STATUS;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
  vi.useRealTimers();
  delete window.nyteShell;
});

const fallback = getShellBridge();

function fakeShell(): string[] {
  const asked: string[] = [];
  const bridge: ShellBridge = {
    ...fallback,
    platform: "darwin",
    restartServer: async () => {
      asked.push("restart");
    },
    stopServer: async () => {
      asked.push("stop");
    },
    startServer: async () => {
      asked.push("start");
    },
  };

  Object.assign(window, { nyteShell: bridge });

  return asked;
}

const SAME: ShellServerFound = {
  running: { version: "0.4.0", build: "b1" },
};

const OPEN_STATE: ConnectionState = {
  kind: "open",
  fit: "fits",
  server: { version: "0.4.0", build: "b1", schema: "s", id: "server", name: "Studio" },
};

function serverState(
  found: ShellServerFound | undefined = SAME,
  connection: ConnectionState = OPEN_STATE,
  update?: ShellServerUpdate,
): ServerState {
  return {
    status: serverStatus(connection, found, update),
    connection,
    found,
    update,
    refresh: () => undefined,
  };
}

function fakeConnection(): {
  readonly connection: Connection;
  readonly pair: (pairing: TailscalePairing) => Promise<void>;
  readonly rename: (name: string) => Promise<void>;
  readonly renames: string[];
} {
  let pairing: TailscalePairing = { devices: [device(1)] };
  let server = {
    name: "Studio",
    version: "0.4.0",
    build: "b1",
    home: "/Users/me/.nyte",
    started_at: "2026-12-18T10:00:00Z",
  };
  const renames: string[] = [];
  const wakers = new Set<() => void>();

  const wake = (): void => {
    for (const waker of wakers) waker();
    wakers.clear();
  };

  async function* follow<T>(read: () => T, signal: AbortSignal): AsyncGenerator<T> {
    let seen: T | undefined;
    while (!signal.aborted) {
      const now = read();
      if (now !== seen) {
        seen = now;
        yield now;
        continue;
      }
      await new Promise<void>((resolve) => {
        wakers.add(resolve);
        signal.addEventListener("abort", () => resolve());
      });
    }
  }

  const stub = {
    state: { get: () => OPEN, subscribe: () => () => undefined },
    watch: (method: string, _params: unknown, call: { signal: AbortSignal }) =>
      method === "server.tailscale.watch"
        ? follow(() => tailscale, call.signal)
        : method === "server.watch"
          ? follow(() => server, call.signal)
          : follow(() => pairing, call.signal),
    call: (method: string, params: { readonly name?: string }) => {
      if (method === "server.rename" && params.name !== undefined) {
        renames.push(params.name);
        server = { ...server, name: params.name };
        wake();
      }

      return Promise.resolve(
        method === "server.pairing.open"
          ? { link: "nyte://pair?token=t", qr: counted(["1"], "qr"), until: "2099-01-01T00:00:00Z" }
          : method === "server.version" || method === "server.rename"
            ? server
            : {},
      );
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the watches and calls the Server page makes.
    connection: stub as unknown as Connection,
    pair: async (next) => {
      pairing = next;
      wake();
      await advance(0);
    },
    rename: async (name) => {
      server = { ...server, name };
      wake();
      await advance(0);
    },
    renames,
  };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function render(
  connection: Connection,
  server: ServerState = serverState(),
  settings: readonly SettingsSetting[] = [],
): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(<ServerSettings connection={connection} server={server} settings={settings} />),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await advance(0);
}

const shown = (): string => document.body.textContent;

test("a connection count change renders only the Paired Devices section again", async () => {
  const fake = fakeConnection();
  await render(fake.connection);
  const pair = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Pair Device…",
  );
  await act(async () => pair?.click());
  await advance(0);
  expect(document.querySelector('[aria-label="Pairing QR code"]')).not.toBeNull();
  const before = { ...reads };
  expect(before.status).toBeGreaterThan(0);
  expect(before.qr).toBeGreaterThan(0);

  await fake.pair({ devices: [device(2)] });

  expect(shown()).toContain("2 connections");
  expect(reads).toEqual(before);
});

test("a device that drops and reconnects within a second never reads Not connected", async () => {
  const fake = fakeConnection();
  await render(fake.connection);
  expect(shown()).toContain("Connected");

  await fake.pair({ devices: [device(0)] });
  await advance(500);
  expect(shown()).toContain("Connected");
  expect(shown()).not.toContain("Not connected");

  await fake.pair({ devices: [device(1)] });
  await advance(1000);
  expect(shown()).not.toContain("Not connected");

  await fake.pair({ devices: [device(0)] });
  await advance(999);
  expect(shown()).not.toContain("Not connected");
  await advance(1);
  expect(shown()).toContain("Not connected");

  await fake.pair({ devices: [] });
  expect(shown()).not.toContain("iPhone");
  expect(shown()).toContain("No paired devices");
});

test("a name typed here goes to the server, and one given on another device shows here", async () => {
  const fake = fakeConnection();
  await render(fake.connection);
  const name = (): HTMLInputElement | null => document.querySelector('input[aria-label="Name"]');
  expect(name()?.value).toBe("Studio");

  await fake.rename("Den");
  expect(name()?.value).toBe("Den");

  const field = name();
  await act(async () => {
    field?.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      field,
      " Desk ",
    );
    field?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => field?.blur());
  await advance(0);

  expect(fake.renames).toEqual(["Desk"]);
  expect(name()?.value).toBe("Desk");
});

function button(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find((node) => node.textContent === name);
}

async function type(field: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(name: string): Promise<void> {
  await act(async () => button(name)?.click());
  await advance(0);
}

test("the card says how long the server has run and on which build", async () => {
  vi.setSystemTime(new Date("2026-12-19T01:57:30Z"));
  fakeShell();
  const fake = fakeConnection();
  await render(fake.connection);

  expect(shown()).toContain("Nyte Server");
  expect(shown()).toContain("Running for 15h 57m · 0.4.0");
  expect(button("Restart…")).toBeDefined();
  expect(button("Stop…")).toBeDefined();
  expect(shown()).toContain("Serve over Tailscale");
  expect(document.querySelectorAll('[role="switch"]')).toHaveLength(1);
});

test("an older server keeps running, and the card says a newer one is there to take or leave", async () => {
  const asked = fakeShell();
  const server = serverState(SAME, OPEN_STATE, { kind: "available" });
  await render(fakeConnection().connection, server);

  expect(STATUS_LABEL[server.status]).toBe("Update available");
  expect(shown()).toContain("Running for");
  expect(shown()).toContain("Updating is optional");
  expect(button("Restart…")).toBeUndefined();
  await press("Update Server…");
  expect(asked).toEqual(["restart"]);
});

test("while the server restarts, the card says so though the connection is gone, and nothing can be pressed", async () => {
  fakeShell();
  const server = serverState(SAME, { kind: "closed" }, { kind: "restarting" });
  await render(fakeConnection().connection, server);

  expect(STATUS_LABEL[server.status]).toBe("Restarting…");
  expect(shown()).toContain("Restarting…");
  expect(button("Restart…")?.disabled).toBe(true);
  expect(button("Stop…")?.disabled).toBe(true);
});

test("an older app, which says nothing of the update, gets the running card on any build", async () => {
  fakeShell();
  const server = serverState(SAME);
  await render(fakeConnection().connection, server);

  expect(STATUS_LABEL[server.status]).toBe("Running");
  expect(shown()).toContain("Running for");
  expect(button("Restart…")).toBeDefined();
});

test("a stopped server offers Start, and nothing that needs it running", async () => {
  const asked = fakeShell();
  await render(fakeConnection().connection, serverState({}, { kind: "closed" }));

  expect(shown()).toContain("Stopped");
  expect(shown()).not.toContain("Paired Devices");
  await press("Start");
  expect(asked).toEqual(["start"]);
});

test("Restart and Stop leave the asking to the app, and ask nothing in the page", async () => {
  const asked = fakeShell();
  await render(fakeConnection().connection);

  await press("Restart…");
  await press("Stop…");
  expect(asked).toEqual(["restart", "stop"]);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});

function declared(
  id: string,
  value: SettingsSetting["value"],
  type: SettingsSetting["type"] = "switch",
): SettingsSetting {
  return { id, title: id, type, source: "server", value };
}

test("Keep the Mac awake reads and writes agents.sleep, or the two switches before it", () => {
  const merged = [declared("agents.sleep", "pause", "choice")];
  const before = [declared("agents.keep_awake", true), declared("agents.pause_on_sleep", false)];

  expect(sleepChoice(merged)).toBe("pause");
  expect(sleepChanges(merged, "keep_awake")).toEqual([{ id: "agents.sleep", value: "keep_awake" }]);
  expect(sleepChoice(before)).toBe("keep_awake");
  expect(sleepChoice([declared("agents.keep_awake", false)])).toBe("pause");
  expect(sleepChanges(before, "pause")).toEqual([
    { id: "agents.keep_awake", value: false },
    { id: "agents.pause_on_sleep", value: true },
  ]);
  expect(sleepChanges(before, "keep_awake")).toEqual([{ id: "agents.keep_awake", value: true }]);
  expect(sleepChoice([])).toBeUndefined();
});

test("a server that doesn't answer says so, and offers only a restart", async () => {
  const asked = fakeShell();
  const away = { kind: "away", reason: "", since: 0, unstable: false } as const;
  await render(fakeConnection().connection, serverState({ unresponsive: true }, away));

  expect(shown()).toContain("Not responding");
  expect(button("Start")).toBeUndefined();
  expect(button("Stop…")).toBeUndefined();
  await press("Restart…");
  expect(asked).toEqual(["restart"]);
});

test("a stopped Tailscale node gives its own reason, and so does a tailnet without MagicDNS", async () => {
  fakeShell();
  const fake = fakeConnection();

  tailscale = { ...STATUS, state: "stopped", https: "unavailable", error: "No network." };
  await render(fake.connection);
  expect(shown()).toContain("Remote addressNo network.");
  expect(shown()).not.toContain("MagicDNS");

  for (const unmount of mounted.splice(0)) unmount();
  tailscale = { ...STATUS, https: "unavailable", error: "MagicDNS is off for this tailnet." };
  await render(fake.connection);
  expect(shown()).toContain("MagicDNS is off for this tailnet.");
});

test("a name over 64 bytes isn't sent, and the row says why", async () => {
  fakeShell();
  const fake = fakeConnection();
  await render(fake.connection);
  const field = document.querySelector<HTMLInputElement>('input[aria-label="Name"]');

  if (field === null) throw new Error("There is no name field");
  await type(field, "Ω".repeat(47));
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });

  expect(fake.renames).toEqual([]);
  expect(shown()).toContain("This name is too long. Shorten it to save it");
});
