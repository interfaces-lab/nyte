// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsProvider, ModelsStep, ModelsView } from "@nyte-ai/sdk/server";
import { toModelCatalog } from "@nyte-ai/sdk/view";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { cancelLogin } from "../account/login-attempts.ts";
import { ProvidersSettings } from "./providers.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function provider(id: string, name: string, change: Partial<ModelsProvider>): ModelsProvider {
  return {
    id,
    name,
    configured: true,
    sign_in: [],
    accounts: [],
    models: [{ id: `${id}-main`, name: `${name} Main`, context_window: 1000, max_tokens: 100 }],
    ...change,
  };
}

const VIEW: ModelsView = {
  connected: true,
  default: {},
  listings: [],
  problems: [
    { provider: "claude-code", message: "models.json gives a provider the ID of an agent." },
    { message: "models.json couldn't be read." },
  ],
  providers: [
    provider("anthropic", "Anthropic", {
      kind: "api",
      configured: false,
      sign_in: [{ method: "api_key", name: "API key" }],
      models: [],
    }),
    provider("claude-code", "Claude Code", { kind: "harness" }),
    provider("antigravity", "Antigravity", {
      kind: "acp",
      configured: false,
      sign_in: [{ method: "oauth", name: "Google account" }],
      models: [],
    }),
  ],
};

interface Sent {
  readonly method: string;
  readonly params: Record<string, unknown>;
}

function signInConnection(steps: readonly ModelsStep[]): {
  readonly sent: Sent[];
  readonly connection: Connection;
} {
  const sent: Sent[] = [];
  const stub = {
    async *watch(
      method: string,
      params: Record<string, unknown>,
      call?: { readonly signal?: AbortSignal },
    ) {
      sent.push({ method, params });
      yield* steps;
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: (method: string, params: Record<string, unknown>) => {
      sent.push({ method, params });

      return Promise.resolve({});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls a provider's sign-in makes.
  return { sent, connection: stub as unknown as Connection };
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  cancelLogin("antigravity");
  document.body.innerHTML = "";
});

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(connection: Connection): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <ProvidersSettings
        connection={connection}
        catalog={toModelCatalog(VIEW)}
        error={undefined}
      />,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();

  return host;
}

function section(host: HTMLElement, label: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(`section[aria-label="${label}"]`);

  if (found === null) throw new Error(`no ${label} section`);

  return found;
}

function buttons(within: HTMLElement): readonly string[] {
  return [...within.querySelectorAll("button")].map((button) => button.textContent.trim());
}

async function press(within: HTMLElement, name: string): Promise<void> {
  const button = [...within.querySelectorAll("button")].find(
    (candidate) => candidate.textContent.trim() === name,
  );

  if (button === undefined) throw new Error(`no button ${name}`);
  await act(async () => button.click());
  await settle();
}

test("each kind has its own section, and a harness offers no sign-in", async () => {
  const host = await render(signInConnection([]).connection);
  const providers = section(host, "Model providers");
  const harnesses = section(host, "Harnesses");
  const agents = section(host, "ACP agents");

  expect(providers.textContent).toContain("Anthropic");
  expect(providers.textContent).not.toContain("Claude Code");
  expect(providers.textContent).not.toContain("Antigravity");
  expect(buttons(providers)).toEqual(["Connect Provider Anthropic"]);

  expect(harnesses.textContent).toContain("Sign in inside the agent itself");
  expect(harnesses.textContent).toContain("Claude Code");
  expect(harnesses.textContent).toContain("Installed");
  expect(buttons(harnesses)).toEqual(["Models for Claude Code"]);

  expect(agents.textContent).toContain("Agent Client Protocol");
  expect(agents.textContent).toContain("Antigravity");
  expect(buttons(agents)).toEqual(["Sign In to Antigravity"]);
});

test("every provider the engine refused has a notice saying which and why", async () => {
  const host = await render(signInConnection([]).connection);
  const notices = [...section(host, "Provider problems").querySelectorAll('[role="status"]')];

  expect(notices.map((notice) => notice.textContent)).toEqual([
    "Provider claude-code isn’t available. models.json gives a provider the ID of an agent.",
    "models.json couldn't be read.",
  ]);
});

test("a sign-in's choice shows its options and answers only with the one the user picks", async () => {
  const { sent, connection } = signInConnection([
    {
      type: "choose",
      message: "How do you want to sign in to Antigravity?",
      options: [
        { id: "oauth-personal", label: "Google account" },
        { id: "api-key", label: "Gemini API key" },
      ],
    },
  ]);
  const host = await render(connection);
  const agents = section(host, "ACP agents");

  await press(agents, "Sign In to Antigravity");

  const login = sent.find((entry) => entry.method === "accounts.login");
  const choice = agents.querySelector<HTMLElement>('[role="group"]');

  if (choice === null) throw new Error("no choice shown");
  expect(login?.params).toMatchObject({ provider: "antigravity", method: "oauth" });
  expect(document.getElementById(choice.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(
    "How do you want to sign in to Antigravity?",
  );
  expect(buttons(choice)).toEqual(["Google account", "Gemini API key"]);
  expect(sent.filter((entry) => entry.method === "accounts.answer")).toEqual([]);

  await press(choice, "Gemini API key");

  expect(sent.filter((entry) => entry.method === "accounts.answer")).toEqual([
    { method: "accounts.answer", params: { id: login?.params["id"], value: "api-key" } },
  ]);
  expect(agents.querySelector('[role="group"]')).toBeNull();
});
