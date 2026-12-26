// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PointerEvent as ReactPointerEvent } from "react";
import { beginChatDrag, takeDragClick } from "./chat-drag.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function point(type: string, clientX: number): PointerEvent {
  return new PointerEvent(type, { pointerId: 1, button: 0, clientX, clientY: 0 });
}

function press(): void {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the fields of a press a drag reads
  beginChatDrag("chat_a", "A", point("pointerdown", 0) as unknown as ReactPointerEvent);
}

test("the release after Escape opens nothing, and the next click does", () => {
  press();
  window.dispatchEvent(point("pointermove", 5));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  vi.advanceTimersByTime(1000);
  window.dispatchEvent(point("pointerup", 5));
  expect(takeDragClick()).toBe(true);
  vi.advanceTimersByTime(0);
  expect(takeDragClick()).toBe(false);

  press();
  window.dispatchEvent(point("pointermove", 5));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  press();
  window.dispatchEvent(point("pointerup", 0));
  expect(takeDragClick()).toBe(false);
});
