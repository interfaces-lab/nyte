// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsTurn, StoreItem } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { CHAT, fakeConnection, mounted, render, settle, snapshot } from "./chat-screen-kit.tsx";
import type { Fake } from "./chat-screen-kit.tsx";
import { composerDrafts } from "../composer/drafts.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  composerDrafts.forget(`chat:${CHAT}`);
  document.body.innerHTML = "";
});

const earlier: ChatsTurn = {
  id: "entry_earlier",
  run: "run_earlier",
  created_at: "2026-12-12T00:00:00Z",
  sequence: "1",
  text: "Fix the reconnect loop.",
  work: {},
  steps: [],
};

const queued: StoreItem = { id: "entry_q1", delivery: "queue", text: "Then add a test." };

function field(host: HTMLElement): HTMLElement {
  const found = host.querySelector<HTMLElement>(
    'form[data-composer-frame="follow-up"] [contenteditable="true"]',
  );

  if (found === null) throw new Error("no composer field");

  return found;
}

async function type(host: HTMLElement, value: string): Promise<void> {
  const paragraph = field(host).querySelector("p");

  if (paragraph === null) throw new Error("no composer paragraph");
  await act(async () => {
    paragraph.textContent = value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function key(host: HTMLElement, init: KeyboardEventInit): Promise<void> {
  await act(async () => {
    field(host).dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
  await settle();
}

const enter = { key: "Enter" };
const older = { key: "ArrowUp", ctrlKey: true, altKey: true };
const newer = { key: "ArrowDown", ctrlKey: true, altKey: true };

function called(fake: Fake, method: string): unknown[] {
  return fake.calls.filter((call) => call.method === method).map((call) => call.params);
}

test("a send that fails while earlier prompts are recalled comes back to the composer and stays", async () => {
  const send = Promise.withResolvers<never>();
  const fake = fakeConnection({
    snapshot: snapshot([], [earlier]),
    answer: (method) => (method === "chats.send" ? send.promise : undefined),
  });
  const host = await render(fake);

  await type(host, "Check dark mode too");
  await key(host, enter);
  await key(host, older);
  expect(field(host).textContent).toBe("Fix the reconnect loop.");

  await act(async () => send.reject(new ServerError("unavailable", "The model is offline")));
  await settle();

  expect(field(host).textContent).toBe("Check dark mode too");
  await key(host, newer);
  expect(field(host).textContent).toBe("Check dark mode too");
});

test("what is typed into a queued message while its edit saves stays open to save again", async () => {
  const save = Promise.withResolvers<object>();
  const fake = fakeConnection({
    snapshot: snapshot([queued]),
    answer: (method) => (method === "inbox.edit" ? save.promise : undefined),
  });
  const host = await render(fake);
  const edit = host.querySelector<HTMLButtonElement>(
    `[data-queue-row="${queued.id}"] button[aria-label="Edit Queued Message"]`,
  );

  if (edit === null) throw new Error("no Edit Queued Message button");
  await act(async () => edit.click());
  await settle();
  await type(host, "Test on both platforms.");
  await key(host, enter);
  await type(host, "Test on both platforms. And on Linux.");

  await act(async () => save.resolve({}));
  await settle();

  expect(field(host).textContent).toBe("Test on both platforms. And on Linux.");
  await key(host, enter);
  expect(called(fake, "inbox.edit")).toMatchObject([
    { item: queued.id, text: "Test on both platforms." },
    { item: queued.id, text: "Test on both platforms. And on Linux." },
  ]);
  expect(called(fake, "chats.send")).toEqual([]);
});
