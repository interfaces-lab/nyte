// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, ModelsProvider, ModelsView } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { composerDrafts } from "../composer/drafts.ts";
import {
  CHAT,
  FOLDER,
  fakeConnection,
  mounted,
  pick,
  render,
  settle,
  shot,
  snapshot,
  stubUpload,
  submit,
} from "../screens/chat-screen-kit.tsx";
import type { Fake } from "../screens/chat-screen-kit.tsx";
import type { ChatScreenProps } from "../screens/chat-screen.tsx";
import "../shell/workbench-tabs.ts";
import { focusSideChat } from "./side-chat-focus.ts";
import { openNewSideChat, showSideChat } from "./side-chats.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
  openNewSideChat({ parent: CHAT, folder: FOLDER });
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  composerDrafts.forgetChat(CHAT);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function provider(id: string, kind: ModelsProvider["kind"], model: string): ModelsProvider {
  return {
    id,
    name: id === "claude-code" ? "Claude Code" : id,
    kind,
    configured: true,
    sign_in: [],
    accounts: [],
    models: [{ id: model, name: model }],
  };
}

const CLAUDE = provider("claude-code", "harness", "opus");

function models(...providers: ModelsProvider[]): ModelsView {
  return { connected: true, providers, default: {}, listings: [], disabled: [] };
}

function besideClaude(): ReturnType<typeof snapshot> {
  const opened = snapshot();

  return { ...opened, chat: { ...opened.chat, model: { provider: "claude-code", id: "opus" } } };
}

async function openPanel(
  fake: Fake,
  props: Partial<ChatScreenProps> = {},
): Promise<{ readonly host: HTMLElement; readonly form: HTMLFormElement }> {
  const host = await render(fake, props);
  await act(async () => focusSideChat(FOLDER));
  await settle();
  const form = host.querySelector<HTMLFormElement>('form[data-composer-frame="side-chat"]');

  if (form === null) throw new Error("no side chat composer");

  return { host, form };
}

async function type(form: HTMLFormElement, value: string): Promise<void> {
  const paragraph = form.querySelector('[contenteditable="true"] p');

  if (paragraph === null) throw new Error("no field");
  await act(async () => {
    paragraph.textContent = value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

test("beside an agent that runs its own tools, a side chat says so and asks a model Nyte runs", async () => {
  const fake = fakeConnection({ snapshot: besideClaude() });
  const { host, form } = await openPanel(fake, {
    modelsView: models(CLAUDE, provider("anthropic", "api", "sonnet")),
  });

  expect(host.textContent).toContain("Claude Code runs its own tools");
  await type(form, "Why the move?");
  await submit(form);

  expect(fake.calls.find((call) => call.method === "chats.create")?.params).toMatchObject({
    side_of: CHAT,
    model: { provider: "anthropic", id: "sonnet" },
  });
});

test("with no model Nyte runs, a side chat asks for a provider and sends nothing", async () => {
  const fake = fakeConnection({ snapshot: besideClaude() });
  const { host, form } = await openPanel(fake, { modelsView: models(CLAUDE) });

  expect(host.textContent).toContain("Add a model provider to ask here.");
  await type(form, "Why the move?");
  await submit(form);

  expect(fake.calls.some((call) => call.method === "chats.create")).toBe(false);
});

test("a first question is there after leaving the chat, and goes with its files", async () => {
  stubUpload();
  const fake = fakeConnection({ snapshot: snapshot() });
  const first = await openPanel(fake);
  await type(first.form, "Why the move?");
  await pick(first.form, new File(["png"], "shot.png", { type: "image/png" }));
  for (const unmount of mounted.splice(0)) unmount();

  const { form } = await openPanel(fake);
  expect(form.textContent).toContain("Why the move?");
  const id = composerDrafts.messageId(`chat:${CHAT}:side`, {
    text: "Why the move?",
    files: [shot.path],
  });
  await submit(form);

  expect(fake.calls.find((call) => call.method === "chats.send")?.params).toMatchObject({
    id,
    text: "Why the move?",
    files: [{ path: shot.path }],
  });
});

test("a first question whose send failed goes again to the same chat under the same ID", async () => {
  const outcomes = [new ServerError("unavailable", "The connection was lost."), undefined];
  const fake = fakeConnection({
    snapshot: snapshot(),
    answer: (method) => (method === "chats.send" ? outcomes.shift() : undefined),
  });
  const { host, form } = await openPanel(fake);
  await type(form, "Why the move?");
  await submit(form);
  const again = host.querySelector<HTMLFormElement>('form[data-composer-frame="side-chat"]');

  if (again === null) throw new Error("the question didn't come back");
  expect(again.textContent).toContain("Why the move?");
  expect(host.textContent).toContain("The connection was lost.");
  await submit(again);

  const sent = (method: string): unknown[] =>
    fake.calls.filter((call) => call.method === method).map((call) => call.params["id"]);
  for (const ids of [sent("chats.create"), sent("chats.send")]) {
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
  }
  expect(composerDrafts.read(`chat:${CHAT}:side`)).toBeUndefined();
});

const SIDE: ChatsRow = {
  id: "chat_side",
  title: "Why the move?",
  parent: CHAT,
  side: true,
  created_at: "2026-12-11T10:00:00Z",
  updated_at: "2026-12-11T10:05:00Z",
  sequence: "2",
};

test("a side chat already on an agent's model asks for another before a question is typed", async () => {
  const fake = fakeConnection({ snapshot: besideClaude(), children: [SIDE] });
  const host = await render(fake, {
    modelsView: models(CLAUDE, provider("anthropic", "api", "sonnet")),
  });
  await act(async () => {
    focusSideChat(FOLDER);
    showSideChat(CHAT, SIDE.id);
  });
  await settle();
  const form = host.querySelector<HTMLFormElement>('form[data-composer-frame="side-chat"]');
  if (form === null) throw new Error("no side chat composer");

  expect(form.outerHTML).toContain("Choose a model Nyte runs itself");
  await type(form, "Why the move?");
  await submit(form);
  expect(fake.calls.some((call) => call.method === "chats.send")).toBe(false);
});

test("an archived side chat can be brought back, and a refusal says why", async () => {
  const add = vi.spyOn(toast, "add");
  let refuse = false;
  const fake = fakeConnection({
    snapshot: snapshot(),
    children: [SIDE],
    answer: (method) =>
      method === "chats.archive" && refuse ? new ServerError("internal", "disk full") : undefined,
  });
  const host = await render(fake);
  await act(async () => {
    focusSideChat(FOLDER);
    showSideChat(CHAT, SIDE.id);
  });
  await settle();
  const archive = async (): Promise<void> => {
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Archive Side Chat"]')?.click(),
    );
    await settle();
  };

  await archive();
  expect(add.mock.lastCall?.[0].actionProps?.children).toBe("Undo");
  await act(async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the handler takes no event
    add.mock.lastCall?.[0].actionProps?.onClick?.({} as never);
  });
  await settle();
  expect(
    fake.calls.filter((call) => call.method === "chats.archive").map((call) => call.params),
  ).toEqual([
    { chat: SIDE.id, archived: true },
    { chat: SIDE.id, archived: false },
  ]);

  refuse = true;
  await archive();
  expect(add.mock.lastCall?.[0]).toMatchObject({ type: "error", description: "disk full" });
});
