/* oxlint-disable unicorn/prefer-event-target -- it stands in for a Node stream or an Electron emitter, which are EventEmitters */
import { EventEmitter } from "node:events";
import { expect, test, vi } from "vitest";
import { holdSingleInstance } from "./single-instance.ts";

function fakeApp(locked: boolean) {
  return Object.assign(new EventEmitter(), {
    requestSingleInstanceLock: vi.fn(() => locked),
    exit: vi.fn(),
  });
}

test("a second copy of the app hands over to the first and leaves before it starts anything", () => {
  const app = fakeApp(false);
  const focus = vi.fn();

  expect(holdSingleInstance(app, focus)).toBe(false);
  expect(app.exit).toHaveBeenCalledWith(0);
  expect(app.listenerCount("second-instance")).toBe(0);
});

test("the first copy brings itself forward each time another is opened", () => {
  const app = fakeApp(true);
  const focus = vi.fn();

  expect(holdSingleInstance(app, focus)).toBe(true);
  expect(app.exit).not.toHaveBeenCalled();

  app.emit("second-instance");
  app.emit("second-instance");
  expect(focus).toHaveBeenCalledTimes(2);
});
