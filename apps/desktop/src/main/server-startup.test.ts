import { expect, test } from "vitest";
import type { ServerStart } from "./server-process.ts";
import { devServer, startServer } from "./server-startup.ts";

const FAILED: ServerStart = { kind: "failed", message: "the socket is held" };

const RUNNING: ServerStart = {
  kind: "running",
  status: {
    state: "running",
    version: "1.2.3",
    build: "aaa",
    thisBuild: "aaa",
    engine: "not_connected",
  },
};

function launch(answers: readonly ServerStart[]) {
  const oldHost = Promise.withResolvers<boolean>();
  const runtime = Promise.withResolvers<boolean>();
  const seen: string[] = [];
  const started = startServer({
    start: async () => {
      const answer = answers[seen.length] ?? FAILED;

      seen.push("start");

      return answer;
    },
    oldHostRetired: oldHost.promise,
    runtimeRuns: runtime.promise,
    restartOnOwnRuntime: async () => {
      seen.push("restart");
    },
  });

  return { oldHost, runtime, seen, started };
}

test("the server starts before launchctl and the runtime check have answered", async () => {
  const { oldHost, runtime, seen, started } = launch([RUNNING]);

  expect(seen).toEqual(["start"]);
  runtime.resolve(true);
  await expect(started).resolves.toBe(RUNNING);
  oldHost.resolve(false);
  expect(seen).toEqual(["start"]);
});

test("a start that failed while an old host held the socket is made again once it is off", async () => {
  const { oldHost, runtime, seen, started } = launch([FAILED, RUNNING]);

  runtime.resolve(true);
  oldHost.resolve(true);
  await expect(started).resolves.toBe(RUNNING);
  expect(seen).toEqual(["start", "start"]);
});

test("a start that failed with no old host to blame isn't made again", async () => {
  const { oldHost, runtime, seen, started } = launch([FAILED]);

  runtime.resolve(false);
  oldHost.resolve(false);
  await expect(started).resolves.toBe(FAILED);
  expect(seen).toEqual(["start"]);
});

test("a server given a runtime macOS won't run is restarted on the app's own", async () => {
  const { oldHost, runtime, seen, started } = launch([RUNNING]);

  oldHost.resolve(false);
  runtime.resolve(false);
  await started;
  expect(seen).toEqual(["start", "restart"]);
});

test("a development build runs the nyte the dev script built, on the Node on PATH", () => {
  expect(devServer({ NYTE_EXECUTABLE: "/repo/server/nyte" }, "/tmp/home")).toEqual({
    nyte: "/repo/server/nyte",
    nyteHome: "/tmp/home",
    node: undefined,
  });
  expect(devServer({}, "/tmp/home")).toBeUndefined();
  expect(devServer({ NYTE_EXECUTABLE: "" }, "/tmp/home")).toBeUndefined();
});
