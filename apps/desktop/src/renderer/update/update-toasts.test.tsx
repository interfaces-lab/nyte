// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ShellServerUpdate, ShellUpdates } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { offerServerUpdate } from "./server-update.ts";
import { UpdateToasts } from "./update-toasts.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const fallback = getShellBridge();
const mounted: (() => void)[] = [];

const IDLE: ShellUpdates = { version: "0.4.2", channel: "stable", state: { kind: "idle" } };
const ready = (version: string): ShellUpdates => ({ ...IDLE, state: { kind: "ready", version } });

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  delete window.nyteShell;
});

async function open(first: ShellUpdates = IDLE, server: ShellServerUpdate = { kind: "current" }) {
  const updates = new Set<(updates: ShellUpdates) => void>();
  const servers = new Set<(update: ShellServerUpdate) => void>();
  const restartToUpdate = vi.fn(async () => undefined);
  const restartServer = vi.fn(async () => undefined);

  Object.assign(window, {
    nyteShell: {
      ...fallback,
      platform: "darwin",
      getUpdates: async () => first,
      onUpdatesChange: (listener: (updates: ShellUpdates) => void) => {
        updates.add(listener);

        return () => updates.delete(listener);
      },
      getServerUpdate: async () => server,
      onServerUpdateChange: (listener: (update: ShellServerUpdate) => void) => {
        servers.add(listener);

        return () => servers.delete(listener);
      },
      restartToUpdate,
      restartServer,
    },
  });
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  await act(async () =>
    root.render(
      <>
        <ToastProvider>
          <ToastStack />
        </ToastProvider>
        <UpdateToasts />
      </>,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
  });

  return {
    restartToUpdate,
    restartServer,
    app: (next: ShellUpdates) =>
      act(async () => {
        for (const listener of updates) listener(next);
      }),
    server: (next: ShellServerUpdate) =>
      act(async () => {
        for (const listener of servers) listener(next);
      }),
  };
}

const said = (): (string | null)[] =>
  [...document.querySelectorAll('[data-slot="toast"]:not([data-ending-style])')].map(
    (node) => node.textContent,
  );

const press = (name: string): Promise<void> =>
  act(async () =>
    [...document.querySelectorAll("button")]
      .find((node) => node.textContent === name || node.getAttribute("aria-label") === name)
      ?.click(),
  );

test("a new Nyte says it is ready and never mentions the server", async () => {
  const shell = await open(ready("0.4.3"));

  expect(said()).toEqual(["Nyte 0.4.3 is readyYour chats and terminals keep running.Restart Nyte"]);
  await press("Restart Nyte");
  expect(shell.restartToUpdate).toHaveBeenCalledOnce();
  expect(shell.restartServer).not.toHaveBeenCalled();
});

test("a dismissed update stays away until a newer one is ready", async () => {
  const shell = await open(ready("0.4.3"));

  await press("Dismiss notification");
  await shell.app(ready("0.4.3"));
  expect(said()).toEqual([]);
  await shell.app(ready("0.4.4"));
  expect(said()).toHaveLength(1);
});

test("an older server that still works shows nothing", async () => {
  await open(IDLE, { kind: "available" });
  expect(said()).toEqual([]);
});

test("something the server is too old for offers its update once, until the server restarts", async () => {
  const shell = await open(IDLE, { kind: "available" });

  await act(async () => {
    offerServerUpdate();
    offerServerUpdate();
  });
  expect(said()).toEqual([
    "The Nyte server needs an updateThe one that's running can't do this yet.Update Server…",
  ]);
  await press("Update Server…");
  expect(shell.restartServer).toHaveBeenCalledOnce();

  await shell.server({ kind: "restarting" });
  expect(said()).toEqual(["Restarting the server…"]);
  await shell.server({ kind: "current" });
  expect(said()).toEqual(["The server is back"]);
});

test("a restart that fails takes its toast away and doesn't say the server is back", async () => {
  const shell = await open(IDLE, { kind: "available" });

  await shell.server({ kind: "restarting" });
  await shell.server({ kind: "available" });
  expect(said()).toEqual([]);
});
