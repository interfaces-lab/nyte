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
import { settle } from "../../../test/settle.ts";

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

async function render(connection: Connection, view: ModelsView = VIEW): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <ProvidersSettings
        connection={connection}
        catalog={toModelCatalog(view)}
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

test("added providers, harnesses and ACP agents share one list, problems show as notices, and sign-in choices send the picked ID", async () => {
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
  const agents = section(host, "Providers");

  expect(agents.textContent).not.toContain("Anthropic");
  expect(agents.textContent).toContain("Claude Code");
  expect(agents.textContent).toContain("Antigravity");
  expect(buttons(agents)).toEqual([
    "Add Provider…",
    "Models for Claude Code",
    "Sign In… to Antigravity",
  ]);

  const notices = [...section(host, "Provider problems").querySelectorAll('[role="status"]')];

  expect(notices.map((notice) => notice.textContent)).toEqual([
    "Provider claude-code isn’t available. models.json gives a provider the ID of an agent.",
    "models.json couldn't be read.",
  ]);

  await press(agents, "Sign In… to Antigravity");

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
  const providers = section(host, "Providers");

  await press(providers, "Add Provider…");

  const offered = [...document.querySelectorAll('[data-slot="command-item"]')].map(
    (option) => option.textContent,
  );

  expect(offered).toEqual([expect.stringMatching(/^Anthropic.+API key$/u)]);

  await pick("Anthropic");

  expect(document.querySelector('[data-slot="command-item"]')).toBeNull();
  expect(providers.textContent).toContain("Anthropic");
  expect(providers.querySelector('input[aria-label="API key"]')).not.toBeNull();

  await press(providers, "Cancel");

  expect(providers.textContent).not.toContain("Anthropic");
  expect(buttons(providers)).toContain("Add Provider…");

  await press(providers, "Add Provider…");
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

test("a sign-in left going keeps its provider in the list, and Cancel ends a key that waits", async () => {
  const { connection } = signInConnection([]);
  const first = await render(connection);

  await addKey(first);
  await press(first, "Cancel");
  expect(section(first, "Providers").textContent).not.toContain("Anthropic");

  await addKey(first);
  for (const unmount of mounted.splice(0)) unmount();

  const again = await render(connection);
  const providers = section(again, "Providers");

  expect(providers.textContent).toContain("Anthropic");
  await press(providers, "Cancel");
  await settle();
  expect(providers.textContent).not.toContain("Anthropic");
});

async function addKey(first: HTMLElement): Promise<void> {
  await press(section(first, "Providers"), "Add Provider…");
  await pick("Anthropic");
  const field = first.querySelector<HTMLInputElement>('input[aria-label="API key"]');

  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "sk-1");
    field?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press(first, "Save API Key");
}

test("agents that are behind are updated from one list, a manual one gives its command, and one switched off isn't listed", async () => {
  const { sent, connection } = signInConnection([]);
  const update = { latest: "2.2.0", command: "claude update", runs: true };
  const manual = { latest: "0.101.0", command: "sudo port upgrade codex" };
  const listing = (change: Partial<ModelsView["providers"][number]>): ModelsView => ({
    ...VIEW,
    disabled: ["antigravity"],
    problems: [],
    providers: [
      provider("claude-code", "Claude Code", {
        kind: "harness",
        version: "2.1.4",
        update,
        ...change,
      }),
      provider("codex-cli", "Codex", { kind: "harness", version: "0.98.0", update: manual }),
      provider("antigravity", "Antigravity", { kind: "acp", version: "1.0.0", update }),
    ],
  });
  const updates = section(await render(connection, listing({})), "Agent updates");

  expect(updates.textContent).toContain("2.1.4 to 2.2.0");
  expect(updates.textContent).toContain("0.98.0 to 0.101.0. Run the command on");
  expect(updates.textContent).not.toContain("Antigravity");
  expect(buttons(updates)).toEqual(["Update All", "Update Claude Code", "Copy Command"]);

  await press(updates, "Update All");
  expect(sent.filter(({ method }) => method === "models.update_agent")).toEqual([
    { method: "models.update_agent", params: { provider: "claude-code" } },
  ]);

  const message = "Chats are using Claude Code. Finish or stop them, then try again.";
  const failed = section(
    await render(connection, listing({ update: { ...update, state: "failed", message } })),
    "Agent updates",
  );

  expect(failed.querySelector('[role="alert"]')?.textContent).toBe(message);
  expect(buttons(failed)).toContain("Try Again Claude Code");
});

test("an agent that is signed out is listed with where to sign in, and looked for again on return", async () => {
  const { sent, connection } = signInConnection([]);
  const host = await render(connection, {
    ...VIEW,
    providers: [provider("codex-cli", "Codex", { kind: "harness", configured: false, models: [] })],
  });
  const looks = (): number => sent.filter((each) => each.method === "models.refresh").length;

  expect(host.textContent).toContain("Sign in via Codex");
  expect(looks()).toBe(1);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(looks()).toBe(2);
});

test("a connected provider's menu holds its account, one way in to adding another, and Disconnect", async () => {
  const { sent, connection } = signInConnection([]);
  const host = await render(connection, {
    ...VIEW,
    providers: [
      provider("anthropic", "Anthropic", {
        kind: "api",
        sign_in: [
          { method: "oauth", name: "Claude" },
          { method: "api_key", name: "API key" },
        ],
        accounts: [{ id: "max", label: "Claude Pro or Max", method: "oauth", active: true }],
      }),
    ],
  });
  const items = (): readonly HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ];
  const names = (): readonly string[] => items().map((item) => item.textContent.trim());
  const choose = async (name: string): Promise<void> => {
    await act(async () => items()[names().indexOf(name)]?.click());
    await settle();
  };

  await press(host, "Anthropic: Connected");
  expect(names()).toEqual(["Rename Account…", "Add Account", "Disconnect Provider"]);

  await choose("Add Account");
  expect(names()).toEqual(expect.arrayContaining(["Sign In…", "Add API Key…"]));

  await choose("Sign In…");
  expect(sent.find(({ method }) => method === "accounts.login")?.params).toMatchObject({
    provider: "anthropic",
    method: "oauth",
  });
});

test("a provider with one way to sign in adds an account without a submenu", async () => {
  const { connection } = signInConnection([]);
  const host = await render(connection, {
    ...VIEW,
    providers: [
      provider("anthropic", "Anthropic", {
        kind: "api",
        sign_in: [{ method: "api_key", name: "API key" }],
        accounts: [{ id: "work", label: "Work", method: "api_key", active: true }],
      }),
    ],
  });

  await press(host, "Anthropic: Connected");
  const add = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent.trim() === "Add Account…",
  );

  await act(async () => add?.click());
  await settle();
  expect(host.querySelector('input[aria-label="API key"]')).not.toBeNull();
});
