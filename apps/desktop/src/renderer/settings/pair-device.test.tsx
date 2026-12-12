// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { TailscalePairing } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { FeedState } from "../feeds/use-feed.ts";
import { PairDeviceDialog } from "./pair-device.tsx";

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

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function fakeConnection(): {
  readonly calls: { readonly method: string; readonly params: unknown }[];
  readonly connection: Connection;
} {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  const stub = {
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
      if (method === "server.version") return Promise.resolve({ name: "Studio" });
      return Promise.resolve({});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls the pairing dialog makes.
  return { calls, connection: stub as unknown as Connection };
}

function feed(requests: TailscalePairing["window"]): FeedState<TailscalePairing> {
  return { status: "ready", data: { window: requests, devices: [] } };
}

async function render(
  connection: Connection,
  pairing: FeedState<TailscalePairing>,
): Promise<() => void> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <PairDeviceDialog
        connection={connection}
        pairing={pairing}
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
  const fake = fakeConnection();
  const unmount = await render(fake.connection, feed({ until: UNTIL, requests: [] }));

  expect(fake.calls.map((call) => call.method)).toContain("server.pairing.open");
  expect(document.querySelector('[aria-label="Pairing QR code"]')).not.toBeNull();
  expect(document.body.textContent).toContain("Studio");
  expect(document.body.textContent).toContain("studio.tailnet.ts.net");

  mounted.splice(0);
  unmount();
  expect(fake.calls.at(-1)?.method).toBe("server.pairing.close");
});

test("a device asking to pair shows its code, and Pair confirms it by its key", async () => {
  const fake = fakeConnection();
  await render(
    fake.connection,
    feed({
      until: UNTIL,
      requests: [{ device: "nodekey:abc", name: "iPhone", login: "me@x.com", code: "123456" }],
    }),
  );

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
  const fake = fakeConnection();
  await render(
    fake.connection,
    feed({ until: UNTIL, requests: [{ device: "nodekey:abc", name: "iPad", code: "654321" }] }),
  );

  await act(async () => button("Turn Away").click());
  await settle();

  expect(fake.calls).toContainEqual({
    method: "server.pairing.reject",
    params: { device: "nodekey:abc" },
  });
  expect(document.body.textContent).not.toContain("Paired with this Mac");
});
