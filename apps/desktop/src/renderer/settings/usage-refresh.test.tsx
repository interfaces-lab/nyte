// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { PlanLimits } from "./limits.tsx";
import { useUsageReport } from "./usage-data.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const AWAY: ConnectionState = { kind: "away", reason: "", since: 0, unstable: false };

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  vi.restoreAllMocks();
});

function connection(
  call: () => Promise<unknown>,
  state: Pick<Connection["state"], "get" | "subscribe"> = {
    get: () => AWAY,
    subscribe: () => () => undefined,
  },
): Connection {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the usage page only makes calls and follows the state here
  return { call, state, supports: () => true } as unknown as Connection;
}

async function render(element: ReactElement): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() => root.render(<TooltipProvider>{element}</TooltipProvider>));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();

  return host;
}

test("the figures are read again when the window gets the focus and when the server comes back", async () => {
  const call = vi.fn(() => Promise.resolve({ chats: [], entries: [] }));
  let state: ConnectionState = AWAY;
  const listeners = new Set<() => void>();
  const reading = connection(call, {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  });

  function Figures(): null {
    useUsageReport(reading, { sinceDay: null, untilDay: "2026-12-25" });

    return null;
  }

  await render(<Figures />);
  expect(call).toHaveBeenCalledTimes(1);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(call).toHaveBeenCalledTimes(2);

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- only the kind is read
  state = { kind: "open" } as ConnectionState;
  await act(async () => {
    for (const listener of listeners) listener();
  });
  expect(call).toHaveBeenCalledTimes(3);
});

test("limits that can't be refreshed say so, and old ones say when they were read", async () => {
  const said = vi.spyOn(toast, "add");
  const provider: ModelsProvider = {
    id: "openai-codex",
    name: "ChatGPT",
    kind: "api",
    configured: true,
    sign_in: [],
    accounts: [],
    models: [],
    limits: {
      windows: [{ id: "5h", label: "5 hours", used_percent: 40 }],
      observed_at: Date.now() - 3.5 * 3_600_000,
    },
  };
  const call = vi.fn(() => Promise.reject(new Error("No network.")));
  const host = await render(<PlanLimits connection={connection(call)} providers={[provider]} />);

  expect(host.textContent).toContain("Last read 3 hours ago");
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Refresh Plan Limits"]')?.click(),
  );
  await settle();
  expect(call.mock.calls).toEqual([["models.refresh_limits", {}]]);
  expect(said).toHaveBeenCalledWith({
    type: "error",
    title: "Couldn't refresh the plan limits.",
    description: "No network.",
  });
});

test("two providers that read one plan show its windows once", async () => {
  const resets = Date.now() + 3 * 86_400_000;
  const reading = (id: string, name: string): ModelsProvider => ({
    id,
    name,
    configured: true,
    sign_in: [],
    accounts: [],
    models: [],
    limits: {
      plan: "max",
      windows: [{ id: "seven_day", label: "Weekly", used_percent: 77, resets_at: resets }],
      observed_at: Date.now(),
    },
  });
  const host = await render(
    <PlanLimits
      connection={connection(() => Promise.resolve({}))}
      providers={[reading("claude-code", "Claude Code"), reading("anthropic", "Anthropic")]}
    />,
  );

  expect(host.querySelectorAll('[role="group"]')).toHaveLength(1);
  expect(host.querySelectorAll('[role="meter"]')).toHaveLength(1);
  expect(host.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe(
    "Claude Code, Anthropic max limits",
  );
});
