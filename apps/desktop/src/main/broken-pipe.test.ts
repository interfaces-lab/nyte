/* oxlint-disable unicorn/prefer-event-target -- it stands in for a Node stream or an Electron emitter, which are EventEmitters */
import { EventEmitter } from "node:events";
import { expect, test } from "vitest";
import { surviveClosedPipe } from "./broken-pipe.ts";

function failure(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

test("output whose reader has gone is dropped, and any other write error still surfaces", () => {
  const stdout = new EventEmitter();

  expect(() => stdout.emit("error", failure("EPIPE"))).toThrow("EPIPE");

  surviveClosedPipe(stdout);
  expect(() => stdout.emit("error", failure("EPIPE"))).not.toThrow();
  expect(() => stdout.emit("error", failure("EIO"))).toThrow("EIO");
});
