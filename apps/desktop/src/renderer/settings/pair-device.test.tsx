// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { TailscaleWindow } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { PairDeviceDialog } from "./pair-device.tsx";
import { settle } from "../../../test/settle.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const UNTIL = new Date(Date.now() + 5 * 60_000).toISOString();

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
});

function fakeConnection(
  window: TailscaleWindow,
  { closes, refuses = false }: { readonly closes?: Promise<void>; readonly refuses?: boolean } = {},
): {
  readonly calls: { readonly method: string; readonly params: unknown }[];
  readonly connection: Connection;
} {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  const stub = {
    async *watch(_method: string, _params: unknown, call: { signal: AbortSignal }) {
      yield { window, devices: [] };
      if (closes !== undefined) {
        await closes;
        yield { devices: [] };
      }
      await new Promise((resolve) => call.signal.addEventListener("abort", resolve));
    },
    call: (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "server.pairing.open") {
        return Promise.resolve({
          link: "nyte://pair?token=t",
          qr: Array.from({ length: 21 }, (_, row) =>
            (row % 2 === 0 ? "10" : "01").repeat(11).slice(0, 21),
          ),
          until: UNTIL,
        });
      }
      if (refuses && method === "server.pairing.confirm") {
        return Promise.reject(new Error("No device with that key is waiting to pair."));
      }
      if (method === "server.version") return Promise.resolve({ name: "Studio" });
      return Promise.resolve({});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls and the watch the pairing dialog makes.
  return { calls, connection: stub as unknown as Connection };
}

async function render(connection: Connection): Promise<() => void> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <PairDeviceDialog
        connection={connection}
        address="https://studio.tailnet.ts.net"
        onClose={() => undefined}
      />,
    ),
  );
  const unmount = (): void => {
    act(() => root.unmount());
    host.remove();
  };
  mounted.push(unmount);
  await settle();

  return unmount;
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
  if (found === undefined) throw new Error(`No ${label} button`);
  return found;
}

test("the dialog opens a pairing window, shows its code, and closes it when it goes", async () => {
  const fake = fakeConnection({ until: UNTIL, requests: [] });
  const unmount = await render(fake.connection);

  expect(fake.calls.map((call) => call.method)).toContain("server.pairing.open");
  expect(document.querySelector('[aria-label="Pairing QR code"]')).not.toBeNull();
  expect(document.body.textContent).toContain("Studio");
  expect(document.body.textContent).toContain("studio.tailnet.ts.net");

  mounted.splice(0);
  unmount();
  expect(fake.calls.at(-1)?.method).toBe("server.pairing.close");
});

test("a device asking to pair shows its code, and Pair confirms it by its key", async () => {
  const fake = fakeConnection({
    until: UNTIL,
    requests: [{ device: "nodekey:abc", name: "iPhone", login: "me@x.com", code: "123456" }],
  });
  await render(fake.connection);

  expect(document.body.textContent).toContain("Pair it only if the device shows the same code.");
  expect(document.body.textContent).toContain("123 456");

  await act(async () => button("Pair").click());
  await settle();

  expect(fake.calls).toContainEqual({
    method: "server.pairing.confirm",
    params: { device: "nodekey:abc" },
  });
  expect(document.body.textContent).toContain("Paired with this Mac");
});

test("Turn Away rejects the device and keeps the window open for another", async () => {
  const fake = fakeConnection({
    until: UNTIL,
    requests: [{ device: "nodekey:abc", name: "iPad", code: "654321" }],
  });
  await render(fake.connection);

  await act(async () => button("Turn Away").click());
  await settle();

  expect(fake.calls).toContainEqual({
    method: "server.pairing.reject",
    params: { device: "nodekey:abc" },
  });
  expect(document.body.textContent).not.toContain("Paired with this Mac");
});

test("a code the server no longer has open is taken down", async () => {
  const closes = Promise.withResolvers<void>();
  const fake = fakeConnection({ until: UNTIL, requests: [] }, { closes: closes.promise });
  await render(fake.connection);
  expect(document.querySelector('[aria-label="Pairing QR code"]')).not.toBeNull();

  closes.resolve();
  await settle();
  expect(document.querySelector('[aria-label="Pairing QR code"]')).toBeNull();
  expect(document.body.textContent).toContain("This code no longer works.");
  expect(button("Show New Code")).toBeDefined();
});

test("a Pair that fails says why in the dialog", async () => {
  const fake = fakeConnection(
    { until: UNTIL, requests: [{ device: "nodekey:abc", name: "iPhone", code: "123456" }] },
    { refuses: true },
  );
  await render(fake.connection);

  await act(async () => button("Pair").click());
  await settle();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "Couldn't pair iPhone: No device with that key is waiting to pair.",
  );
});
