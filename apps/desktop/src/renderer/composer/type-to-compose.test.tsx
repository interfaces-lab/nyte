// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ComposerFocus } from "./composer.tsx";
import { TypeToCompose } from "./type-to-compose.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root;
let host: HTMLDivElement;
const focus = vi.fn<ComposerFocus["focus"]>();

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  focus.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(<TypeToCompose input={{ current: { focus, takeFiles: () => undefined } }} mac />),
  );
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

function press(target: EventTarget, init: KeyboardEventInit): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
}

function focusable(html: string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.innerHTML = html;
  document.body.append(wrap);
  const element = wrap.firstElementChild;

  if (!(element instanceof HTMLElement)) throw new Error("no element");
  element.focus();

  return element;
}

test("a letter typed with focus nowhere goes to the composer", () => {
  press(document.body, { key: "h" });
  expect(focus).toHaveBeenCalledOnce();
});

test("a letter typed on a focused button or a pane's frame goes to the composer", () => {
  press(focusable("<button>Open</button>"), { key: "h" });
  press(focusable('<div tabindex="-1" data-nyte-pane="pane-1"></div>'), { key: "h" });
  expect(focus).toHaveBeenCalledTimes(2);
});

test("space goes to the composer from a pane's frame but stays with a focused button", () => {
  press(focusable("<button>Open</button>"), { key: " " });
  expect(focus).not.toHaveBeenCalled();
  press(focusable('<div tabindex="-1" data-nyte-pane="pane-1"></div>'), { key: " " });
  expect(focus).toHaveBeenCalledOnce();
});

test("paste with focus nowhere goes to the composer", () => {
  press(document.body, { key: "v", metaKey: true });
  expect(focus).toHaveBeenCalledOnce();
});

test("keys stay with a field, a menu or a dialog that has them", () => {
  press(focusable('<input aria-label="Search" />'), { key: "h" });
  press(focusable('<div role="menu" tabindex="-1"></div>'), { key: "h" });
  press(focusable('<div role="dialog" tabindex="-1"></div>'), { key: "v", metaKey: true });
  expect(focus).not.toHaveBeenCalled();
});

test("shortcuts, named keys and handled keys stay where they are", () => {
  press(document.body, { key: "k", metaKey: true });
  press(document.body, { key: "Enter" });
  press(document.body, { key: "h", altKey: true });
  const handled = new KeyboardEvent("keydown", { key: "h", bubbles: true, cancelable: true });
  handled.preventDefault();
  document.body.dispatchEvent(handled);
  expect(focus).not.toHaveBeenCalled();
});
