// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { ToastProvider, ToastStack, toast } from "@nyte-ai/ui/toast";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";

const FAILED = { type: "error", title: "Couldn't save" };

let unmount: () => void;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  act(() =>
    root.render(
      <ToastProvider>
        <ToastStack />
      </ToastProvider>,
    ),
  );
  unmount = () => act(() => root.unmount());
});

afterEach(() => {
  act(() => toast.close());
  unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const said = (): (string | null)[] =>
  [...document.querySelectorAll('[data-slot="toast"]:not([data-ending-style])')].map(
    (node) => node.querySelector("h2")?.parentElement?.textContent ?? null,
  );

const copyLabel = (): string | null | undefined =>
  document.querySelector('[data-slot="toast"] button')?.getAttribute("aria-label");

test("an error said again comes to the front when a promise's toast covers it", async () => {
  const work = Promise.withResolvers<void>();
  const closed = vi.fn();

  act(() => void toast.add(FAILED));
  act(
    () =>
      void toast.promise(work.promise, {
        loading: { title: "Saving…" },
        success: () => ({ title: "Saved", onClose: closed }),
        error: "Not saved",
      }),
  );
  expect(said()).toEqual(["Saving…", "Couldn't save"]);
  act(() => void toast.add(FAILED));
  await settle();
  expect(said()).toEqual(["Couldn't save×2", "Saving…"]);

  await act(async () => work.resolve());
  expect(said()).toEqual(["Couldn't save×2", "Saved"]);
  act(() => toast.close());
  expect(closed).toHaveBeenCalledOnce();
  await settle();
});

test("an error that can't be copied says so on its button", async () => {
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("not focused"));
  act(() => void toast.add(FAILED));
  expect(copyLabel()).toBe("Copy error");
  await act(async () => document.querySelector<HTMLElement>('[data-slot="toast"] button')?.click());
  await settle();
  expect(copyLabel()).toBe("Couldn't copy");
});
