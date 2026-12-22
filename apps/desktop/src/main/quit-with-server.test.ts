import { expect, test } from "vitest";
import { quitWithServer } from "./quit-with-server.ts";

test("quitting stops the server once and then quits, and Cancel keeps both", async () => {
  const log: string[] = [];
  const quitted = Promise.withResolvers<void>();
  let mayQuit = false;
  const holdsQuit = quitWithServer({
    keepsServer: () => false,
    mayQuit: async () => mayQuit,
    stopServer: async () => void log.push("stop"),
    quit: () => {
      log.push(holdsQuit() ? "held" : "quit");
      quitted.resolve();
    },
  });

  expect(holdsQuit()).toBe(true);
  await new Promise(setImmediate);
  expect(log).toEqual([]);

  mayQuit = true;
  expect(holdsQuit()).toBe(true);
  expect(holdsQuit()).toBe(true);
  await quitted.promise;
  expect(log).toEqual(["stop", "quit"]);
});
