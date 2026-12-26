// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { IdWorkspace } from "@nyte-ai/sdk/server";
import { ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { confirmations } from "../lib/confirmations.ts";
import { preferences } from "./sidebar-view.ts";
import { Sidebar } from "./sidebar.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const HANDLERS = {
  onNewChat: vi.fn(),
  onOpenSearch: vi.fn(),
  onOpenFolder: vi.fn(),
  onSelectChat: vi.fn(),
  onSelectDraft: vi.fn(),
  onDeleteDraft: vi.fn(),
  onPinChat: vi.fn(),
  onArchiveChat: vi.fn(),
  onDeleteChat: vi.fn(),
  onRenameChat: vi.fn(),
  onCheckForUpdates: vi.fn(),
  onOpenExternal: vi.fn(),
};

const onRemoveWorkspace = vi.fn<(workspace: IdWorkspace) => Promise<"ok" | "busy">>();

let host: HTMLElement;
let root: Root;

const settle = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  onRemoveWorkspace.mockResolvedValue("ok");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <ToastProvider>
        <TooltipProvider>
          <Sidebar
            chats={[]}
            mac
            workspaces={[
              {
                id: "ws_nyte",
                path: "/dev/nyte",
                name: "nyte",
                exists: true,
                git: true,
                trusted: true,
                chats: 2,
              },
            ]}
            onRemoveWorkspace={onRemoveWorkspace}
            {...HANDLERS}
          />
          <ToastStack />
        </TooltipProvider>
      </ToastProvider>,
    ),
  );
  await settle();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  confirmations.removeFolder.set(true);
  vi.clearAllMocks();
});

function find(selector: string, text: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].find(
    (candidate) => candidate.textContent.trim() === text,
  );

  if (found === undefined) throw new Error(`No ${selector} reading ${text}`);

  return found;
}

async function click(target: HTMLElement): Promise<void> {
  act(() => target.click());
  await settle();
}

async function chooseRemove(): Promise<void> {
  act(() => {
    find("button", "nyte").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
  });
  await settle();
  await click(
    find(
      '[role="menuitem"]',
      confirmations.removeFolder.get() ? "Remove Folder…" : "Remove Folder",
    ),
  );
}

const dialog = (): Element | null => document.querySelector('[role="alertdialog"]');

const checkDontAskAgain = (): Promise<void> => click(find("label", "Don't ask again"));

test("removing a folder asks first, and Don't ask again removes the next one at once", async () => {
  await chooseRemove();
  expect(dialog()).not.toBeNull();
  expect(onRemoveWorkspace).not.toHaveBeenCalled();

  await checkDontAskAgain();
  await click(find("button", "Remove Folder"));
  expect(onRemoveWorkspace).toHaveBeenCalledTimes(1);
  expect(confirmations.removeFolder.get()).toBe(false);

  await chooseRemove();
  expect(dialog()).toBeNull();
  expect(onRemoveWorkspace).toHaveBeenCalledTimes(2);
});

test("Cancel discards Don't ask again", async () => {
  await chooseRemove();
  await checkDontAskAgain();
  await click(find("button", "Cancel"));

  expect(confirmations.removeFolder.get()).toBe(true);
  expect(onRemoveWorkspace).not.toHaveBeenCalled();
});

test("without the dialog, a busy folder says why it stayed", async () => {
  confirmations.removeFolder.set(false);
  onRemoveWorkspace.mockResolvedValue("busy");

  await chooseRemove();

  expect(document.body.textContent).toContain("Couldn't remove nyte");
  expect(document.body.textContent).toContain(
    "A chat in this folder, or a subagent it started, is still working.",
  );
});

test("a removed folder's chats show Home again, and a busy one leaves it hidden", async () => {
  confirmations.removeFolder.set(false);
  preferences.homeVisible.set(false);
  onRemoveWorkspace.mockResolvedValueOnce("busy");

  await chooseRemove();
  expect(preferences.homeVisible.get()).toBe(false);
  await chooseRemove();
  expect(preferences.homeVisible.get()).toBe(true);
});
