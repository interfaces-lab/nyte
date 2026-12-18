// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { TailscalePairing, TailscaleStatus } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ServerSettings } from "./server.tsx";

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
});

function fakeConnection(): {
  readonly connection: Connection;
  readonly pair: (pairing: TailscalePairing) => Promise<void>;
  readonly rename: (name: string) => Promise<void>;
  readonly renames: string[];
} {
  let pairing: TailscalePairing = { devices: [device(1)] };
  let server = { name: "Studio", version: "0.4.0" };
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

async function render(connection: Connection): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(<ServerSettings connection={connection} />));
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

test("the server shows by its name and version, and says it runs while this window reaches it", async () => {
  const fake = fakeConnection();
  await render(fake.connection);

  expect(shown()).toContain("Status");
  expect(shown()).toContain("Nyte 0.4.0");
  expect(shown()).toContain("Running");
  expect(shown()).toContain("Serve over Tailscale");
  expect(document.querySelectorAll('[role="switch"]')).toHaveLength(1);
});
