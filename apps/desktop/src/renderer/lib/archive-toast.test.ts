import { toast } from "@nyte-ai/ui/toast";
import { afterEach, expect, test, vi } from "vitest";
import { announceArchived, undoArchived } from "./archive-toast.ts";

afterEach(() => vi.restoreAllMocks());

test("chats archived in a row share one toast, and Undo restores them all, newest first", () => {
  const add = vi.spyOn(toast, "add").mockReturnValue("chats-archived");
  vi.spyOn(toast, "close").mockReturnValue(undefined);
  const restored: string[] = [];
  const restore = (chatId: string): void => {
    restored.push(chatId);
  };

  announceArchived("chat_a", restore);
  announceArchived("chat_b", restore);

  expect(add.mock.calls.map(([options]) => options.title)).toEqual([
    "1 chat archived",
    "2 chats archived",
  ]);
  expect(add.mock.calls.every(([options]) => options.id === "chats-archived")).toBe(true);

  expect(add.mock.calls[1]?.[0].actionProps?.children).toBe("Undo");
  undoArchived(restore);

  expect(restored).toEqual(["chat_b", "chat_a"]);

  announceArchived("chat_c", restore);
  expect(add.mock.calls[2]?.[0].title).toBe("1 chat archived");
});
