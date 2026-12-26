import { expect, test } from "vitest";
import { quitWithServer } from "./quit-with-server.ts";

function setup({ stops = true } = {}) {
  const log: string[] = [];
  const installed = Promise.withResolvers<void>();
  const quitting = quitWithServer({
    stopServer: async () => {
      log.push("stop");

      return stops;
    },
    failed: (cause) => log.push(String(cause)),
    installUpdate: () => installed.promise,
    quit: () => {
      log.push(quitting.holds() ? "held" : "quit");
    },
  });

  return { quitting, log, installed };
}

const settled = (): Promise<unknown> => new Promise(setImmediate);

test("a canceled quit keeps Nyte open, and the next one asks again", async () => {
  const { quitting, log } = setup({ stops: false });

  expect(quitting.going()).toBe(false);
  expect(quitting.holds()).toBe(true);
  expect(quitting.going()).toBe(true);
  await settled();
  expect(quitting.going()).toBe(false);
  expect(quitting.holds()).toBe(true);
  await settled();
  expect(log).toEqual(["stop", "stop"]);
});

test("a quit that fails says so, keeps Nyte open, and can be tried again", async () => {
  const log: string[] = [];
  let fails = true;
  const quitting = quitWithServer({
    stopServer: async () => {
      if (fails) throw new Error("The window is gone.");

      return true;
    },
    failed: (cause) => log.push(String(cause)),
    installUpdate: async () => undefined,
    quit: () => log.push("quit"),
  });

  quitting.holds();
  await settled();
  expect(quitting.going()).toBe(false);
  fails = false;
  expect(quitting.holds()).toBe(true);
  await settled();
  expect(log).toEqual(["Error: The window is gone.", "quit"]);
});

test("quitting stops the server once, then installs, and stops it again if Nyte survives", async () => {
  const { quitting, log, installed } = setup();

  expect(quitting.holds()).toBe(true);
  expect(quitting.holds()).toBe(true);
  await settled();
  expect(quitting.holds(), "a second quit doesn't wait for the install").toBe(false);

  installed.resolve();
  await settled();
  expect(log).toEqual(["stop", "quit"]);

  expect(quitting.holds()).toBe(true);
  await settled();
  expect(log).toEqual(["stop", "quit", "stop", "quit"]);
});

test("Nyte coming back leaves the server running, but not once the owner is quitting", () => {
  const { quitting, log } = setup();

  expect(() =>
    quitting.comeBack(() => {
      throw new Error("read-only");
    }),
  ).toThrow("read-only");
  expect(quitting.comeBack(() => log.push(String(quitting.holds())))).toBe(true);
  expect(log).toEqual(["false"]);

  const owner = setup();

  owner.quitting.holds();
  expect(owner.quitting.comeBack(() => owner.log.push("came back"))).toBe(false);
  expect(owner.log).toEqual(["stop"]);
});
