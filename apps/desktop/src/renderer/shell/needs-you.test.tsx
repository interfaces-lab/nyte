// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { toast, ToastProvider } from "@nyte-ai/ui/toast";
import type { HeldToast } from "@nyte-ai/ui/toast";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NeedsYou } from "./needs-you.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  act(() => toast.close());
  document.body.innerHTML = "";
});

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(
  waiting: readonly HeldToast[],
  onDismissWaiting: (id: string) => void = () => undefined,
): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <ToastProvider>
        <NeedsYou
          waiting={waiting}
          urgent={waiting.length > 0}
          onDismissWaiting={onDismissWaiting}
        />
      </ToastProvider>,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();

  return host;
}

function bell(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('button[aria-label^="Needs You"]');

  if (button === null) throw new Error("no bell");

  return button;
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.click();
  });
  await settle();
}

test("the bell counts the chats that wait and lists them; opening one runs its action and keeps it", async () => {
  const open = vi.fn();
  const dismiss = vi.fn();
  await render(
    [
      {
        id: "waiting:act_1",
        type: "warning",
        title: "Keep pinned chats visible",
        description: "Needs your answer",
        actionProps: { children: "Open Chat", onClick: open },
        data: { at: 1 },
      },
    ],
    dismiss,
  );

  expect(bell().getAttribute("aria-label")).toBe("Needs You, 1 item");

  await click(bell());
  const popup = document.querySelector('[aria-label="Needs You"][role="dialog"]') ?? document.body;
  expect(popup.textContent).toContain("Keep pinned chats visible");
  expect(popup.textContent).toContain("Needs your answer");

  const entry = document.querySelector<HTMLElement>('[data-entry-id="waiting:act_1"]');
  if (entry === null) throw new Error("no entry");
  await click(entry);

  expect(open).toHaveBeenCalledOnce();
  expect(dismiss).not.toHaveBeenCalled();
});

test("dismissing a waiting row hands it back; Dismiss All clears toasts and rows", async () => {
  const dismiss = vi.fn();
  await render(
    [{ id: "waiting:act_1", type: "warning", title: "Keep pinned chats visible", data: { at: 1 } }],
    dismiss,
  );
  act(() => {
    toast.add({ type: "error", title: "Couldn't stop the terminal. Try again.", timeout: 0 });
  });
  await settle();

  expect(bell().getAttribute("aria-label")).toBe("Needs You, 2 items");

  await click(bell());
  const all = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent === "Dismiss All",
  );
  if (all === undefined) throw new Error("no Dismiss All");
  await click(all);

  expect(dismiss).toHaveBeenCalledWith("waiting:act_1");
  expect(bell().getAttribute("aria-label")).toBe("Needs You, 1 item");
});

test("with nothing waiting the list says so", async () => {
  await render([]);

  expect(bell().getAttribute("aria-label")).toBe("Needs You");
  await click(bell());
  expect(document.body.textContent).toContain("Nothing needs you");
});
