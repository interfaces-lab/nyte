import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { open } from "../src/connect/index.ts";
import { asked, fakeHost, suspend, tick } from "./fake-host.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

const UNSENT = {
  code: "unavailable",
  message: "Couldn't reach the Nyte server. Try again once it's connected.",
};
const UNANSWERED = {
  code: "unknown",
  message: "The connection dropped before the server answered, so this may have gone through.",
};

test("an owner's action waits out a redial, and is given up after 10 s instead of sent later, while a read waits on", async () => {
  const host = fakeHost();
  const connection = open(host.dial);
  const act = () => connection.call("activity.act", { id: "chat_a/task_1", action: "stop" });

  await tick(6000);
  host.sockets[0]?.close();
  const during = act();
  await tick(1000);
  await expect(during).resolves.toEqual({});

  await tick(6000);
  host.reachable = false;
  host.sockets.at(-1)?.close();
  const read = connection.call("chats.list", {});
  const leading = expect(
    connection.call("chats.read", { chat: "chat_a" }, { waits: false }),
  ).rejects.toMatchObject(UNSENT);
  const stop = expect(act()).rejects.toMatchObject(UNSENT);
  const remove = expect(connection.call("chats.delete", { chat: "chat_a" })).rejects.toMatchObject(
    UNSENT,
  );
  await tick(10_000);
  await Promise.all([leading, stop, remove]);

  const atOnce = expect(act()).rejects.toMatchObject(UNSENT);
  await tick();
  await atOnce;

  connection.wake();
  const woken = act();
  host.reachable = true;
  await tick(6000);
  await expect(woken).resolves.toEqual({});
  await expect(read).resolves.toEqual({});
  expect(host.sockets.reduce((sum, socket) => sum + asked(socket, "activity.act"), 0)).toBe(2);
  expect(asked(host.sockets.at(-1), "chats.delete")).toBe(0);
  expect(asked(host.sockets.at(-1), "chats.read")).toBe(0);
  connection.close();
});

test("an action still waiting when the machine sleeps isn't sent when it wakes", async () => {
  const host = fakeHost();
  const connection = open(host.dial);

  await tick(6000);
  host.reachable = false;
  host.sockets[0]?.close();
  const archive = expect(
    connection.call("chats.archive", { chat: "chat_a", archived: true }),
  ).rejects.toMatchObject(UNSENT);
  await tick(1000);
  suspend(37 * 60_000);
  host.reachable = true;
  connection.resume();
  await tick();
  await archive;
  expect(connection.state.get().kind).toBe("open");
  expect(asked(host.sockets.at(-1), "chats.archive")).toBe(0);
  connection.close();
});

test("an action the connection drops under says it may have gone through, and is repeated only soon after", async () => {
  const host = fakeHost();
  const { reply } = host;
  host.reply = (socket, request) => {
    if (request.method === "server.version") reply(socket, request);
  };
  const connection = open(host.dial);
  const remove = () => connection.call("chats.delete", { chat: "chat_a" });

  await tick(6000);
  const act = expect(
    connection.call("activity.act", { id: "chat_a/task_1", action: "stop" }),
  ).rejects.toMatchObject(UNANSWERED);
  const repeated = expect(remove()).rejects.toMatchObject(UNANSWERED);
  await tick();
  host.sockets[0]?.close();
  await tick(1000);
  await act;
  expect(asked(host.sockets.at(-1), "chats.delete")).toBe(1);
  host.reachable = false;
  host.sockets.at(-1)?.close();
  await tick(10_000);
  await repeated;

  host.reachable = true;
  await tick(6000);
  const asleep = expect(remove()).rejects.toMatchObject(UNANSWERED);
  await tick();
  suspend(37 * 60_000);
  connection.resume();
  await tick();
  await asleep;
  expect(asked(host.sockets.at(-1), "chats.delete")).toBe(0);
  connection.close();
});

test("a Stop that was sent keeps asking for its answer, which can hold the owner's message", async () => {
  const host = fakeHost();
  const { reply } = host;
  host.reply = (socket, request) => {
    if (request.method === "server.version") reply(socket, request);
  };
  const connection = open(host.dial);

  await tick(6000);
  const stop = connection.call("runs.stop", { chat: "chat_a", run: "run_1" });
  await tick();
  host.reachable = false;
  host.sockets[0]?.close();
  await tick(60_000);
  host.reachable = true;
  host.reply = reply;
  await tick(6000);
  await expect(stop).resolves.toEqual({});
  connection.close();
});

test("typing and edits to a document wait for the server, so none is left out", async () => {
  const host = fakeHost();
  const connection = open(host.dial);

  await tick(6000);
  host.reachable = false;
  host.sockets[0]?.close();
  const typed = connection.call("terminals.input", { id: "term_1", parts: [{ text: "echo " }] });
  await tick(60_000);
  host.reachable = true;
  await tick(6000);
  await expect(typed).resolves.toEqual({});
  connection.close();
});

test("a stream that starts something is given up after 10 s, instead of starting it later", async () => {
  const host = fakeHost();
  const connection = open(host.dial);

  await tick(6000);
  host.reachable = false;
  host.sockets[0]?.close();
  const run = connection.watch("tests.follow", { folder: "/repo" });
  const started = expect(run[Symbol.asyncIterator]().next()).rejects.toMatchObject(UNSENT);

  await tick(10_000);
  await started;
  host.reachable = true;
  await tick(6000);
  expect(asked(host.sockets.at(-1), "tests.follow")).toBe(0);
  connection.close();
});
