// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { trackResources } from "../../../test/resource-balance.ts";
import type { ResourceBalance } from "../../../test/resource-balance.ts";
import type { BrowserBridge, BrowserEvent, BrowserGuest } from "../../shared/browser-contract.ts";
import { BrowserWindow } from "./browser-window.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

interface FakeBrowser {
  readonly bridge: BrowserBridge;
  readonly hear: (event: BrowserEvent) => void;
  readonly listening: () => number;
}

function fakeBrowser(): FakeBrowser {
  const listeners = new Set<(event: BrowserEvent) => void>();
  const answer = (): Promise<never> => Promise.reject(new Error("not in this test"));
  const bridge: BrowserBridge = {
    open: answer,
    navigate: answer,
    menu: answer,
    perform: answer,
    close: answer,
    design: answer,
    share: answer,
    emulate: answer,
    excerpt: answer,
    find: answer,
    cancelDownload: answer,
    login: answer,
    history: answer,
    forgetHistory: answer,
    shield: answer,
    focusWindow: () => undefined,
    setFocus: () => undefined,
    guests: () => Promise.resolve([]),
    attach: () => Promise.resolve(),
    setShown: () => undefined,
    onEvent: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };

  return {
    bridge,
    hear: (event) => {
      for (const listener of listeners) listener(event);
    },
    listening: () => listeners.size,
  };
}

// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the browser window reads a connection only to find an agent's chat, which this test's events never name
const NO_CONNECTION = {} as Connection;

function guests(count: number, generation: number): BrowserEvent {
  const list: BrowserGuest[] = Array.from({ length: count }, (_, index) => ({
    surface: `tab-${String(index)}`,
    partition: "persist:nyte-agent",
    generation,
    painting: index === 0,
  }));

  return { kind: "browser_guests", guests: list };
}

let balance: ResourceBalance;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  balance = trackResources();
});

afterEach(() => {
  balance.restore();
  delete window.nyteBrowser;
});

async function hostAndClose(): Promise<void> {
  const browser = fakeBrowser();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  window.nyteBrowser = browser.bridge;
  await act(async () => {
    root.render(<BrowserWindow connection={NO_CONNECTION} chats={[]} />);
    await Promise.resolve();
  });
  act(() => browser.hear(guests(3, 0)));
  expect(host.querySelectorAll("webview")).toHaveLength(3);
  act(() => browser.hear(guests(2, 1)));
  act(() => browser.hear(guests(0, 2)));
  expect(host.querySelectorAll("webview")).toHaveLength(0);
  act(() => browser.hear(guests(2, 3)));
  act(() => root.unmount());
  host.remove();
  expect(browser.listening()).toBe(0);
}

test("a window's browser guests that come and go, and the window that hosts them, give back every listener", async () => {
  await hostAndClose();
  balance.rebase();
  await hostAndClose();
  balance.expectBalanced();
});
