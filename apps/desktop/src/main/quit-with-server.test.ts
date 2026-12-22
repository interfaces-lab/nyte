import { expect, test } from "vitest";
import { quitWithServer } from "./quit-with-server.ts";

test("quitting stops the server once, and asks first only when the server says text is unsaved", async () => {
  const log: string[] = [];
  const quitted = Promise.withResolvers<void>();
  let mayDrop = false;
  const holdsQuit = quitWithServer({
    keepsServer: () => false,
    stopIfSaved: async () => {
      log.push("refused");

      return false;
    },
    mayDropChanges: async () => mayDrop,
    stopServer: async () => void log.push("stopped"),
    quit: () => {
      log.push(holdsQuit() ? "held" : "quit");
      quitted.resolve();
    },
  });

  expect(holdsQuit()).toBe(true);
  await new Promise(setImmediate);
  expect(log).toEqual(["refused"]);

  mayDrop = true;
  expect(holdsQuit()).toBe(true);
  expect(holdsQuit()).toBe(true);
  await quitted.promise;
  expect(log).toEqual(["refused", "refused", "stopped", "quit"]);
});
