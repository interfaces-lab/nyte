// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./app.tsx";
import { getShellBridge } from "./lib/shell-bridge.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type Away = Extract<ConnectionState, { readonly kind: "away" }>;

const OPEN: ConnectionState = {
  kind: "open",
  server: { id: "server", name: "Studio", version: "1", build: "1", schema: "s" },
  sameSchema: true,
};

const mounted: (() => void)[] = [];
const shell = getShellBridge();
let windowRenders = 0;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  windowRenders = 0;
  Object.assign(window, {
    nyteShell: {
      ...shell,
      get platform() {
        windowRenders += 1;

        return shell.platform;
      },
    },
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
  delete window.nyteShell;
  vi.useRealTimers();
});

interface WireDesk {
  readonly id: string;
  readonly label: string;
  readonly revision: number;
  readonly tabs: readonly unknown[];
  readonly benches: readonly unknown[];
}

function fakeConnection(initial: ConnectionState): {
  readonly connection: Connection;
  readonly set: (next: ConnectionState) => void;
} {
  let state = initial;
  const listeners = new Set<() => void>();
  let desks: readonly WireDesk[] = [];
  let version = 0;
  const waiters = new Set<() => void>();
  const stub = {
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    },
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      let seen = -1;

      while (method === "desks.watch" && call?.signal?.aborted !== true) {
        if (seen !== version) {
          seen = version;
          yield { desks };
        } else {
          await new Promise<void>((resolve) => {
            waiters.add(resolve);
            call?.signal?.addEventListener("abort", () => resolve());
          });
        }
      }

      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: (method: string, params: { id: string; label: string; tab: string; pane: string }) => {
      if (method !== "desks.create") return new Promise(() => undefined);
      const desk: WireDesk = {
        id: params.id,
        label: params.label,
        revision: 1,
        tabs: [
          {
            id: params.tab,
            preview: false,
            layout: {
              root: {
                kind: "pane",
                id: params.pane,
                content: { kind: "draft", draft: params.tab },
              },
            },
          },
        ],
        benches: [],
      };

      desks = [desk];
      version += 1;

      for (const wake of waiters) wake();
      waiters.clear();

      return Promise.resolve(desk);
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the state, watches and calls the window makes.
    connection: stub as unknown as Connection,
    set: (next) =>
      act(() => {
        state = next;
        for (const listener of listeners) listener();
      }),
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
  });
}

function render(connection: Connection): void {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(<App connection={connection} />));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
}

const banner = (): string | undefined =>
  document.querySelector('main > [role="status"]')?.textContent ?? undefined;

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function away(reason: string): Away {
  return { kind: "away", reason, since: Date.now(), unstable: false };
}

test("a first dial that opens within 300 ms shows no banner", () => {
  const fake = fakeConnection({ kind: "connecting" });
  render(fake.connection);
  expect(banner()).toBeUndefined();

  advance(300);
  fake.set(OPEN);
  advance(2000);
  expect(banner()).toBeUndefined();
});

test("a loss shows the banner once it has lasted a second, and an open hides it", () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  const lost = away("socket closed");
  fake.set(lost);

  advance(999);
  expect(banner()).toBeUndefined();
  advance(1);
  expect(banner()).toBe("Can’t reach the host. Reconnecting…");

  fake.set({ ...lost, unstable: true });
  expect(banner()).toBe(
    "Can’t reach the host. Reconnecting…The host answers, then the connection closes.",
  );

  advance(500);
  fake.set(OPEN);
  expect(banner()).toBeUndefined();
});

test("a refused or closed connection shows at once and says why", () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);

  fake.set({ kind: "refused", reason: "unpaired", message: "This device isn't paired." });
  expect(banner()).toBe("The host refused this connection.This device isn't paired.");

  fake.set({ kind: "closed" });
  expect(banner()).toBe("The connection to the host is closed. Reopen Nyte to reconnect.");
});

test("away states that differ only in reason don't render the window again", () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  const lost = away("first");
  fake.set(lost);
  advance(1000);
  const settled = windowRenders;
  expect(settled).toBeGreaterThan(0);

  for (const reason of ["two", "three", "four", "five", "six"]) fake.set({ ...lost, reason });
  expect(windowRenders).toBe(settled);
  expect(banner()).toBe("Can’t reach the host. Reconnecting…");
});

test("the chat area stays empty until the window's desk arrives", async () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);

  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(0);
  expect(document.querySelectorAll('[role="tab"]')).toHaveLength(0);

  await settle();
  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(1);
  expect(document.querySelectorAll('[role="tab"]')).toHaveLength(1);
});

test("⌘D splits the tab into two chat panes, each with its own header, and ⌘⇧D splits down", async () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();
  const press = (shiftKey: boolean): void =>
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "d",
          code: "KeyD",
          metaKey: true,
          ctrlKey: true,
          shiftKey,
          bubbles: true,
        }),
      );
    });

  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(1);
  expect(document.querySelector('[data-nyte-pane] [aria-label="Close Pane"]')).toBeNull();

  press(false);
  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(2);
  expect(document.querySelectorAll('[data-nyte-pane] [aria-label="Close Pane"]')).toHaveLength(2);
  expect(
    document.querySelector('[role="separator"][aria-label="Resize chat panes"]'),
  ).not.toBeNull();

  press(true);
  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(3);
  expect(document.querySelectorAll("[data-nyte-pane][data-focused]")).toHaveLength(1);
});

test("the titlebar offers Split Right and Split Down while the tab has one pane", async () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();
  const split = (label: string): HTMLElement | null =>
    document.querySelector(`header [aria-label="${label}"]`);

  expect(split("Split Down")).not.toBeNull();
  act(() => split("Split Right")?.click());
  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(2);
  expect(split("Split Right")).toBeNull();
  expect(split("Split Down")).toBeNull();
});

test("each pane of a split shows its controls, and they act on that pane", async () => {
  const opened: (string | undefined)[] = [];
  Object.assign(window, {
    nyteShell: {
      ...window.nyteShell,
      newWindow: (url?: string) => {
        opened.push(url);

        return Promise.resolve();
      },
    },
  });
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();
  const panes = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>("[data-nyte-pane]"),
  ];
  const control = (pane: HTMLElement | undefined, label: string): HTMLElement | null =>
    pane?.querySelector(`[aria-label="${label}"]`) ?? null;

  act(() => document.querySelector<HTMLElement>('header [aria-label="Split Right"]')?.click());
  expect(panes()).toHaveLength(2);
  expect(
    panes().map((pane) =>
      [...pane.querySelectorAll("[aria-label]")]
        .map((node) => node.getAttribute("aria-label"))
        .filter((label) =>
          [
            "Split Right",
            "Split Down",
            "Open in New Window",
            "Maximize Pane",
            "Close Pane",
          ].includes(label ?? ""),
        ),
    ),
  ).toEqual([
    ["Split Right", "Split Down", "Open in New Window", "Maximize Pane", "Close Pane"],
    ["Split Right", "Split Down", "Open in New Window", "Maximize Pane", "Close Pane"],
  ]);

  act(() => control(panes()[0], "Split Down")?.click());
  expect(panes()).toHaveLength(3);

  act(() => control(panes()[0], "Open in New Window")?.click());
  expect(opened).toHaveLength(1);
  expect(panes()).toHaveLength(2);

  act(() => control(panes()[0], "Maximize Pane")?.click());
  const zoomed = panes().find((pane) => control(pane, "Restore Pane"));
  expect(
    ["Split Right", "Split Down", "Open in New Window", "Restore Pane", "Close Pane"].filter(
      (label) => control(zoomed, label),
    ),
  ).toEqual(["Restore Pane", "Close Pane"]);
});
