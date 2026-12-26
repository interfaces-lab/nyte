// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ImportsNamed, ImportsSession, ModelsProvider, ModelsView } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ShellGeneralSettings } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { API_PROVIDERS, SIGNED_OUT_PROVIDERS } from "../../../test/providers.ts";
import type { Providers } from "../../../test/providers.ts";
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

const NO_PROVIDERS_LISTED: ModelsView = {
  connected: true,
  disabled: [],
  default: {},
  listings: [],
  providers: [],
};

function view(providers: Providers): ModelsView {
  return { ...NO_PROVIDERS_LISTED, providers: [...providers] };
}

const brought: ImportsNamed[][] = [];

const refusing = new Set<string>();

function serving(
  models: ModelsView,
  sessions: readonly ImportsSession[] = [],
  published?: Promise<ModelsView>,
): Connection {
  const stub = {
    supports: () => true,
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    async *watch(method: string, _params: unknown, call?: { readonly signal?: AbortSignal }) {
      if (method === "models.watch") {
        yield models;
        if (published !== undefined) yield await published;
      }
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: (method: string, params: { readonly sessions?: ImportsNamed[] }) => {
      if (method === "imports.scan") return Promise.resolve({ sessions });
      if (method === "imports.run") {
        const asked = params.sessions ?? [];

        brought.push(asked);

        return Promise.resolve({
          chats: [],
          failed: asked
            .filter(({ id }) => refusing.has(id))
            .map((named) => ({ ...named, message: "The engine isn't running." })),
        });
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
  refusing.clear();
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
  await show(serving(models, sessions));
}

async function show(connection: Connection): Promise<void> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() =>
    root.render(
      <FirstRun connection={connection}>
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

const rows = (): string => document.querySelector("[data-onboarding] main")?.textContent ?? "";

test("on a Mac with no agent, the providers page lists three providers to connect and two agents to install", async () => {
  const opened = vi.fn(() => Promise.resolve());

  Object.assign(window.nyteShell ?? {}, { openExternal: opened });
  await open(view(API_PROVIDERS));

  expect(heading()).toBe("Connect a provider");
  const controls = [
    ...document.querySelectorAll('[data-onboarding] section[aria-label="Providers"] button'),
  ].map((button) => button.textContent);

  expect(controls).toEqual([
    "Add Provider…",
    "Connect Provider OpenCode Zen",
    "Connect Provider Anthropic",
    "Connect Provider OpenAI",
    "Install… Claude Code",
    "Install… Codex",
  ]);

  press("Install… Claude Code");
  expect(opened).toHaveBeenCalledWith("https://code.claude.com");
});

test("an agent that is signed out and behind is updated from its own row", async () => {
  await open(
    view([
      provider({
        configured: false,
        models: [],
        version: "2.1.4",
        update: { latest: "2.2.0", command: "claude update", runs: true },
      }),
      ...API_PROVIDERS,
    ]),
  );

  expect(rows()).toContain("Version 2.2.0 is available");
  expect(rows()).toContain("Update Claude Code");
  expect(rows()).not.toContain("Install… Claude Code");
  expect(rows()).not.toContain("Agent Updates");
});

test("before the engine has listed providers no page shows, and an agent it then finds skips the providers page", async () => {
  const published = Promise.withResolvers<ModelsView>();

  await show(serving({ ...NO_PROVIDERS_LISTED, connected: false }, [], published.promise));
  expect(heading()).toBeUndefined();

  published.resolve(view([provider({}), ...API_PROVIDERS]));
  await settle();
  expect(heading()).toBe("Choose a look");
});

test("when no provider is ever listed, onboarding goes on without a providers page", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    await open(NO_PROVIDERS_LISTED);
    expect(heading()).toBeUndefined();

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(heading()).toBe("Choose a look");
  } finally {
    vi.useRealTimers();
  }
});

test("with nothing to chat with, Settings' providers come first, and Skip moves on to the look", async () => {
  await open(view(SIGNED_OUT_PROVIDERS));

  expect(heading()).toBe("Connect a provider");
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

test("chats that weren't brought in keep the page, with the number that is left", async () => {
  await open(view([provider({})]), [session("one", "/work/app"), session("two", "/work/app")]);

  refusing.add("two");
  press("Bring In 2 Chats");
  await settle();

  expect(heading()).toBe("Bring in your chats");
  expect(document.querySelector("[data-onboarding] footer")?.textContent).toContain(
    "1 chat wasn't brought in. The engine isn't running.",
  );

  refusing.clear();
  press("Bring In 1 Chat");
  await settle();

  expect(brought.at(-1)).toEqual([{ provider: "claude-code", id: "two" }]);
  expect(heading()).toBe("Choose a look");
});

test("while the server can't be reached, the first launch says why and starts it again", async () => {
  const starts = vi.fn(() => Promise.reject(new Error("It exited while starting.")));

  Object.assign(window.nyteShell ?? {}, { startServer: starts });
  const never = new Promise<never>(() => undefined);
  const stub = {
    supports: () => true,
    state: {
      get: () => ({ kind: "away", reason: "refused", since: 0, unstable: false }),
      subscribe: () => () => undefined,
    },
    resume: () => undefined,
    // oxlint-disable-next-line require-yield -- a watch that waits for a server that isn't there
    async *watch() {
      await never;
    },
    call: () => never,
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- onboarding only waits on this connection
  await show(stub as unknown as Connection);
  await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
  await settle();

  const page = document.querySelector("[data-onboarding]");

  expect(page?.textContent).toContain("Can't reach the Nyte server");
  expect(page?.textContent).toContain("It exited while starting.");
  expect(starts).toHaveBeenCalledTimes(1);

  press("Try Again");
  await settle();

  expect(starts).toHaveBeenCalledTimes(2);
});
