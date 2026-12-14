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
  disabled: [],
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
  cancelLogin("anthropic");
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

test("each kind has its own section, problems show as notices, and sign-in choices send the picked ID", async () => {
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
  const providers = section(host, "Model providers");
  const harnesses = section(host, "Harnesses");
  const agents = section(host, "ACP agents");

  expect(providers.textContent).not.toContain("No model provider");
  expect(providers.textContent).not.toContain("Anthropic");
  expect(providers.textContent).not.toContain("Claude Code");
  expect(providers.textContent).not.toContain("Antigravity");
  expect(buttons(providers)).toEqual(["Add Provider"]);

  expect(harnesses.textContent).toContain("Sign in inside the agent itself");
  expect(harnesses.textContent).toContain("Claude Code");
  expect(harnesses.textContent).not.toContain("Installed");
  expect(buttons(harnesses)).toEqual(["Models for Claude Code"]);

  expect(agents.textContent).toContain("Agent Client Protocol");
  expect(agents.textContent).toContain("Antigravity");
  expect(buttons(agents)).toEqual(["Sign In to Antigravity"]);

  const notices = [...section(host, "Provider problems").querySelectorAll('[role="status"]')];

  expect(notices.map((notice) => notice.textContent)).toEqual([
    "Provider claude-code isn’t available. models.json gives a provider the ID of an agent.",
    "models.json couldn't be read.",
  ]);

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

async function pick(name: string): Promise<void> {
  const option = [...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]')].find(
    (candidate) => candidate.textContent.includes(name),
  );

  if (option === undefined) throw new Error(`Add Provider doesn't offer ${name}`);
  await act(async () => option.click());
  await settle();
}

test("Add Provider offers the providers that aren't added, and the picked one signs in from the list", async () => {
  const { sent, connection } = signInConnection([]);
  const host = await render(connection);
  const providers = section(host, "Model providers");

  await press(providers, "Add Provider");

  const offered = [...document.querySelectorAll('[data-slot="command-item"]')].map(
    (option) => option.textContent,
  );

  expect(offered).toEqual(["AnthropicClaude models from AnthropicAPI key"]);

  await pick("Anthropic");

  expect(document.querySelector('[data-slot="command-item"]')).toBeNull();
  expect(providers.textContent).toContain("Anthropic");
  expect(providers.querySelector('input[aria-label="API key"]')).not.toBeNull();

  await press(providers, "Cancel");

  expect(providers.textContent).not.toContain("Anthropic");
  expect(buttons(providers)).toEqual(["Add Provider"]);

  await press(providers, "Add Provider");
  await pick("Anthropic");

  const field = providers.querySelector<HTMLInputElement>('input[aria-label="API key"]');

  if (field === null) throw new Error("no API key field");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      field,
      "sk-test",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press(providers, "Save API Key");

  expect(sent.find((entry) => entry.method === "accounts.login")?.params).toMatchObject({
    provider: "anthropic",
    method: "api_key",
  });
});
