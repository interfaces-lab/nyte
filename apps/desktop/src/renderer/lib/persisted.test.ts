// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { Type } from "typebox";
import { afterEach, expect, test, vi } from "vitest";
import { persisted } from "./persisted.ts";

afterEach(() => localStorage.clear());

function changedElsewhere(key: string | null, value: string | null): void {
  if (key !== null) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
  window.dispatchEvent(
    new StorageEvent("storage", { key, newValue: value, storageArea: localStorage }),
  );
}

test("a value another window changes reads again here and tells whoever watches it", () => {
  const width = persisted("test.width", Type.Number(), 840);
  const watcher = vi.fn();

  width.subscribe(watcher);
  expect(width.get()).toBe(840);

  changedElsewhere("test.width", "1000");

  expect(watcher).toHaveBeenCalledTimes(1);
  expect(width.get()).toBe(1000);

  changedElsewhere("test.width", null);

  expect(watcher).toHaveBeenCalledTimes(2);
  expect(width.get()).toBe(840);
});

test("a change to another key leaves the value and its watchers alone, and a clear reaches it", () => {
  const wrap = persisted("test.wrap", Type.Boolean(), false);
  const watcher = vi.fn();

  wrap.set(true);
  wrap.subscribe(watcher);

  changedElsewhere("test.other", "1");

  expect(watcher).not.toHaveBeenCalled();
  expect(wrap.get()).toBe(true);

  localStorage.clear();
  changedElsewhere(null, null);

  expect(watcher).toHaveBeenCalledTimes(1);
  expect(wrap.get()).toBe(false);
});
