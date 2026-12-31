// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsKind, ModelsProvider, ModelsView } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { composerDrafts } from "../composer/drafts.ts";
import { lastUsed } from "../composer/last-used.ts";
import { ManageProviders } from "../models/picker.tsx";
import { NewChatScreen } from "./new-chat-screen.tsx";
import { fakeBridge } from "../../../test/fake-hosts.ts";
import { settle } from "../../../test/settle.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const TAB = "tab_new";

const FOLDER = "/Users/dev/nyte";

function provider(id: string, name: string, kind: ModelsKind): ModelsProvider {
  return {
    id,
    name,
    kind,
    configured: true,
    sign_in: [],
    accounts: [],
    models: [{ id: `${id}-main`, name: `${name} Main`, context_window: 1000, max_tokens: 100 }],
  };
}

const VIEW: ModelsView = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "anthropic-main" }, thinking: "high" },
  listings: [],
  providers: [
    provider("anthropic", "Anthropic", "api"),
    provider("claude-code", "Claude Code", "harness"),
    provider("codex-cli", "Codex", "harness"),
    provider("antigravity", "Antigravity", "acp"),
    provider("opencode-acp", "OpenCode", "acp"),
  ],
};

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown>;
}

function fakeConnection(calls: Call[], failures: Map<string, string> = new Map()): Connection {
  const never = (signal: AbortSignal | undefined): AsyncIterable<never> => ({
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise((resolve) =>
          signal?.addEventListener("abort", () => resolve({ value: undefined, done: true })),
        ),
    }),
  });
  const stub = {
    state: {
      get: () => ({ kind: "open", server: { name: "Workgyver" } }),
      subscribe: () => () => undefined,
    },
    outbox: {},
    wake: () => undefined,
    close: () => undefined,
    watch: (method: string, _params: unknown, call?: { signal?: AbortSignal }) => {
      if (method === "files.watch") return [{ cursor: "0", root: "/" }];
      if (method === "git.watch") {
        return [{ repository: { root: FOLDER, branch: "main" }, files: [], cursor: "0" }];
      }

      return never(call?.signal);
    },
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const failure = failures.get(method);

      if (failure !== undefined) {
        failures.delete(method);

        return Promise.reject(new Error(failure));
      }

      return Promise.resolve({});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls and watches the new chat screen makes.
  return stub as unknown as Connection;
}

function Host({
  connection,
  view,
  manage,
  folder,
}: {
  readonly connection: Connection;
  readonly view: ModelsView;
  readonly manage?: (() => void) | undefined;
  readonly folder?: string | undefined;
}): ReactElement {
  return (
    <ManageProviders value={manage}>
      <NewChatScreen
        draftId={TAB}
        connection={connection}
        folder={folder}
        workspaces={[]}
        modelsView={view}
        onSelectFolder={() => undefined}
        onPickFolder={() => undefined}
        onCreatedChat={() => undefined}
      />
    </ManageProviders>
  );
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  composerDrafts.forget(`tab:${TAB}`);
  lastUsed.set({ agents: {} });
  document.body.innerHTML = "";
});

async function render(
  calls: Call[],
  failures?: Map<string, string>,
  view: ModelsView = VIEW,
  manage?: () => void,
  folder?: string,
): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <Host
        connection={fakeConnection(calls, failures)}
        view={view}
        manage={manage}
        folder={folder}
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

function row(
  host: HTMLElement,
  label = "Answered By",
): readonly { readonly name: string; readonly pressed: boolean }[] {
  const group = host.querySelector(`[role="group"][aria-label="${label}"]`);

  if (group === null) throw new Error(`no ${label} group`);

  return [...group.querySelectorAll("button")].map((button) => ({
    name: button.textContent.trim(),
    pressed: button.getAttribute("aria-pressed") === "true",
  }));
}

async function press(host: HTMLElement, name: string): Promise<void> {
  const button = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent.trim() === name,
  );

  if (button === undefined) throw new Error(`no button ${name}`);
  await act(async () => button.click());
  await settle();
}

async function type(host: HTMLElement, text: string): Promise<void> {
  const paragraph = host.querySelector('form[data-composer-frame="new-chat"] p');

  if (paragraph === null) throw new Error("no composer paragraph");
  await act(async () => {
    paragraph.textContent = text;
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function send(host: HTMLElement, text: string): Promise<void> {
  await type(host, text);
  const submit = host.querySelector<HTMLButtonElement>('[data-testid="send-button"]');

  if (submit === null) throw new Error("no send button");
  await act(async () => submit.click());
  await settle();
}

async function openSwitches(): Promise<HTMLElement[]> {
  const plus = document.querySelector<HTMLButtonElement>(
    'button[aria-label="Harnesses and Agents"]',
  );

  if (plus === null) throw new Error("no Harnesses and Agents button");
  await act(async () => plus.click());
  await settle();

  return [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];
}

function created(calls: readonly Call[]): Record<string, unknown> | undefined {
  return calls.find((call) => call.method === "chats.create")?.params;
}

test("this machine is picked first, and starts a chat that may use every tool", async () => {
  const calls: Call[] = [];
  const host = await render(calls);

  expect(row(host).filter((entry) => entry.pressed)).toEqual([
    { name: "Workgyver", pressed: true },
  ]);
  await send(host, "make it");

  expect(created(calls)).not.toHaveProperty("tools");
});

test("every harness and agent switched on is in the row, each kind in its own group", async () => {
  const host = await render([], undefined, { ...VIEW, disabled: ["codex-cli"] });

  expect(row(host).map((entry) => entry.name)).toEqual([
    "Workgyver",
    "Claude Code",
    "Antigravity",
    "OpenCode",
  ]);
  expect(row(host, "Harnesses").map((entry) => entry.name)).toEqual(["Claude Code"]);
  expect(row(host, "Agents").map((entry) => entry.name)).toEqual(["Antigravity", "OpenCode"]);
});

test("the plus menu switches harnesses and agents on and off on the server", async () => {
  const calls: Call[] = [];
  await render(calls, undefined, { ...VIEW, disabled: ["codex-cli"] });

  const switches = await openSwitches();

  expect(
    switches.map((item) => [item.textContent.trim(), item.getAttribute("aria-checked")]),
  ).toEqual([
    ["Claude Code", "true"],
    ["Codex", "false"],
    ["Antigravity", "true"],
    ["OpenCode", "true"],
  ]);

  const flip = async (name: string): Promise<void> => {
    const item = switches.find((candidate) => candidate.textContent.trim() === name);

    if (item === undefined) throw new Error(`no ${name} switch`);
    await act(async () => item.click());
    await settle();
  };

  await flip("Codex");
  await flip("OpenCode");

  expect(
    calls.filter((call) => call.method === "models.set_enabled").map((call) => call.params),
  ).toEqual([
    { provider: "codex-cli", enabled: true },
    { provider: "opencode-acp", enabled: false },
  ]);
});

test("an ACP agent picked in the row answers with its own tools", async () => {
  const calls: Call[] = [];
  const host = await render(calls);

  await press(host, "OpenCode");
  expect(row(host, "Agents")).toEqual([
    { name: "Antigravity", pressed: false },
    { name: "OpenCode", pressed: true },
  ]);
  await send(host, "make it");

  expect(created(calls)).toMatchObject({
    model: { provider: "opencode-acp", id: "opencode-acp-main" },
  });
  expect(created(calls)).not.toHaveProperty("tools");
});

test("when the server's default is a switched-off harness's model, this machine answers with an API model", async () => {
  const calls: Call[] = [];
  const host = await render(calls, undefined, {
    ...VIEW,
    disabled: ["claude-code"],
    default: { model: { provider: "claude-code", id: "claude-code-main" } },
  });

  expect(row(host).filter((entry) => entry.pressed)).toEqual([
    { name: "Workgyver", pressed: true },
  ]);
  await send(host, "make it");

  expect(created(calls)).toMatchObject({ model: { provider: "anthropic", id: "anthropic-main" } });
});

test("when the server's default is an agent's model, it answers until this machine is picked, which sends an API model", async () => {
  const calls: Call[] = [];
  const host = await render(calls, undefined, {
    ...VIEW,
    default: { model: { provider: "antigravity", id: "antigravity-main" } },
  });

  expect(row(host).filter((entry) => entry.pressed)).toEqual([
    { name: "Antigravity", pressed: true },
  ]);

  await press(host, "Workgyver");
  expect(row(host).filter((entry) => entry.pressed)).toEqual([
    { name: "Workgyver", pressed: true },
  ]);
  await send(host, "what does this do?");

  expect(created(calls)).toMatchObject({ model: { provider: "anthropic", id: "anthropic-main" } });
  expect(created(calls)).not.toHaveProperty("tools");
});

test("with no harness or agent switched on, the row keeps only the plus menu, and this machine answers", async () => {
  const calls: Call[] = [];
  const host = await render(calls, undefined, {
    ...VIEW,
    disabled: ["claude-code", "codex-cli", "antigravity", "opencode-acp"],
  });

  expect(host.querySelector('[role="group"][aria-label="Answered By"]')).toBeNull();
  expect(host.querySelector('button[aria-label="Harnesses and Agents"]')).not.toBeNull();
  await send(host, "make it");

  expect(created(calls)).toMatchObject({ model: { provider: "anthropic", id: "anthropic-main" } });
  expect(created(calls)).not.toHaveProperty("tools");
});

test("with no model provider added, this machine is picked, offers Add Provider and can't send, and the harness answers again once picked", async () => {
  const calls: Call[] = [];
  const opened: string[] = [];
  const host = await render(
    calls,
    undefined,
    {
      ...VIEW,
      default: { model: { provider: "claude-code", id: "claude-code-main" } },
      providers: [
        { ...provider("anthropic", "Anthropic", "api"), configured: false, models: [] },
        provider("claude-code", "Claude Code", "harness"),
      ],
    },
    () => opened.push("providers"),
  );

  expect(row(host).filter((entry) => entry.pressed)).toEqual([
    { name: "Claude Code", pressed: true },
  ]);

  await press(host, "Workgyver");

  expect(opened).toEqual([]);
  expect(row(host).filter((entry) => entry.pressed)).toEqual([
    { name: "Workgyver", pressed: true },
  ]);
  expect(
    [...host.querySelectorAll("button")].some(
      (button) => button.textContent.trim() === "Add Provider",
    ),
  ).toBe(true);

  await send(host, "fix the build");

  expect(created(calls)).toBeUndefined();
  expect(host.querySelector('[data-testid="send-button"]')?.getAttribute("title")).toBe(
    "Add a model provider first",
  );

  await press(host, "Claude Code");
  await send(host, "fix the build");

  expect(created(calls)).toMatchObject({
    model: { provider: "claude-code", id: "claude-code-main" },
  });
  expect(created(calls)).not.toHaveProperty("tools");
});

test("with nothing to answer, the model menu's place offers Add Provider", async () => {
  const opened: string[] = [];
  const host = await render(
    [],
    undefined,
    {
      ...VIEW,
      default: {},
      providers: [{ ...provider("anthropic", "Anthropic", "api"), configured: false, models: [] }],
    },
    () => opened.push("providers"),
  );

  expect(host.querySelector('[role="group"][aria-label="Answered By"]')).toBeNull();

  await press(host, "Add Provider");

  expect(opened).toEqual(["providers"]);
});

test("a failed first send says why under the card and sends the same message again", async () => {
  const calls: Call[] = [];
  const host = await render(calls, new Map([["chats.create", "The server is offline."]]));

  await send(host, "make it");
  const alert = host.querySelector('[role="alert"]');

  expect(alert?.textContent).toBe("Couldn’t start the chat.The server is offline.");

  await press(host, "Try Again");

  const sent = calls.filter((call) => call.method === "chats.send");

  expect(calls.filter((call) => call.method === "chats.create")).toHaveLength(2);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.params).toMatchObject({ text: "make it" });
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

function remembered(calls: readonly Call[]): Record<string, unknown> | undefined {
  return calls.findLast((call) => call.method === "models.set_default")?.params;
}

test("starting a chat makes its model the one the next New Chat starts on", async () => {
  const calls: Call[] = [];
  const picked = {
    model: { provider: "anthropic", id: "anthropic-5.6" },
    thinking: "low",
  } as const;
  composerDrafts.choose(`tab:${TAB}`, picked);
  const host = await render(calls);

  expect(remembered(calls)).toBeUndefined();
  await send(host, "make it");

  expect(created(calls)).toMatchObject(picked);
  expect(remembered(calls)).toEqual(picked);
});

test("a chat that couldn't start leaves what the next New Chat starts on alone", async () => {
  const calls: Call[] = [];
  const host = await render(calls, new Map([["chats.create", "The server is offline."]]));

  await send(host, "make it");

  expect(remembered(calls)).toBeUndefined();
});

test("New Chat opens on the harness used last, and this machine goes back to Nyte's last model", async () => {
  lastUsed.set({
    nyte: { model: { provider: "openai", id: "openai-main" }, thinking: "low" },
    agents: {},
  });
  const calls: Call[] = [];
  const host = await render(calls, undefined, {
    ...VIEW,
    default: { model: { provider: "claude-code", id: "claude-code-main" } },
    providers: [...VIEW.providers, provider("openai", "OpenAI", "api")],
  });

  expect(row(host).filter((entry) => entry.pressed)).toEqual([
    { name: "Claude Code", pressed: true },
  ]);
  await press(host, "Workgyver");
  await send(host, "make it");

  expect(created(calls)).toMatchObject({
    model: { provider: "openai", id: "openai-main" },
    thinking: "low",
  });
});

test("a model that can't be starred says so", async () => {
  const told = vi.spyOn(toast, "add");
  const host = await render([], new Map([["models.set_listing", "The server is offline."]]));

  act(() => host.querySelector<HTMLElement>('button[aria-description^="Model:"]')?.click());
  await settle();
  act(() => document.querySelector<HTMLElement>("[data-row-edit]")?.click());
  await settle();
  act(() =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((item) => item.textContent === "Star")
      ?.click(),
  );
  await settle();

  expect(told.mock.calls.at(-1)?.[0]).toMatchObject({ title: "Couldn’t star the model." });
});

test("a typed draft keeps its model and answerer when another chat uses others", async () => {
  const calls: Call[] = [];
  const host = await render(calls);
  await type(host, "what does");

  expect(composerDrafts.start(`tab:${TAB}`)).toMatchObject({
    answers: "code",
    model: { provider: "anthropic", id: "anthropic-main" },
    thinking: "high",
  });
});

test("a chat picked to start in a new worktree asks the server for one from the branch picked", async () => {
  const calls: Call[] = [];
  composerDrafts.choose(`tab:${TAB}`, { worktree: { from: "release" } });
  const host = await render(calls, undefined, VIEW, undefined, FOLDER);

  await send(host, "fix it on a branch of its own");

  expect(created(calls)).toMatchObject({ folder: FOLDER, worktree: { from: "release" } });
});

test("a chat on another host starts in the worktree this machine's changes were opened in, once however often it is sent", async () => {
  const calls: Call[] = [];
  const brought: unknown[] = [];

  window.nyteHosts = fakeBridge([], {
    current: { id: "air", name: "Air" },
    bring: (input) => {
      brought.push(input);

      return Promise.resolve({ folder: "/worktrees/chat/nyte", left: [] });
    },
  });
  mounted.push(() => delete window.nyteHosts);
  composerDrafts.choose(`tab:${TAB}`, { worktree: { bring: "/Users/me/nyte" } });
  const host = await render(
    calls,
    new Map([["chats.create", "the server went away"]]),
    VIEW,
    undefined,
    FOLDER,
  );

  await send(host, "make change A");
  await press(host, "Try Again");

  const creates = calls.filter(({ method }) => method === "chats.create");

  expect(creates).toHaveLength(2);
  for (const { params } of creates) {
    expect(params).toMatchObject({ folder: "/worktrees/chat/nyte" });
    expect(params).not.toHaveProperty("worktree");
  }
  expect(brought).toEqual([{ chat: creates[0]?.params["id"], from: "/Users/me/nyte", to: FOLDER }]);
});
