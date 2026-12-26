// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ConnectionNotice } from "./connection-notice.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function live<T>(first: T) {
  let value = first;
  const listeners = new Set<() => void>();

  return {
    get: () => value,
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    set: (next: T) => {
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

let host: HTMLElement;
let unmount = (): void => undefined;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  unmount();
  host.remove();
  vi.useRealTimers();
});

function pass(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

async function mount(first: ConnectionState) {
  const state = live<ConnectionState>(first);
  const retry = live<number | undefined>(undefined);
  const wake = vi.fn<() => void>();
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the parts of a connection the notice reads
  const connection = { state, retry, wake } as unknown as Connection;
  const root = createRoot(host);

  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<ConnectionNotice connection={connection} />));

  return { state, retry, wake };
}

const server = { version: "1", build: "1", schema: "1", id: "1", name: "Mac" };

test("a server that is away is named after a moment, with the next try and without its own words", async () => {
  const { state, retry, wake } = await mount({ kind: "open", fit: "fits", server });

  expect(host.textContent).toBe("");
  act(() => {
    retry.set(Date.now() + 5000);
    state.set({
      kind: "away",
      reason: "documents.open ended early because the server is stopping",
      since: Date.now(),
      unstable: false,
    });
  });
  expect(host.textContent).toBe("");
  pass(1000);
  expect(host.textContent).toContain("The Nyte server is away. Trying again in 4 s.");
  expect(host.textContent).not.toContain("documents.open");
  pass(2000);
  expect(host.textContent).toContain("Trying again in 2 s.");

  const button = host.querySelector("button");

  act(() => button?.click());
  expect(wake).toHaveBeenCalledOnce();
  expect(button?.getAttribute("aria-busy")).toBe("true");
  pass(1000);
  expect(button?.getAttribute("aria-busy")).toBeNull();
});

test("a server of another age is named, with the way to Settings", async () => {
  await mount({ kind: "open", fit: "update_server", server });
  expect(host.textContent).toContain("The Nyte server is too old for this version of Nyte.");
  expect(host.querySelector("button")?.textContent).toBe("Open Settings…");
});
