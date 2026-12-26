// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { createTabKey } from "./tab-key.ts";

const key = (name: string, options: KeyboardEventInit = {}): KeyboardEvent =>
  new KeyboardEvent("keydown", { key: name, ...options });

test("Tab goes on through a text it came to, and indents once the caret was put there", () => {
  const tab = createTabKey("darwin");

  window.dispatchEvent(key("Tab"));
  tab.entered();
  expect(tab.movesFocus(key("Shift"))).toBe(false);
  expect(tab.movesFocus(key("Tab", { shiftKey: true }))).toBe(true);
  expect(tab.movesFocus(key("ArrowDown"))).toBe(false);
  expect(tab.movesFocus(key("Tab"))).toBe(false);

  window.dispatchEvent(new Event("pointerdown"));
  tab.entered();
  expect(tab.movesFocus(key("Tab"))).toBe(false);

  window.dispatchEvent(key("Tab", { ctrlKey: true }));
  tab.entered();
  expect(tab.movesFocus(key("Tab"))).toBe(false);
});

test("the switch makes Tab move the focus in every text until it is turned off", () => {
  const chord = key("M", { code: "KeyM", ctrlKey: true, shiftKey: true });
  const [tab, other] = [createTabKey("darwin"), createTabKey("darwin")];

  expect(tab.switched(key("m", { code: "KeyM", ctrlKey: true }))).toBe(false);
  expect(tab.switched(chord)).toBe(true);
  expect(other.movesFocus(key("Tab"))).toBe(true);
  tab.switched(chord);
  expect(other.movesFocus(key("Tab"))).toBe(false);
});
