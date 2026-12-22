// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { settingsPage } from "./settings-app.tsx";
import { runSettings } from "./settings-window.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let unmount: (() => void) | undefined;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  localStorage.clear();
});

function start() {
  const watched: string[] = [];
  const connected = { kind: "open", fit: "fits" };
  const stub = {
    state: { get: () => connected, subscribe: () => () => undefined },
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      watched.push(method);
      if (method === "settings.watch") yield { settings: [], sections: [] };
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: () => new Promise(() => undefined),
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const drawnAtReady: (string | undefined)[] = [];
  let onOpen: ((page?: string) => void) | undefined;
  let onClose: (() => void) | undefined;

  const title = (): string | undefined => host.querySelector("h1")?.textContent ?? undefined;

  act(() =>
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the state and watches the Settings window makes.
    runSettings(root, stub as unknown as Connection, {
      onSettingsOpen: (listener) => {
        onOpen = listener;

        return () => undefined;
      },
      onSettingsClose: (listener) => {
        onClose = listener;

        return () => undefined;
      },
      windowReady: () => drawnAtReady.push(title()),
    }),
  );
  unmount = () => {
    act(() => root.unmount());
    host.remove();
  };

  return {
    host,
    title,
    watched,
    drawnAtReady,
    open: (page?: string) => act(() => onOpen?.(page)),
    close: () => act(() => onClose?.()),
  };
}

test("each open has drawn the page asked for by the time main is told to show the window", () => {
  settingsPage.set("editor");
  const { open, close, drawnAtReady } = start();

  expect(drawnAtReady).toEqual(["Editor"]);
  open("providers");
  expect(drawnAtReady).toEqual(["Editor", "Models"]);
  close();
  open();
  expect(drawnAtReady).toEqual(["Editor", "Models", "Models"]);
});

test("closing takes the page and its history down, and keeps the server's settings warm", async () => {
  settingsPage.set("editor");
  const { host, title, watched, open, close } = start();

  await act(async () => undefined);
  open();
  open("appearance");
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Back"]')?.disabled).toBe(true);
  const settingsWatches = (): number => watched.filter((name) => name === "settings.watch").length;

  close();
  expect(title()).toBeUndefined();
  open("notifications");
  expect(title()).toBe("Notifications");
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Back"]')?.disabled).toBe(true);
  expect(settingsWatches()).toBe(1);
});
