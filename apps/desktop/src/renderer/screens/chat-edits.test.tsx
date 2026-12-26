// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsChange } from "@nyte-ai/sdk/server";
import { textView } from "@nyte-ai/sdk/view";
import { toast } from "@nyte-ai/ui/toast";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { editOwner, openEdit } from "../chat/message-edits.ts";
import { composerDrafts } from "../composer/drafts.ts";
import {
  CHAT,
  buttonNamed,
  fakeConnection,
  mounted,
  pick,
  render,
  settle,
  shot,
  snapshot,
  stubUpload,
  submit,
  turnFor,
} from "./chat-screen-kit.tsx";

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
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function editField(host: HTMLElement): HTMLElement | null {
  return host.querySelector<HTMLElement>(
    '[data-sticky-user-message] form [contenteditable="true"]',
  );
}

test("a changed edit of a sent message is there after leaving the chat, and Escape can be undone", async () => {
  const fake = fakeConnection({ snapshot: snapshot([], [turnFor("Fix it.", "1")]) });
  const host = await render(fake);
  const begin = host.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="F2"]');
  await act(async () =>
    begin?.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })),
  );
  await settle();

  const paragraph = editField(host)?.querySelector("p");
  if (paragraph === null || paragraph === undefined) throw new Error("no edit");
  await act(async () => {
    paragraph.textContent = "Fix the build.";
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  for (const unmount of mounted.splice(0)) unmount();

  const back = await render(fake);
  expect(editField(back)?.textContent).toBe("Fix the build.");

  const undo = vi.spyOn(toast, "add");
  await act(async () =>
    editField(back)?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    ),
  );
  expect(editField(back)).toBeNull();
  await act(async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the handler takes no event
    undo.mock.lastCall?.[0].actionProps?.onClick?.({} as never);
  });
  expect(editField(back)?.textContent).toBe("Fix the build.");
  undo.mockRestore();

  const form = back.querySelector<HTMLFormElement>("[data-sticky-user-message] form");
  if (form === null) throw new Error("no edit");
  await submit(form);
  expect(fake.calls.find((call) => call.method === "chats.edit")?.params).toEqual({
    chat: CHAT,
    id: expect.any(String),
    entry: "entry_1",
    text: "Fix the build.",
    files: [],
  });
  expect(fake.calls.some((call) => call.method === "chats.update")).toBe(false);
  expect(editField(back)).toBeNull();
});

test("an edited message says which of its versions is shown and moves to the others", async () => {
  const turn = {
    ...turnFor("Fix it.", "1"),
    branch: { prev: "entry_before", index: 2, count: 2 },
  } satisfies ChatsChange["turns"][number];
  const fake = fakeConnection({ snapshot: snapshot([], [turn]) });
  const host = await render(fake);

  expect(host.querySelector('[aria-label="Message versions"]')?.textContent).toBe("2 of 2");
  expect(buttonNamed(host, "Next Version").disabled).toBe(true);
  await act(async () => buttonNamed(host, "Previous Version").click());
  expect(fake.calls.find((call) => call.method === "chats.move")?.params).toEqual({
    chat: CHAT,
    entry: "entry_before",
  });
});

test("a sent message shows its images, and an edit sends chats.edit with kept and new files", async () => {
  stubUpload();
  const kept = { path: "/srv/kept.png", name: "kept.png", mime: "image/png", size: 1 };
  const turn = {
    id: "entry_turn",
    run: "run_1",
    created_at: "2026-12-11T10:00:00Z",
    sequence: "1",
    text: "Match this.",
    files: [kept],
    work: { steps: 0, calls: 0, failed: 0 },
    steps: [],
  };
  const fake = fakeConnection({ snapshot: snapshot([], [turn]) });
  const host = await render(fake);

  const bubble = host.querySelector<HTMLElement>('[data-testid="turn-user"]');
  expect(bubble?.querySelector('img[alt="kept.png"]')?.getAttribute("src")).toBe(
    "/api/attachments?chat=chat_parent&path=%2Fsrv%2Fkept.png",
  );

  const begin = [...(bubble?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === "Edit Message",
  );
  await act(async () =>
    begin?.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })),
  );
  await settle();

  const edit = host.querySelector<HTMLFormElement>("[data-sticky-user-message] form");
  if (edit === null) throw new Error("no edit composer");
  expect(edit.querySelector('img[alt="kept.png"]')).not.toBeNull();

  const viewport = host.querySelector<HTMLElement>('[data-nyte-scrollport="balanced"]');
  if (viewport === null) throw new Error("no transcript viewport");
  Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 1000 });
  Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 400 });
  viewport.scrollTop = 0;

  await pick(edit, new File(["png"], "shot.png", { type: "image/png" }));
  await submit(edit);
  expect(viewport.scrollTop).toBe(600);

  expect(fake.calls.find((call) => call.method === "chats.edit")?.params).toMatchObject({
    chat: CHAT,
    entry: "entry_turn",
    text: "Match this.",
    files: [{ path: kept.path }, { path: shot.path }],
  });
});

test("forking from a reply opens the copy", async () => {
  const answered = {
    ...turnFor("Fix it.", "1"),
    answer: { id: "entry_answer", created_at: "2026-12-12T00:00:01Z", text: "Fixed." },
  };
  const fake = fakeConnection({ snapshot: snapshot([], [answered]) });
  const onForked = vi.fn();
  const host = await render(fake, { onForked });
  await act(async () => buttonNamed(host, "Fork chat from here").click());
  await settle();

  const forked = fake.calls.find((call) => call.method === "chats.fork")?.params;
  expect(forked).toMatchObject({ chat: CHAT, entry: "entry_answer" });
  expect(onForked).toHaveBeenCalledExactlyOnceWith(forked?.["id"]);
});

test("an edit kept with a model of its own shows and sends none to a server that can't take it", async () => {
  const turn = turnFor("Fix it.", "1");
  const opened = snapshot([], [turn]);
  const sonnet = { provider: "anthropic", id: "sonnet" };
  const fake = fakeConnection({
    snapshot: { ...opened, chat: { ...opened.chat, model: sonnet } },
    supports: (method, param) => !(method === "chats.edit" && param !== undefined),
  });
  const host = await render(fake, {
    modelsView: {
      connected: true,
      providers: [
        {
          id: "anthropic",
          name: "Anthropic",
          kind: "api",
          configured: true,
          sign_in: [],
          accounts: [],
          models: [
            { id: "sonnet", name: "Sonnet" },
            { id: "opus", name: "Opus" },
          ],
        },
      ],
      default: {},
      listings: [],
      disabled: [],
    },
  });
  const owner = editOwner(CHAT, turn.id);
  await act(async () => {
    composerDrafts.update(owner, () => ({ composer: textView("Fix the build."), edit: undefined }));
    composerDrafts.choose(owner, { model: { ...sonnet, id: "opus" }, thinking: "high" });
    openEdit(owner, { text: "Fix it.", files: [] });
  });

  const form = host.querySelector<HTMLFormElement>("[data-sticky-user-message] form");
  if (form === null) throw new Error("no edit");
  expect(form.outerHTML).not.toContain("Opus");
  await submit(form);

  expect(fake.calls.find((call) => call.method === "chats.edit")?.params).toEqual({
    chat: CHAT,
    id: expect.any(String),
    entry: turn.id,
    text: "Fix the build.",
    files: [],
  });
});
