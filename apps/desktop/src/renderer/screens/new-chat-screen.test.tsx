// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ModelsKind,
  ModelsProvider,
  ModelsView,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { composerDrafts } from "../composer/drafts.ts";
import { pinnedAnswerers, READING_TOOLS } from "../composer/harness.ts";
import { NewChatScreen } from "./new-chat-screen.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const TAB = "tab_new";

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
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    outbox: {},
    wake: () => undefined,
    close: () => undefined,
    watch: (_method: string, _params: unknown, call?: { signal?: AbortSignal }) =>
      never(call?.signal),
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const failure = failures.get(method);

      if (failure !== undefined) {
        failures.delete(method);

        return Promise.reject(new Error(failure));
      }

      return Promise.resolve(method === "files.list" ? { root: "/", files: [] } : {});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls and watches the new chat screen makes.
  return stub as unknown as Connection;
}

function Host({
  connection,
  view,
}: {
  readonly connection: Connection;
  readonly view: ModelsView;
}): ReactElement {
  const [model, setModel] = useState<StoreModel>();
  const [thinking, setThinking] = useState<StoreThinking>();
  const choose = (next: StoreModel, level: StoreThinking): void => {
    setModel(next);
    setThinking(level);
  };

  return (
    <NewChatScreen
      draftId={TAB}
      connection={connection}
      folder={undefined}
      workspaces={[]}
      modelsView={view}
      model={model}
      thinking={thinking}
      onSelectFolder={() => undefined}
      onPickFolder={() => undefined}
      onSelectModel={choose}
      onDraftModel={choose}
      onCreatedChat={() => undefined}
    />
  );
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
  pinnedAnswerers.set(["claude-code"]);
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  composerDrafts.forget(`tab:${TAB}`);
  pinnedAnswerers.set([]);
  document.body.innerHTML = "";
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(
  calls: Call[],
  failures?: Map<string, string>,
  view: ModelsView = VIEW,
): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(<Host connection={fakeConnection(calls, failures)} view={view} />));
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

async function send(host: HTMLElement, text: string): Promise<void> {
  const paragraph = host.querySelector('form[data-composer-frame="new-chat"] p');

  if (paragraph === null) throw new Error("no composer paragraph");
  await act(async () => {
    paragraph.textContent = text;
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  const submit = host.querySelector<HTMLButtonElement>('[data-testid="send-button"]');

  if (submit === null) throw new Error("no send button");
  await act(async () => submit.click());
  await settle();
}

async function openMore(host: HTMLElement): Promise<void> {
  const more = host.querySelector<HTMLButtonElement>(
    'button[aria-label="More Harnesses and Agents"]',
  );

  if (more === null) throw new Error("no More Harnesses and Agents");
  await act(async () => more.click());
  await settle();
}

async function pickFromMore(host: HTMLElement, name: string): Promise<void> {
  await openMore(host);
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (candidate) => candidate.textContent.trim() === name,
  );

  if (!(item instanceof HTMLElement)) throw new Error(`no ${name} in More Harnesses and Agents`);
  await act(async () => item.click());
  await settle();
}

function created(calls: readonly Call[]): Record<string, unknown> | undefined {
  return calls.find((call) => call.method === "chats.create")?.params;
}

test("Chat starts a chat that may use only the tools that read", async () => {
  const calls: Call[] = [];
  const host = await render(calls);

  await press(host, "Chat");
  expect(row(host).find((entry) => entry.name === "Chat")?.pressed).toBe(true);
  await send(host, "what does this do?");

  expect(created(calls)).toMatchObject({ tools: [...READING_TOOLS] });
});

test("Code starts a chat that may use every tool", async () => {
  const calls: Call[] = [];
  const host = await render(calls);

  expect(row(host)).toEqual([
    { name: "Chat", pressed: false },
    { name: "Code", pressed: true },
    { name: "Claude Code", pressed: false },
  ]);
  await send(host, "make it");

  expect(created(calls)).not.toHaveProperty("tools");
});

test("a harness picked from more shows until something else is picked", async () => {
  const calls: Call[] = [];
  const host = await render(calls);

  await press(host, "Claude Code");
  expect(row(host).find((entry) => entry.name === "Claude Code")?.pressed).toBe(true);

  await pickFromMore(host, "Codex");

  expect(row(host).map((entry) => entry.name)).toEqual(["Chat", "Code", "Claude Code", "Codex"]);
  expect(row(host).find((entry) => entry.name === "Codex")?.pressed).toBe(true);

  await press(host, "Code");
  expect(row(host).map((entry) => entry.name)).toEqual(["Chat", "Code", "Claude Code"]);
  await send(host, "make it");

  expect(created(calls)).toMatchObject({ model: { provider: "anthropic", id: "anthropic-main" } });
});

test("the ACP agents have a group of their own in the row, apart from the harnesses", async () => {
  pinnedAnswerers.set(["claude-code", "antigravity"]);
  const host = await render([]);

  expect(row(host, "Harnesses")).toEqual([{ name: "Claude Code", pressed: false }]);
  expect(row(host, "Agents")).toEqual([{ name: "Antigravity", pressed: false }]);
  expect(row(host).map((entry) => entry.name)).toEqual([
    "Chat",
    "Code",
    "Claude Code",
    "Antigravity",
  ]);

  await press(host, "Antigravity");
  expect(row(host, "Agents")).toEqual([{ name: "Antigravity", pressed: true }]);
  expect(row(host, "Harnesses")).toEqual([{ name: "Claude Code", pressed: false }]);
});

test("more lists the harnesses and the ACP agents under their own labels", async () => {
  const host = await render([]);

  await openMore(host);
  const sections = [...document.querySelectorAll('[role="menu"] [role="group"]')].map((group) => ({
    label: group.querySelector('[data-slot="menu-group-label"]')?.textContent,
    named: document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent,
    items: [...group.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim()),
  }));

  expect(sections).toEqual([
    { label: "Harnesses", named: "Harnesses", items: ["Claude Code", "Codex"] },
    { label: "Agents", named: "Agents", items: ["Antigravity", "OpenCode"] },
  ]);
});

test("an ACP agent picked from more joins the agents' group and answers with its own tools", async () => {
  const calls: Call[] = [];
  const host = await render(calls);

  await press(host, "Chat");
  await pickFromMore(host, "OpenCode");

  expect(row(host, "Agents")).toEqual([{ name: "OpenCode", pressed: true }]);
  expect(row(host, "Harnesses")).toEqual([{ name: "Claude Code", pressed: false }]);
  await send(host, "make it");

  expect(created(calls)).toMatchObject({
    model: { provider: "opencode-acp", id: "opencode-acp-main" },
  });
  expect(created(calls)).not.toHaveProperty("tools");
});

test("a harness never gets Chat's reading tools, even when Chat was picked before it", async () => {
  const calls: Call[] = [];
  const host = await render(calls);

  await press(host, "Chat");
  await press(host, "Claude Code");
  await send(host, "make it");

  expect(created(calls)).toMatchObject({
    model: { provider: "claude-code", id: "claude-code-main" },
  });
  expect(created(calls)).not.toHaveProperty("tools");
});

test.each([
  { name: "an ACP agent's", provider: "antigravity", shown: "Antigravity" },
  { name: "a harness's", provider: "codex-cli", shown: "Codex" },
])(
  "when the server's default is $name model, it answers until Chat is picked, and Chat sends an API model",
  async ({ provider: id, shown }) => {
    const calls: Call[] = [];
    const host = await render(calls, undefined, {
      ...VIEW,
      default: { model: { provider: id, id: `${id}-main` } },
    });

    expect(row(host).filter((entry) => entry.pressed)).toEqual([{ name: shown, pressed: true }]);

    await press(host, "Chat");
    expect(row(host).filter((entry) => entry.pressed)).toEqual([{ name: "Chat", pressed: true }]);
    await send(host, "what does this do?");

    expect(created(calls)).toMatchObject({
      model: { provider: "anthropic", id: "anthropic-main" },
      tools: [...READING_TOOLS],
    });
  },
);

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
