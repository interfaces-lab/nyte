// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import type { ExtensionsMCPView, SettingsSetting } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { SIGNED_OUT_PROVIDERS } from "../../../test/providers.ts";
import { settle } from "../../../test/settle.ts";
import { SettingsApp, settingsPage } from "./settings-app.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const OPEN = { kind: "open", fit: "fits" } as const;

function declared(change: Record<string, unknown>): SettingsSetting {
  return { id: "", title: "", type: "switch", source: "server", ...change };
}

const BEFORE_PAGES: readonly SettingsSetting[] = [
  declared({
    id: "notifications.enabled",
    title: "Show notifications",
    section: "Notifications",
    value: true,
  }),
  declared({
    id: "notifications.waiting",
    title: "Needs you",
    section: "Notifications",
    value: true,
  }),
  declared({ id: "notifications.failed", title: "Failed", section: "Notifications", value: false }),
  declared({ id: "notifications.done", title: "Done", section: "Notifications", value: true }),
  declared({
    id: "notifications.dock",
    title: "Badge and bounce the Dock icon",
    section: "Notifications",
  }),
  declared({
    id: "storage.snapshot_days",
    title: "Keep run snapshots for (days)",
    type: "integer",
    section: "Storage",
    value: 30,
  }),
  declared({ id: "server.telemetry", title: "Share crash reports", section: "Diagnostics" }),
];

const WITH_PAGES: readonly SettingsSetting[] = [
  declared({
    id: "notifications.when",
    title: "Notify when a chat",
    type: "multiple",
    page: "notifications",
    choices: [
      { value: "waiting", title: "Needs you" },
      { value: "failed", title: "Fails" },
      { value: "done", title: "Finishes" },
    ],
    value: ["waiting", "failed"],
  }),
  declared({
    id: "agents.inline_ui",
    title: "Custom blocks in chat",
    page: "chats",
  }),
  declared({ id: "server.telemetry", title: "Share crash reports", page: "general" }),
];

interface Fake {
  readonly connection: Connection;
  readonly sets: unknown[];
  readonly called: string[];
}

function fakeConnection(
  settings: readonly SettingsSetting[] = BEFORE_PAGES,
  {
    state = OPEN,
    read = state.kind === "open",
    set = () => Promise.resolve({}),
    usage = () => new Promise(() => undefined),
    servers = [],
  }: {
    readonly state?: Partial<ConnectionState>;
    readonly read?: boolean;
    readonly set?: () => Promise<unknown>;
    readonly usage?: () => Promise<unknown>;
    readonly servers?: readonly ExtensionsMCPView[];
  } = {},
): Fake {
  const sets: unknown[] = [];
  const called: string[] = [];
  const answers: Readonly<Record<string, unknown>> = read
    ? {
        "mcp.watch": { servers },
        "settings.watch": { settings, sections: [{ title: "Notifications", icon: "bell" }] },
        "models.watch": {
          connected: true,
          disabled: [],
          default: {},
          listings: [],
          providers: SIGNED_OUT_PROVIDERS,
        },
      }
    : {};
  const stub = {
    state: { get: () => state, subscribe: () => () => undefined },
    supports: () => true,
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      if (Object.hasOwn(answers, method)) yield answers[method];
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: (method: string, params: unknown) => {
      called.push(method);
      if (method === "usage.list") return usage();
      if (method === "settings.set") {
        sets.push(params);

        return set();
      }

      return new Promise(() => undefined);
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the state and watches the Settings window makes.
    connection: stub as unknown as Connection,
    sets,
    called,
  };
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  localStorage.clear();
});

async function render(connection: Connection = fakeConnection().connection): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() => root.render(<SettingsApp connection={connection} />));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  return host;
}

function groups(host: HTMLElement): string[][] {
  return [...host.querySelectorAll("nav [data-nav-group]")].map((group) =>
    [...group.querySelectorAll("button")].map((node) => node.textContent),
  );
}

async function open(host: HTMLElement, title: string): Promise<void> {
  const button = [...host.querySelectorAll("nav button")].find((node) =>
    node.textContent.startsWith(title),
  );

  await act(async () => button?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

test("the sidebar has the Nyte Server entry with its status, then pages in three groups and no headings", async () => {
  settingsPage.set("editor");
  const host = await render(fakeConnection(WITH_PAGES).connection);

  expect(groups(host)).toEqual([
    ["Nyte ServerRunning"],
    ["General", "Appearance", "Editor", "Frontend"],
    ["Chats", "Models", "Notifications"],
    ["Usage"],
    ["MCP Servers", "Skills"],
  ]);
  expect(host.querySelector('[aria-label="Search Settings"]')).not.toBeNull();
});

test("MCP Servers and Skills open as pages, and a server that needs attention marks its row", async () => {
  settingsPage.set("mcp");
  const signedOut: ExtensionsMCPView = {
    name: "linear",
    url: "https://mcp.linear.app/mcp",
    state: "needs_sign_in",
    tools: [],
  };
  const host = await render(fakeConnection(WITH_PAGES, { servers: [signedOut] }).connection);

  expect(groups(host).at(-1)).toEqual(["MCP Servers, needs attention", "Skills"]);
  expect(host.querySelector("h1")?.textContent).toBe("MCP Servers");
  expect(host.querySelector("main")?.textContent).toContain(
    "Tools that agents can call in every chat on this server.",
  );
  expect(host.querySelector("main")?.textContent).toContain("Sign In… to linear");

  await open(host, "Skills");
  expect(host.querySelector("h1")?.textContent).toBe("Skills");
  expect(settingsPage.get()).toBe("skills");
  expect(host.querySelector("main")?.textContent).toContain(
    "Instructions an agent loads when a task calls for them.",
  );
  expect(host.querySelector('main [aria-label="Folder"]')?.textContent).toBe("No Folder");
});

test("a server from before pages places its settings by section, and an unknown section makes Extensions", async () => {
  settingsPage.set("page:Notifications");
  const host = await render();

  expect(groups(host).at(-1)).toEqual(["MCP Servers", "Skills", "Extensions"]);
  expect(host.querySelector("h1")?.textContent).toBe("Notifications");
  expect(host.textContent).toContain("Notify When");
  expect(host.textContent).not.toContain("Show notifications");
  expect(host.textContent).toContain("Badge and bounce the Dock icon");

  await open(host, "Extensions");
  expect(host.textContent).toContain("Diagnostics");
  expect(host.textContent).toContain("Share crash reports");
  expect(settingsPage.get()).toBe("extensions");

  await open(host, "Nyte Server");
  expect(host.querySelector("h1")?.textContent).toBe("Nyte Server");
  expect(host.textContent).toContain("Keep run snapshots");
  expect(host.textContent).not.toContain("Keep run snapshots for (days)");
});

function row(host: HTMLElement, name: string): HTMLElement | undefined {
  return [...host.querySelectorAll<HTMLElement>("[data-settings-row]")].find(
    (node) => node.textContent === name,
  );
}

function checked(host: HTMLElement, name: string): string | null | undefined {
  return row(host, name)?.querySelector('[role="switch"]')?.getAttribute("aria-checked");
}

async function flip(host: HTMLElement, name: string): Promise<void> {
  await act(async () => row(host, name)?.querySelector("label")?.click());
}

test("Notify me when a chat writes the four switches to a server from before notifications.when", async () => {
  settingsPage.set("notifications");
  const fake = fakeConnection();
  const host = await render(fake.connection);

  expect(checked(host, "Chat needs attention")).toBe("true");
  expect(checked(host, "Chat fails")).toBe("false");
  expect(checked(host, "Chat finishes")).toBe("true");

  await flip(host, "Chat fails");

  expect(fake.sets).toEqual([
    { id: "notifications.waiting", value: true },
    { id: "notifications.failed", value: true },
    { id: "notifications.done", value: true },
    { id: "notifications.enabled", value: true },
  ]);
});

test("Notify me when a chat writes notifications.when, and settings with a page land on it", async () => {
  settingsPage.set("notifications");
  const fake = fakeConnection(WITH_PAGES);
  const host = await render(fake.connection);

  expect(checked(host, "Chat fails")).toBe("true");
  await flip(host, "Chat fails");
  expect(fake.sets).toEqual([{ id: "notifications.when", value: ["waiting"] }]);

  await open(host, "Chats");
  expect(host.textContent).toContain("Custom blocks in chat");

  await open(host, "General");
  expect(host.textContent).toContain("Share crash reports");
  expect(groups(host).flat()).not.toContain("Extensions");
});

test("a page an earlier Settings kept opens where its settings went", async () => {
  settingsPage.set("providers");
  const host = await render(fakeConnection(WITH_PAGES).connection);

  expect(host.querySelector("h1")?.textContent).toBe("Models");
  expect(host.querySelector('nav [aria-current="page"]')?.textContent).toBe("Models");
});

test("a switch shows what was picked at once, a second one adds to it, and a failure puts it back", async () => {
  settingsPage.set("notifications");
  const answer = Promise.withResolvers<unknown>();
  const fake = fakeConnection(WITH_PAGES, { set: () => answer.promise });
  const host = await render(fake.connection);

  await flip(host, "Chat finishes");
  await flip(host, "Chat fails");
  expect(checked(host, "Chat finishes")).toBe("true");
  expect(checked(host, "Chat fails")).toBe("false");
  expect(fake.sets).toEqual([{ id: "notifications.when", value: ["waiting", "failed", "done"] }]);

  await act(async () => answer.resolve({}));
  await settle();
  expect(fake.sets.at(-1)).toEqual({ id: "notifications.when", value: ["waiting", "done"] });

  const refused = fakeConnection(WITH_PAGES, { set: () => Promise.reject(new Error("No.")) });
  const other = await render(refused.connection);

  await flip(other, "Chat fails");
  await settle();
  expect(checked(other, "Chat fails")).toBe("true");
});

test("the Usage page opens with figures read before it was asked for, and reads nothing itself", async () => {
  settingsPage.set("editor");
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
  const chat = "chat_00000001-0000-4000-8000-000000000000";
  const usage = {
    first: day,
    chats: [{ id: chat, title: "Fix the flaky test" }],
    entries: [
      {
        day,
        chat,
        model: { provider: "anthropic", id: "opus" },
        usage: { input: 1200, output: 300, cost: 4.2 },
      },
    ],
  };
  const fake = fakeConnection(WITH_PAGES, { usage: () => Promise.resolve(usage) });
  const host = await render(fake.connection);
  const reads = (): number => fake.called.filter((method) => method === "usage.list").length;

  expect(reads()).toBe(1);
  await open(host, "Usage");
  expect(host.querySelector("h1")?.textContent).toBe("Usage");
  expect(host.textContent).toContain("$4.20");
  expect(reads()).toBe(1);
});

const STOPPED = { kind: "away", reason: "", since: 0, unstable: false } as const;

test("a page the server fills says when the server can't be reached, and leads to its page", async () => {
  settingsPage.set("notifications");
  const host = await render(fakeConnection(BEFORE_PAGES, { state: STOPPED }).connection);

  for (const page of ["Chats", "Notifications", "Models", "Usage"]) {
    await open(host, page);
    expect(host.querySelector("h1")?.textContent).toBe(page);
    expect(host.querySelector("main")?.textContent).toContain("Can’t reach Nyte Server");
  }

  const lead = [...host.querySelectorAll("main button")].find(
    (node) => node.textContent === "Open Nyte Server",
  );

  await act(async () => lead?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(host.querySelector("h1")?.textContent).toBe("Nyte Server");
});

test("a stopped server's page leaves out the settings the server declares", async () => {
  settingsPage.set("server");
  const declares = [
    declared({ id: "code.after_runs", title: "Check code after runs", page: "server" }),
  ];

  expect((await render(fakeConnection(declares).connection)).textContent).toContain(
    "Check code after runs",
  );
  expect(
    (await render(fakeConnection(declares, { state: STOPPED, read: true }).connection)).textContent,
  ).not.toContain("Check code after runs");
});

const SEARCH: readonly SettingsSetting[] = [
  declared({
    id: "web.search.provider",
    title: "Web search",
    type: "choice",
    page: "models",
    choices: [{ value: "exa", title: "Exa" }],
    value: "exa",
  }),
  declared({ id: "web.search.key.exa", title: "Exa API key", type: "secret", page: "models" }),
];

test("a search key that isn't saved stays in its dialog, with the reason", async () => {
  settingsPage.set("models");
  let taken = false;
  const fake = fakeConnection(SEARCH, {
    set: () => (taken ? Promise.resolve({}) : Promise.reject(new Error("The server is away."))),
  });
  const host = await render(fake.connection);
  const press = async (label: string): Promise<void> => {
    const button = [...document.querySelectorAll("button")].find(
      (node) => node.textContent === label,
    );

    await act(async () => button?.click());
    await settle();
  };
  const field = (): HTMLInputElement | null =>
    document.querySelector('input[aria-label="Exa API key"]');

  expect(host.textContent).toContain("Exa");
  await press("Add Key…");
  await act(async () => {
    const input = field();

    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "key");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Save");
  expect(field()?.value).toBe("key");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("The server is away.");

  taken = true;
  await press("Save");
  expect(field()).toBeNull();
});
