// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { trackResources } from "../../../test/resource-balance.ts";
import type { ResourceBalance } from "../../../test/resource-balance.ts";
import { toast } from "@nyte-ai/ui/toast";
import { closeEdit, editOwner } from "./message-edits.ts";
import { UserMessageView } from "./user-message.tsx";
import type { MessageEditing } from "./user-message.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let balance: ResourceBalance;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  balance = trackResources();
});

afterEach(() => {
  for (const held of balance.held()) {
    if (held.kind === "object URL") URL.revokeObjectURL(held.detail);
  }
  balance.restore();
  document.body.innerHTML = "";
});

const editing: MessageEditing = {
  branchModel: {
    catalog: {
      connected: true,
      default: { model: { provider: "anthropic", id: "opus" }, thinking: "medium" },
      providers: [],
      disabled: [],
      listings: [],
    },
    model: { provider: "anthropic", id: "opus" },
    thinkingLevel: "medium",
  },
  sources: {
    suggestionCatalog: { status: "ready", data: { commands: [], skills: [] } },
    mentionFiles: { status: "ready", data: [] },
    folder: "/repo",
  },
  onStarModel: () => undefined,
  picksModel: true,
  upload: (file) =>
    Promise.resolve({
      path: `/srv/attachments/chat_a/${file.name}`,
      name: file.name,
      mime: file.type,
      size: file.size,
    }),
  onEdit: () => Promise.resolve(),
  onMove: () => undefined,
  moveWaits: undefined,
};

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
}

async function editWithImage(
  during: MessageEditing = editing,
): Promise<{ readonly host: HTMLElement; readonly root: Root }> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() => {
    root.render(
      <UserMessageView
        content={{ text: "Original message", files: [] }}
        entry="entry_1"
        clipped={false}
        editing={during}
      />,
    );
  });
  await act(async () => {
    host
      .querySelector('button[aria-keyshortcuts="F2"]')
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
    await settle();
  });
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');

  if (input === null) throw new Error("no file input");
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File([new Uint8Array(2048)], "edit-shot.png", { type: "image/png" })],
  });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  });

  return { host, root };
}

test("an image taken out of a message being edited gives its object URL back", async () => {
  const { host, root } = await editWithImage();
  expect(balance.held().map((held) => held.kind)).toContain("object URL");

  act(() =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Remove edit-shot.png"]')?.click(),
  );
  expect(balance.held().filter((held) => held.kind === "object URL")).toEqual([]);
  act(() => root.unmount());
});

test("an edit cancelled with an image in it gives the image's object URL back once Undo is gone", async () => {
  const { host, root } = await editWithImage();
  const add = vi.spyOn(toast, "add");

  act(() => {
    host
      .querySelector('form[aria-label="Message"]')
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(host.querySelector('form[aria-label="Message"]')).toBeNull();
  expect(balance.held().map((held) => held.kind)).toContain("object URL");

  add.mock.lastCall?.[0].onClose?.();
  add.mockRestore();
  expect(balance.held().filter((held) => held.kind === "object URL")).toEqual([]);
  act(() => root.unmount());
});

test("a message unmounted in the middle of an edit keeps its images until the edit is closed", async () => {
  const { root } = await editWithImage();

  act(() => root.unmount());
  expect(balance.held().map((held) => held.kind)).toContain("object URL");

  closeEdit(editOwner(undefined, "entry_1"));
  expect(balance.held().filter((held) => held.kind === "object URL")).toEqual([]);
});

test("an image still uploading when its message unmounts is given back once the edit is closed", async () => {
  const uploaded = Promise.withResolvers<Awaited<ReturnType<MessageEditing["upload"]>>>();
  const { root } = await editWithImage({ ...editing, upload: () => uploaded.promise });

  act(() => root.unmount());
  uploaded.resolve({ path: "/srv/late.png", name: "late.png", mime: "image/png", size: 2048 });
  await settle();
  closeEdit(editOwner(undefined, "entry_1"));

  expect(balance.held().filter((held) => held.kind === "object URL")).toEqual([]);
});
