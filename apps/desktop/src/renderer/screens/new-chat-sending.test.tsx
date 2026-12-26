// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { composerDrafts } from "../composer/drafts.ts";
import { NewChatScreen } from "./new-chat-screen.tsx";
import { settle } from "../../../test/settle.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const TAB = "tab_typed";

const VIEW: ModelsView = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "anthropic-main" }, thinking: "high" },
  listings: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      kind: "api",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [{ id: "anthropic-main", name: "Main", context_window: 1000, max_tokens: 100 }],
    },
  ],
};

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown>;
}

function fakeConnection(calls: Call[], creates: PromiseWithResolvers<object>[]): Connection {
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
    watch: (_method: string, _params: unknown, call?: { signal?: AbortSignal }) =>
      never(call?.signal),
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });

      if (method === "chats.send" && refusals.length > 0) {
        return Promise.reject(new Error(refusals.shift()));
      }

      if (method !== "chats.create") return Promise.resolve({});
      const create = Promise.withResolvers<object>();
      creates.push(create);

      return create.promise;
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls and watches the new chat screen makes.
  return stub as unknown as Connection;
}

const refusals: string[] = [];

const mounted: (() => void)[] = [];
const created: string[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  composerDrafts.forget(`tab:${TAB}`);
  for (const chat of created.splice(0)) composerDrafts.forget(`chat:${chat}`);
  document.body.innerHTML = "";
});

async function type(host: HTMLElement, text: string): Promise<void> {
  const paragraph = host.querySelector('form[data-composer-frame="new-chat"] p');

  if (paragraph === null) throw new Error("no composer paragraph");
  await act(async () => {
    paragraph.textContent = text;
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function render(
  calls: Call[],
  creates: PromiseWithResolvers<object>[],
): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <NewChatScreen
        draftId={TAB}
        connection={fakeConnection(calls, creates)}
        folder={undefined}
        workspaces={[]}
        modelsView={VIEW}
        onSelectFolder={() => undefined}
        onPickFolder={() => undefined}
        onCreatedChat={(chat) => created.push(chat)}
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

async function pressEnter(host: HTMLElement): Promise<void> {
  const field = host.querySelector('form[data-composer-frame="new-chat"] [contenteditable="true"]');

  if (field === null) throw new Error("no composer field");
  await act(async () => {
    field.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
  });
  await settle();
}

async function clickSend(host: HTMLElement): Promise<void> {
  const submit = host.querySelector<HTMLButtonElement>('[data-testid="send-button"]');

  if (submit === null) throw new Error("no send button");
  await act(async () => submit.click());
  await settle();
}

async function tryAgain(host: HTMLElement): Promise<void> {
  const button = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent.trim() === "Try Again",
  );

  if (button === undefined) throw new Error("no Try Again button");
  await act(async () => button.click());
  await settle();
}

async function answer(create: PromiseWithResolvers<object> | undefined, failure?: string) {
  if (create === undefined) throw new Error("no chats.create to answer");
  await act(async () =>
    failure === undefined ? create.resolve({}) : create.reject(new Error(failure)),
  );
  await settle();
}

const count = (calls: readonly Call[], method: string): number =>
  calls.filter((call) => call.method === method).length;

test("what is typed while a New Chat starts its chat goes on in that chat's composer", async () => {
  const calls: Call[] = [];
  const creates: PromiseWithResolvers<object>[] = [];
  const host = await render(calls, creates);

  await type(host, "Make the build faster.");
  await clickSend(host);
  await type(host, "Make the build faster. Start with the cache.");
  await answer(creates[0]);

  const [chat] = created;

  expect(calls.find((call) => call.method === "chats.send")?.params).toMatchObject({
    text: "Make the build faster.",
  });
  expect(chat).toBeDefined();
  expect(composerDrafts.get(`chat:${chat ?? ""}`).composer.document.text).toBe(
    "Start with the cache.",
  );
  expect(composerDrafts.get(`tab:${TAB}`).composer.document.text).toBe("");
});

test("a second Enter while a New Chat starts its chat sends nothing more", async () => {
  const calls: Call[] = [];
  const creates: PromiseWithResolvers<object>[] = [];
  const host = await render(calls, creates);

  await type(host, "Make the build faster.");
  await pressEnter(host);
  await pressEnter(host);
  for (const create of creates) await answer(create);

  expect(count(calls, "chats.create")).toBe(1);
  expect(count(calls, "chats.send")).toBe(1);
});

test("Enter while Try Again starts the chat sends nothing more", async () => {
  const calls: Call[] = [];
  const creates: PromiseWithResolvers<object>[] = [];
  const host = await render(calls, creates);

  await type(host, "Make the build faster.");
  await pressEnter(host);
  await answer(creates[0], "The server is offline.");
  await tryAgain(host);
  await pressEnter(host);
  for (const create of creates.slice(1)) await answer(create);

  expect(count(calls, "chats.create")).toBe(2);
  expect(count(calls, "chats.send")).toBe(1);
});

test("a send after a failed one replaces the failure, so Try Again can't send it a second time", async () => {
  const calls: Call[] = [];
  const creates: PromiseWithResolvers<object>[] = [];
  const host = await render(calls, creates);

  await type(host, "Make the build faster.");
  await pressEnter(host);
  await answer(creates[0], "The server is offline.");
  await pressEnter(host);
  const again = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent.trim() === "Try Again",
  );
  if (again !== undefined) await act(async () => again.click());
  await settle();
  for (const create of creates.slice(1)) await answer(create);

  expect(count(calls, "chats.create")).toBe(2);
  expect(count(calls, "chats.send")).toBe(1);
});

test("after a failed start the person can send again, by Enter or Try Again", async () => {
  const calls: Call[] = [];
  const creates: PromiseWithResolvers<object>[] = [];
  const host = await render(calls, creates);

  await type(host, "Make the build faster.");
  await pressEnter(host);
  await answer(creates[0], "The server is offline.");
  await tryAgain(host);
  await answer(creates[1], "Still offline.");
  await pressEnter(host);
  await answer(creates[2]);

  expect(count(calls, "chats.create")).toBe(3);
  expect(count(calls, "chats.send")).toBe(1);
  expect(created).toHaveLength(1);
});

test("a chat that couldn't start after its screen was left says so, and the draft keeps the reason", async () => {
  const told = vi.spyOn(toast, "add");
  const calls: Call[] = [];
  const creates: PromiseWithResolvers<object>[] = [];
  const host = await render(calls, creates);

  await type(host, "Make the build faster.");
  await clickSend(host);
  for (const unmount of mounted.splice(0)) unmount();

  const back = await render(calls, creates);
  await pressEnter(back);
  expect(count(calls, "chats.create")).toBe(1);
  for (const unmount of mounted.splice(0)) unmount();
  await answer(creates[0], "The server is offline.");

  expect(told.mock.calls[0]?.[0]).toMatchObject({
    title: "Couldn’t start the chat.",
    description: "The server is offline.",
  });
  const later = await render(calls, creates);
  expect(later.querySelector('[role="alert"]')?.textContent).toContain("The server is offline.");
  await tryAgain(later);
  await answer(creates[1]);
  expect(count(calls, "chats.send")).toBe(1);
});

test("a first message sent again goes under the same ID, so the server takes it once", async () => {
  const calls: Call[] = [];
  const creates: PromiseWithResolvers<object>[] = [];
  const host = await render(calls, creates);
  refusals.push("The connection was lost.");

  await type(host, "Make the build faster.");
  await clickSend(host);
  await answer(creates[0]);
  await tryAgain(host);
  await answer(creates[1]);

  const ids = calls
    .filter(({ method }) => method === "chats.send")
    .map(({ params }) => params["id"]);
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
});
