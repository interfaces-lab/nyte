// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ImportsNamed, ImportsSession, ModelsProvider, ModelsView } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ShellGeneralSettings } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { settle } from "../../../test/settle.ts";
import { FirstRun } from "./first-run.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function provider(change: Partial<ModelsProvider>): ModelsProvider {
  return {
    id: "claude-code",
    name: "Claude Code",
    kind: "harness",
    configured: true,
    sign_in: [],
    accounts: [],
    models: [{ id: "opus", name: "Opus", context_window: 1000, max_tokens: 100 }],
    ...change,
  };
}

function view(providers: readonly ModelsProvider[]): ModelsView {
  return { connected: true, disabled: [], default: {}, listings: [], providers: [...providers] };
}

const brought: ImportsNamed[][] = [];

function serving(models: ModelsView, sessions: readonly ImportsSession[] = []): Connection {
  const stub = {
    supports: () => true,
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    async *watch(method: string, _params: unknown, call?: { readonly signal?: AbortSignal }) {
      if (method === "models.watch") yield models;
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: (method: string, params: { readonly sessions?: ImportsNamed[] }) => {
      if (method === "imports.scan") return Promise.resolve({ sessions });
      if (method === "imports.run") {
        brought.push(params.sessions ?? []);

        return Promise.resolve({ chats: [], failed: [] });
      }

      return Promise.resolve({});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- onboarding watches the models and calls only the imports
  return stub as unknown as Connection;
}

const fallback = getShellBridge();
const mounted: (() => void)[] = [];
let general: ShellGeneralSettings;
let heard: (settings: ShellGeneralSettings) => void = () => undefined;
const changes: Partial<ShellGeneralSettings>[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  general = { openIn: "nyte", startWith: "nyte", onboarded: false };
  changes.length = 0;
  brought.length = 0;
  Object.assign(window, {
    nyteShell: {
      ...fallback,
      getGeneralSettings: () => Promise.resolve(general),
      onGeneralSettingsChange: (listener: (settings: ShellGeneralSettings) => void) => {
        heard = listener;

        return () => undefined;
      },
      setGeneralSettings: (change: Partial<ShellGeneralSettings>) => {
        changes.push(change);
        general = { ...general, ...change };
        heard(general);

        return Promise.resolve(general);
      },
    },
  });
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  delete window.nyteShell;
  vi.restoreAllMocks();
});

async function open(models: ModelsView, sessions?: readonly ImportsSession[]): Promise<void> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() =>
    root.render(
      <FirstRun connection={serving(models, sessions)}>
        {(paused) => <p data-app={paused ? "paused" : "live"}>App</p>}
      </FirstRun>,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();
}

const heading = (): string | undefined =>
  document.querySelector("[data-onboarding] h1")?.textContent ?? undefined;

const app = (): string | undefined =>
  document.querySelector<HTMLElement>("[data-app]")?.dataset["app"];

function press(label: string): void {
  const button = [...document.querySelectorAll("[data-onboarding] button")].find((one) =>
    one.textContent.startsWith(label),
  );

  if (button === undefined) throw new Error(`There is no ${label} button`);
  act(() => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

test("with an agent ready, onboarding is the look, made of Settings' own rows, and Open Nyte ends it", async () => {
  await open(view([provider({})]));

  expect(heading()).toBe("Choose a look");
  expect(app()).toBe("paused");
  expect(document.querySelector('[data-onboarding] [aria-label="Mode"]')).not.toBeNull();
  expect(document.querySelectorAll('[data-onboarding] input[name^="theme-preset"]')).toHaveLength(
    6,
  );

  press("Open Nyte");
  await settle();

  expect(changes).toEqual([{ onboarded: true }]);
  expect(document.querySelector("[data-onboarding]")).toBeNull();
  expect(app()).toBe("live");
});

test("with nothing to chat with, Settings' providers come first, and Skip moves on to the look", async () => {
  await open(view([provider({ configured: false, models: [] })]));

  expect(heading()).toBe("Connect an agent");
  expect(document.querySelector("[data-onboarding]")?.textContent).toContain("Claude Code");
  const go = [...document.querySelectorAll("[data-onboarding] button")].find((one) =>
    one.textContent.startsWith("Continue"),
  );

  expect(go?.getAttribute("aria-disabled") ?? String(go?.hasAttribute("disabled"))).toMatch(
    /true/u,
  );

  press("Skip");
  await settle();

  expect(heading()).toBe("Choose a look");
  expect(document.querySelector("[data-onboarding] footer")?.textContent).toContain("Step 2 of 2");
});

test("Restart Onboarding shows it again over the app that was already open", async () => {
  general = { ...general, onboarded: true };
  await open(view([provider({})]));

  expect(document.querySelector("[data-onboarding]")).toBeNull();
  expect(app()).toBe("live");

  act(() => heard({ ...general, onboarded: false }));
  await settle();

  expect(heading()).toBe("Choose a look");
  expect(app()).toBe("paused");
});

function session(id: string, folder: string, change: Partial<ImportsSession> = {}): ImportsSession {
  return {
    provider: "claude-code",
    id,
    folder,
    title: id,
    updated_at: Date.now() - 3_600_000,
    continuable: true,
    ...change,
  };
}

test("chats on this Mac come in by folder, a folder left out stays out, and the rest come in before the look", async () => {
  await open(view([provider({})]), [
    session("one", "/work/app"),
    session("two", "/work/app", { provider: "codex-cli" }),
    session("three", "/work/site"),
    session("gone", "/tmp/scratch", { continuable: false }),
  ]);

  expect(heading()).toBe("Bring in your chats");
  expect(document.querySelector("[data-onboarding]")?.textContent).toContain("1 chat left out");

  const site = document.querySelector('[data-folder="/work/site"] label');

  await act(async () => (site instanceof HTMLElement ? site.click() : undefined));
  await settle();
  press("Bring In 2 Chats");
  await settle();

  expect(brought).toEqual([
    [
      { provider: "claude-code", id: "one" },
      { provider: "codex-cli", id: "two" },
    ],
  ]);
  expect(heading()).toBe("Choose a look");
});
