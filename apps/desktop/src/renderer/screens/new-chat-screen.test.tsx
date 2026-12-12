// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsProvider, ModelsView, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { composerDrafts } from "../composer/drafts.ts";
import { pinnedHarnesses, READING_TOOLS } from "../composer/harness.ts";
import { NewChatScreen } from "./new-chat-screen.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const TAB = "tab_new";

function provider(id: string, name: string, agent: boolean): ModelsProvider {
  return {
    id,
    name,
    agent: agent ? true : undefined,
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
    provider("anthropic", "Anthropic", false),
    provider("claude-code", "Claude Code", true),
    provider("openai-codex", "Codex", true),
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

function Host({ connection }: { readonly connection: Connection }): ReactElement {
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
      modelsView={VIEW}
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
  pinnedHarnesses.set(["claude-code"]);
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  composerDrafts.forget(`tab:${TAB}`);
  pinnedHarnesses.set([]);
  document.body.innerHTML = "";
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(calls: Call[], failures?: Map<string, string>): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(<Host connection={fakeConnection(calls, failures)} />));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();

  return host;
}

function row(host: HTMLElement): readonly { readonly name: string; readonly pressed: boolean }[] {
  const group = host.querySelector('[role="group"][aria-label="Answered By"]');

  if (group === null) throw new Error("no Answered By group");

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

  const more = host.querySelector<HTMLButtonElement>('button[aria-label="More Harnesses"]');

  if (more === null) throw new Error("no More Harnesses");
  await act(async () => more.click());
  await settle();
  const codex = [...document.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent.trim() === "Codex",
  );

  if (!(codex instanceof HTMLElement)) throw new Error("no Codex in More Harnesses");
  await act(async () => codex.click());
  await settle();

  expect(row(host).map((entry) => entry.name)).toEqual(["Chat", "Code", "Claude Code", "Codex"]);
  expect(row(host).find((entry) => entry.name === "Codex")?.pressed).toBe(true);

  await press(host, "Code");
  expect(row(host).map((entry) => entry.name)).toEqual(["Chat", "Code", "Claude Code"]);
  await send(host, "make it");

  expect(created(calls)).toMatchObject({ model: { provider: "anthropic", id: "anthropic-main" } });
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
