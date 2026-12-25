// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ShellServerUpdate } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { MoonPhase } from "./moon-phase.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const fallback = getShellBridge();
const mounted: (() => void)[] = [];
const OPEN = { kind: "open" } as const;
const AWAY = { kind: "away" } as const;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  Object.assign(HTMLCanvasElement.prototype, {
    getContext: () => ({
      scale: () => undefined,
      clearRect: () => undefined,
      beginPath: () => undefined,
      arc: () => undefined,
      fill: () => undefined,
      stroke: () => undefined,
    }),
  });
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  delete window.nyteShell;
  vi.useRealTimers();
});

async function open() {
  const servers = new Set<(update: ShellServerUpdate) => void>();
  const links = new Set<() => void>();
  let state: unknown = OPEN;

  Object.assign(window, {
    nyteShell: {
      ...fallback,
      onServerUpdateChange: (listener: (update: ShellServerUpdate) => void) => {
        servers.add(listener);

        return () => servers.delete(listener);
      },
    },
  });
  const link = {
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        links.add(listener);

        return () => links.delete(listener);
      },
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the moon reads only the connection's state
  const connection = link as unknown as Connection;
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const running = (count: number) =>
    act(async () => root.render(<MoonPhase connection={connection} running={count} />));

  await running(2);
  mounted.push(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
  });

  return {
    running,
    server: (kind: ShellServerUpdate["kind"]) =>
      act(async () => {
        for (const listener of servers) listener({ kind });
      }),
    link: (next: Pick<ConnectionState, "kind">) =>
      act(async () => {
        state = next;
        for (const listener of links) listener();
      }),
  };
}

const phase = (): string | undefined =>
  document.querySelector<HTMLElement>("[data-moon-phase]")?.dataset["moonPhase"];
const pass = (ms: number): Promise<void> => act(async () => void vi.advanceTimersByTime(ms));

test("the moon wanes while chats pause, goes dark with the server, and leaves once it is back", async () => {
  const app = await open();

  expect(phase()).toBeUndefined();
  await app.server("restarting");
  expect(phase()).toBe("pausing");
  await app.running(0);
  await app.link(AWAY);
  expect(phase()).toBe("off");
  await app.link(OPEN);
  expect(phase()).toBe("off");
  await pass(60_000);
  expect(phase()).toBe("off");

  await app.server("current");
  expect(phase()).toBe("back");
  await pass(1000);
  expect(phase()).toBeUndefined();
});

test("a restart over in an instant still goes dark and comes back", async () => {
  const app = await open();

  await app.server("restarting");
  await app.server("current");
  await pass(700);
  expect(phase()).toBe("back");
  await pass(900);
  expect(phase()).toBeUndefined();
});

test("a connection that drops without a restart shows no moon", async () => {
  const app = await open();

  await app.link(AWAY);
  expect(phase()).toBeUndefined();
});

test("a window that goes out of sight drops the moon", async () => {
  const app = await open();

  await app.server("restarting");
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);

  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(phase()).toBeUndefined();
  hidden.mockRestore();
});
