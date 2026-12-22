// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import type { SettingsSetting, TailscalePairing, TailscaleStatus } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type {
  ShellBridge,
  ShellServerDrift,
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

const device = (connected: number): TailscalePairing["devices"][number] => ({
  key: "nodekey:phone",
  name: "iPhone",
  login: "me@x.com",
  paired_at: "2026-01-02T00:00:00Z",
  connected,
});

const OPEN = { kind: "open", sameSchema: true } as const;

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  reads = { status: 0, qr: 0 };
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

const SAME: ShellServerDrift = {
  running: { version: "0.4.0", build: "b1" },
  installed: { version: "0.4.0", build: "b1" },
};

const OPEN_STATE: ConnectionState = {
  kind: "open",
  sameSchema: true,
  server: { version: "0.4.0", build: "b1", schema: "s", id: "server", name: "Studio" },
};

function serverState(
  drift: ShellServerDrift | undefined = SAME,
  connection: ConnectionState = OPEN_STATE,
  update?: ShellServerUpdate,
): ServerState {
  return {
    status: serverStatus(connection, drift, update),
    connection,
    drift,
    update,
    refresh: () => undefined,
  };
}

function fakeConnection(work: unknown = { runs: [], terminals: [] }): {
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
        ? follow(() => STATUS, call.signal)
        : method === "server.watch"
          ? follow(() => server, call.signal)
          : follow(() => pairing, call.signal),
    call: (method: string, params: { readonly name?: string }) => {
      if (method === "server.rename" && params.name !== undefined) {
        renames.push(params.name);
        server = { ...server, name: params.name };
        wake();
      }

      if (method === "server.work") {
        return work instanceof Error ? Promise.reject(work) : Promise.resolve(work);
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
    root.render(
      <ServerSettings
        connection={connection}
        server={server}
        settings={settings}
        catalog={undefined}
      />,
    ),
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

async function press(name: string): Promise<void> {
  await act(async () => button(name)?.click());
  await advance(0);
}

test("the card says how long the server has run and on which build, with no Status or hostname rows", async () => {
  vi.setSystemTime(new Date("2026-12-19T01:57:30Z"));
  fakeShell();
  const fake = fakeConnection();
  await render(fake.connection);

  expect(shown()).toContain("Nyte Server");
  expect(shown()).toContain("Running for 15h 57m · 0.4.0");
  expect(button("Restart…")).toBeDefined();
  expect(button("Stop…")).toBeDefined();
  expect(shown()).not.toContain("Status");
  expect(shown()).not.toContain("Hostname");
  expect(shown()).toContain("Serve over Tailscale");
  expect(document.querySelectorAll('[role="switch"]')).toHaveLength(1);
});

const DRIFTED: ShellServerDrift = {
  running: { version: "0.4.0", build: "b1" },
  installed: { version: "0.4.1", build: "b2" },
};

test("while an update waits, the card says what for and offers Finish Now, with no second version", async () => {
  const asked = fakeShell();
  const server = serverState(DRIFTED, OPEN_STATE, {
    kind: "waiting",
    on: [{ kind: "chats", count: 1, provider: "claude-code" }],
  });
  await render(
    fakeConnection({
      runs: [{ chat: "c", model: { provider: "claude-code" }, fate: "fails" }],
      terminals: [],
      documents: [{ path: "/work/a.txt" }],
    }).connection,
    server,
  );

  expect(STATUS_LABEL[server.status]).toBe("Update almost done");
  expect(shown()).toContain("Waiting for 1 claude-code chat");
  expect(shown()).not.toContain("0.4.1");
  expect(button("Restart…")).toBeUndefined();
  expect(button("Stop…")).toBeDefined();

  await press("Finish Now…");
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Your unsaved changes in a.txt will be lost. This stops 1 claude-code chat.",
  );
  expect(asked).toEqual([]);
  await press("Finish Now");
  expect(asked).toEqual(["restart"]);
});

test("while an update finishes, the card says so though the connection is gone, and nothing can be pressed", async () => {
  fakeShell();
  await render(
    fakeConnection().connection,
    serverState(DRIFTED, { kind: "closed" }, { kind: "restarting" }),
  );

  expect(shown()).toContain("Finishing the update…");
  expect(button("Finish Now")).toBeUndefined();
  expect(button("Restart…")?.disabled).toBe(true);
  expect(button("Stop…")?.disabled).toBe(true);
});

test("an older app, which says nothing of the update, gets the running card on any build", async () => {
  fakeShell();
  const server = serverState(DRIFTED);
  await render(fakeConnection().connection, server);

  expect(STATUS_LABEL[server.status]).toBe("Running");
  expect(shown()).toContain("Running for");
  expect(shown()).not.toContain("0.4.1");
  expect(button("Restart…")).toBeDefined();
});

test("a stopped server offers Start, and nothing that needs it running", async () => {
  const asked = fakeShell();
  await render(
    fakeConnection().connection,
    serverState({ installed: { version: "0.4.0", build: "b1" } }, { kind: "closed" }),
  );

  expect(shown()).toContain("Stopped");
  expect(shown()).not.toContain("Paired Devices");
  await press("Start");
  expect(asked).toEqual(["start"]);
});

test("Restart runs at once when the server says nothing would be lost", async () => {
  const asked = fakeShell();
  await render(
    fakeConnection({
      runs: [{ id: "r", chat: "c", title: "t", status: "running", fate: "resumes" }],
      terminals: [{ id: "t", name: "zsh", resumes: true }],
    }).connection,
  );

  await press("Restart…");

  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(asked).toEqual(["restart"]);
});

test("Stop asks first, naming what it loses, and stops once confirmed", async () => {
  const asked = fakeShell();
  await render(
    fakeConnection({
      runs: [
        {
          id: "r",
          chat: "c",
          title: "t",
          status: "running",
          model: { provider: "claude-code", id: "opus" },
          fate: "fails",
        },
      ],
      terminals: [{ id: "t", name: "pnpm dev" }],
    }).connection,
  );

  await press("Stop…");

  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "This stops 1 claude-code chat and the pnpm dev terminal.",
  );
  expect(asked).toEqual([]);
  await press("Stop");
  expect(asked).toEqual(["stop"]);
});

test("a server that can't count its work is asked about in general terms", async () => {
  fakeShell();
  await render(fakeConnection(new Error("unknown method server.work")).connection);

  await press("Restart…");

  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Chats pick up where they left off once it starts again.",
  );
});

function declared(
  id: string,
  value: SettingsSetting["value"],
  type: SettingsSetting["type"] = "switch",
): SettingsSetting {
  return { id, title: id, type, source: "server", value };
}

test("When the Mac sleeps reads and writes agents.sleep, or the two switches before it", () => {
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
