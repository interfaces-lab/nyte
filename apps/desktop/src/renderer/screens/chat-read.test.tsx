// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  CHAT,
  fakeConnection,
  mounted,
  render,
  rerender,
  settle,
  snapshot,
  turnFor,
} from "./chat-screen-kit.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  vi.restoreAllMocks();
});

function row(extra: Partial<ChatsRow>): ChatsRow {
  return {
    id: CHAT,
    title: "Parent",
    created_at: "2026-12-11T10:00:00Z",
    updated_at: "2026-12-11T10:00:00Z",
    sequence: "2",
    ...extra,
  };
}

test("a reply that lands while the reader is scrolled up is unread until its end is on screen", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const onMarkRead = vi.fn();
  const fake = fakeConnection({ snapshot: snapshot([], [turnFor("Fix it.", "1")]) });
  const host = await render(fake, { chats: [row({})], onMarkRead });
  const viewport = host.querySelector<HTMLElement>('[data-nyte-scrollport="balanced"]');
  if (viewport === null) throw new Error("no transcript viewport");
  Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 1000 });
  Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 400 });
  const scroll = async (top: number, deltaY: number): Promise<void> => {
    await act(async () => {
      viewport.dispatchEvent(new WheelEvent("wheel", { deltaY }));
      viewport.scrollTop = top;
      viewport.dispatchEvent(new Event("scroll"));
    });
  };

  await scroll(600, 10);
  await scroll(0, -600);
  await rerender(host, fake, { chats: [row({ unread: true, sequence: "5" })], onMarkRead });
  expect(onMarkRead).not.toHaveBeenCalled();
  expect(host.querySelector('button[aria-label="Scroll to new messages"]')).not.toBeNull();

  await scroll(600, 600);
  expect(onMarkRead).toHaveBeenCalledExactlyOnceWith(CHAT, "5");
  expect(host.querySelector('button[aria-label="Scroll to bottom"]')).not.toBeNull();
});

test("a chat on show is marked read at each row that lands unread, and not while the window is away", async () => {
  const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const onMarkRead = vi.fn();
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { chats: [row({ unread: true })], onMarkRead });

  expect(onMarkRead).toHaveBeenCalledTimes(1);

  await rerender(host, fake, { chats: [row({})], onMarkRead });
  expect(onMarkRead).toHaveBeenCalledTimes(1);

  await rerender(host, fake, { chats: [row({ unread: true, sequence: "5" })], onMarkRead });
  expect(onMarkRead).toHaveBeenCalledTimes(2);

  await rerender(host, fake, { chats: [row({ sequence: "5" })], onMarkRead });
  expect(onMarkRead).toHaveBeenCalledTimes(2);

  focused.mockReturnValue(false);
  await act(async () => {
    window.dispatchEvent(new Event("blur"));
  });
  await rerender(host, fake, { chats: [row({ unread: true, sequence: "8" })], onMarkRead });
  expect(onMarkRead).toHaveBeenCalledTimes(2);

  focused.mockReturnValue(true);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(onMarkRead).toHaveBeenCalledTimes(3);
  expect(onMarkRead).toHaveBeenLastCalledWith(CHAT, "8");
});

test("a chat is offered trust for its own folder at once with its row, and once it is read without", async () => {
  const skill = { name: "lint", description: "", scope: "project", path: "/lint" } as const;
  const catalog = { trusted: false, context_files: [], skills: [skill] };
  const asked = (): string | undefined =>
    document.body.querySelector('[role="dialog"]')?.textContent;
  const inFolder = (folder: string) => ({
    ...snapshot(),
    chat: { ...snapshot().chat, folder },
  });

  await render(
    fakeConnection({ snapshot: inFolder("/a"), catalog, read: new Promise(() => undefined) }),
    { rowFolder: "/a" },
  );
  expect(asked()).toContain("/a");
  act(() =>
    [...document.body.querySelectorAll<HTMLElement>('[role="dialog"] button')]
      .find((button) => button.textContent === "Not Now")
      ?.click(),
  );
  await settle();

  const read = Promise.withResolvers<undefined>();
  await render(fakeConnection({ snapshot: inFolder("/b"), catalog, read: read.promise }));
  expect(asked()).toBeUndefined();
  read.resolve(undefined);
  await settle();
  expect(asked()).toContain("/b");
});
