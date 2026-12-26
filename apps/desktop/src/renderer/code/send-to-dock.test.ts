// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { composerDrafts } from "../composer/drafts.ts";
import type { DockShows } from "./chat-dock-state.ts";
import { sendToDock } from "./send-to-dock.ts";

afterEach(() => composerDrafts.forget("tab:draft_a"));

function dock(shows: DockShows) {
  const call = vi.fn(() => Promise.resolve({}));
  const show = vi.fn<() => void>();

  return {
    call,
    show,
    send: (text: string) =>
      sendToDock(
        {
          connection: { call },
          folder: "/repo",
          chat: { dock: { open: true, shows }, show },
        },
        text,
      ),
  };
}

test("what is sent to a new chat lands in its composer, after what is there", async () => {
  const { call, show, send } = dock({ kind: "draft", draft: "draft_a" });

  expect(await send("The test failed.")).toBe(false);
  expect(await send("The program stopped.")).toBe(false);
  expect(composerDrafts.get("tab:draft_a").composer.document.text).toBe(
    "The test failed.\n\nThe program stopped.",
  );
  expect(composerDrafts.start("tab:draft_a").folder).toBe("/repo");
  expect(show).toHaveBeenCalledTimes(2);
  expect(call).not.toHaveBeenCalled();
});

test("a docked chat gets it as a message, and the list of chats has nowhere for it", async () => {
  const { call, send } = dock({ kind: "chat", chat: "chat_a" });

  expect(await send("The test failed.")).toBe(true);
  expect(call).toHaveBeenCalledOnce();
  await expect(dock({ kind: "list" }).send("x")).rejects.toThrow("Open a chat");
});
