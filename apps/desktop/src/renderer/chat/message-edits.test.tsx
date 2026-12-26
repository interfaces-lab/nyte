// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import "./message-edits.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const ORIGINAL = { text: "Rewrite it", files: [] };

const unmounts: (() => void)[] = [];

let chat: `chat_${string}` = "chat_a";

let seen = new Map<string, string | null>();

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  localStorage.clear();
  seen = new Map();
  chat = `chat_${crypto.randomUUID()}`;
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.useRealTimers();
});

async function openWindow(entry: `entry_${string}` = "entry_1") {
  vi.resetModules();
  const edits = await import("./message-edits.ts");
  const owner = edits.editOwner(chat, entry);
  let shown: ReturnType<typeof edits.useMessageEdit>;

  function Message(): null {
    shown = edits.useMessageEdit(owner, ORIGINAL);

    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Message />));
  unmounts.push(() => act(() => root.unmount()));

  return {
    text: () => {
      act(() => root.render(<Message />));

      return shown?.state.document.text;
    },
    saving: () => shown?.state.saving,
    open: () => act(() => edits.openEdit(owner, ORIGINAL)),
    close: () => act(() => edits.closeEdit(owner)),
    save: () => {
      const text = shown?.state.document.text ?? "";
      let id: string | undefined;
      act(() => {
        id = edits.beginSave(owner, { text, attachments: [], files: [] });
      });

      return id;
    },
    fail: () => act(() => edits.failSave(owner)),
    type: (text: string) =>
      act(() => {
        edits.patchEdit(owner, shown?.key ?? "", (state) => ({
          ...state,
          document: { text, selectionStart: text.length, selectionEnd: text.length },
        }));
      }),
  };
}

function arrive(): void {
  act(() => {
    const keys = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at) ?? "");

    for (const key of new Set([...seen.keys(), ...keys])) {
      const value = localStorage.getItem(key);

      if (value === (seen.get(key) ?? null)) continue;
      seen.set(key, value);
      window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
    }
  });
}

function pass(): void {
  act(() => {
    vi.advanceTimersByTime(200);
  });
  arrive();
}

test("an edit opens in another window only when asked for, and then follows what is typed in either", async () => {
  const here = await openWindow();
  const there = await openWindow();

  here.open();
  here.type("Rewrite the");
  pass();
  expect(there.text()).toBeUndefined();

  here.type("Rewrite the whole parser");
  pass();
  there.open();
  expect(there.text()).toBe("Rewrite the whole parser");

  there.type("Rewrite the whole parser and its tests");
  pass();
  expect(here.text()).toBe("Rewrite the whole parser and its tests");

  here.close();
  pass();
  expect(there.text()).toBeUndefined();
});

test("a window opened during an edit shows it as it stands, and can't send it a second time", async () => {
  const here = await openWindow();

  here.open();
  here.type("Rewrite the");
  pass();
  const later = await openWindow();
  expect(later.text()).toBe("Rewrite the");

  here.type("Rewrite the whole parser");
  pass();
  later.type("Rewrite the whole parser and its tests");
  pass();
  expect(here.text()).toBe("Rewrite the whole parser and its tests");

  const id = here.save();
  expect(id).toMatch(/^entry_/u);
  pass();
  expect(later.saving()).toBe(true);
  expect(later.save()).toBeUndefined();

  here.fail();
  pass();
  expect(later.save()).toBe(id);
});

test("an edit being typed in is free to send as soon as the other window's send has failed", async () => {
  const here = await openWindow();

  here.open();
  here.type("Rewrite the");
  pass();
  const there = await openWindow();
  here.save();
  pass();
  expect(there.saving()).toBe(true);
  here.fail();
  there.type("Rewrite the whole parser");
  arrive();

  expect(there.saving()).toBe(false);
  expect(there.text()).toBe("Rewrite the whole parser");
});

test("opening an edit another window is typing in doesn't put its older text over it", async () => {
  const here = await openWindow();
  const there = await openWindow();

  here.open();
  here.type("Rewrite the");
  pass();
  here.type("Rewrite the whole parser");
  act(() => {
    vi.advanceTimersByTime(5);
  });
  there.open();
  act(() => {
    vi.advanceTimersByTime(200);
  });
  pass();

  expect([here.text(), there.text()]).toEqual(Array(2).fill("Rewrite the whole parser"));
});

test("an edit cleared in one window is empty in the other, not closed, and after a reload too", async () => {
  const here = await openWindow();
  const there = await openWindow();

  here.open();
  here.type("");
  pass();
  there.open();
  expect(there.text()).toBe("");
  here.type("Rewrite the");
  pass();
  here.type("");
  pass();
  expect([here.text(), there.text()]).toEqual(["", ""]);
  expect((await openWindow()).text()).toBe("");

  here.close();
  pass();
  expect([here.text(), there.text()]).toEqual([undefined, undefined]);
  expect(localStorage.length).toBe(0);
});
