// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { toast } from "@nyte-ai/ui/toast";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ShellBridge, ShellServerUpdate } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { ServerUpdateRow } from "./server-update-row.tsx";
import { Sidebar } from "./sidebar.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const fallback = getShellBridge();
const mounted: (() => void)[] = [];

const IN_FRONT: ShellServerUpdate = { kind: "waiting", on: [{ kind: "in_front" }] };
const ON_CHAT: ShellServerUpdate = {
  kind: "waiting",
  on: [{ kind: "chats", count: 1, provider: "claude-code" }],
};
const ON_TERMINAL: ShellServerUpdate = {
  kind: "waiting",
  on: [{ kind: "terminal", name: "pnpm dev" }],
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  delete window.nyteShell;
  vi.restoreAllMocks();
});

function shell(first: ShellServerUpdate, restart: () => Promise<void> = async () => undefined) {
  const listeners = new Set<(update: ShellServerUpdate) => void>();
  const restartServer = vi.fn(restart);
  const bridge: ShellBridge = {
    ...fallback,
    platform: "darwin",
    getServerUpdate: async () => first,
    onServerUpdateChange: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    restartServer,
  };

  Object.assign(window, { nyteShell: bridge });

  return {
    restartServer,
    listeners,
    tell: (update: ShellServerUpdate) =>
      act(async () => {
        for (const listener of listeners) listener(update);
      }),
  };
}

const WORK = {
  runs: [{ chat: "c", model: { provider: "claude-code" }, fate: "fails" }],
  terminals: [],
  documents: [{ path: "/work/a.txt" }],
};

async function render(work: unknown = WORK): Promise<void> {
  const stub = {
    call: () => (work instanceof Error ? Promise.reject(work) : Promise.resolve(work)),
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the one call Finish Now makes.
  const connection = stub as unknown as Connection;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  await act(async () =>
    root.render(
      <Sidebar
        chats={[]}
        mac
        machineName="Studio"
        notice={
          <ServerUpdateRow
            connection={connection}
            providerName={(provider) => (provider === "claude-code" ? "Claude Code" : provider)}
          />
        }
        onNewChat={() => undefined}
        onOpenSearch={() => undefined}
        onOpenFolder={() => undefined}
        onSelectChat={() => undefined}
        onSelectDraft={() => undefined}
        onDeleteDraft={() => undefined}
        onPinChat={() => undefined}
        onArchiveChat={() => undefined}
        onDeleteChat={() => undefined}
        onRenameChat={() => undefined}
        onCheckForUpdates={() => undefined}
        onOpenExternal={() => undefined}
      />,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
}

const row = (): HTMLElement | null => document.querySelector("[data-server-update]");
const status = (): HTMLElement | null => row()?.querySelector('[role="status"]') ?? null;
const question = (): Element | null => document.querySelector('[role="alertdialog"][data-open]');

function button(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].findLast((node) => node.textContent === name);
}

const press = (name: string): Promise<void> => act(async () => button(name)?.click());

test("nothing shows without the bridge's methods, or once the server runs this app's build", async () => {
  Object.assign(window, { nyteShell: fallback });
  await render();
  expect(row()?.textContent).toBe("");
  expect(button("Finish Now")).toBeUndefined();

  for (const unmount of mounted.splice(0)) unmount();
  shell({ kind: "current" });
  await render();
  expect(row()?.textContent).toBe("");
});

test("the row appears over the footer, follows what it waits for, finishes, and goes away", async () => {
  const main = shell({ kind: "current" });
  await render();
  const announced = status();

  await main.tell(ON_CHAT);
  expect(row()?.textContent).toBe("Update almost doneWaiting for 1 Claude Code chatFinish Now…");
  expect(row()?.nextElementSibling?.textContent).toContain("Studio");
  expect(status()?.textContent).toBe("Update almost done");

  await main.tell(ON_TERMINAL);
  expect(row()?.textContent).toContain("Waiting for the pnpm dev terminal");
  expect(status()?.textContent).toBe("Update almost done");

  await main.tell({ kind: "restarting" });
  expect(row()?.textContent).toBe("Finishing the update…");
  expect(row()?.querySelector("button")).toBeNull();
  expect(status()).toBe(announced);

  await main.tell({ kind: "current" });
  expect(row()?.textContent).toBe("");

  for (const unmount of mounted.splice(0)) unmount();
  expect(main.listeners.size).toBe(0);
});

test("Finish Now restarts at once when only Nyte being in front holds it up", async () => {
  const main = shell(IN_FRONT);
  await render();
  expect(row()?.textContent).toContain("Finishes when you leave Nyte");

  await press("Finish Now");

  expect(question()).toBeNull();
  expect(main.restartServer).toHaveBeenCalledTimes(1);
});

test("Finish Now asks first when something stops, naming unsaved files, and Cancel keeps waiting", async () => {
  const main = shell(ON_CHAT);
  await render();

  await press("Finish Now…");
  expect(question()?.textContent).toContain(
    "Your unsaved changes in a.txt will be lost. This stops 1 Claude Code chat.",
  );
  await press("Cancel");
  expect(question()).toBeNull();
  expect(main.restartServer).not.toHaveBeenCalled();

  await press("Finish Now…");
  await press("Finish Now");
  expect(question()).toBeNull();
  expect(main.restartServer).toHaveBeenCalledTimes(1);
});

test("a server too old to count its work is asked about in general terms", async () => {
  shell({ kind: "waiting", on: [{ kind: "unknown" }] });
  await render(new Error("unknown method server.work"));
  expect(row()?.textContent).toContain("Restart to finish it");

  await press("Finish Now…");

  expect(question()?.textContent).toContain(
    "Chats pick up where they left off once it starts again.",
  );
});

test("the question closes when the update stops waiting, and doesn't come back with the next wait", async () => {
  const main = shell(ON_CHAT);
  await render();
  await press("Finish Now…");
  expect(question()).not.toBeNull();

  await main.tell({ kind: "restarting" });
  expect(question()).toBeNull();
  await main.tell(ON_CHAT);
  expect(question()).toBeNull();
});

test("the keyboard's focus moves to the footer when Finish Now goes away", async () => {
  const main = shell(IN_FRONT);
  await render();
  act(() => button("Finish Now")?.focus());

  await main.tell(ON_CHAT);
  expect(document.activeElement).toBe(button("Finish Now…"));

  await main.tell({ kind: "current" });
  expect(document.activeElement?.textContent).toBe("Studio");
});

test("a restart that fails says so in a toast and leaves the row", async () => {
  const add = vi.spyOn(toast, "add");
  shell(IN_FRONT, () => Promise.reject(new Error("The server didn't stop.")));
  await render();

  await press("Finish Now");

  expect(add).toHaveBeenCalledWith({
    type: "error",
    title: "Couldn't finish the update: The server didn't stop.",
  });
  expect(button("Finish Now")).toBeDefined();
});
