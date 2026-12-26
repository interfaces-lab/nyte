import type { Connection } from "@nyte-ai/sdk/connect";
import { BrowserWindow, dialog } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { resetElectron } from "../../test/fake-electron.ts";
import { serverQuestion } from "./server-question.ts";

afterEach(() => {
  resetElectron();
});

const LOST = {
  runs: [{ chat: "c", model: { provider: "claude-code" }, fate: "fails" }],
  terminals: [{ name: "pnpm dev" }],
  documents: [],
};

function connection(work: () => Promise<unknown>): Connection {
  const stub = {
    call: work,
    async *watch() {
      yield { providers: [{ id: "claude-code", name: "Claude Code" }] };
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the question reads only the server's work and its models
  return stub as unknown as Connection;
}

function answering(response: number) {
  const showMessageBox = vi.fn(async (..._asked: unknown[]) => ({ response }));

  Object.assign(dialog, { showMessageBox });

  return showMessageBox;
}

test("the question names what stops, on the window that asked, with Cancel as the default", async () => {
  const shown = answering(1);
  const window = new BrowserWindow({ show: false });
  const ask = serverQuestion(() => connection(async () => LOST));

  expect(await ask("update", window)).toBe(false);
  expect(shown).toHaveBeenCalledWith(
    window,
    expect.objectContaining({
      type: "warning",
      message: "Update the Nyte server?",
      detail: "This stops 1 Claude Code chat and the pnpm dev terminal.",
      buttons: ["Update Server", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    }),
  );
});

test("it asks even when nothing would be lost, or the server can't say", async () => {
  const shown = answering(0);
  const idle = { runs: [], terminals: [], documents: [] };

  expect(await serverQuestion(() => connection(async () => idle))("restart", null)).toBe(true);
  expect(shown).toHaveBeenLastCalledWith(
    expect.objectContaining({
      defaultId: 0,
    }),
  );

  const refused = connection(() => Promise.reject(new Error("unknown method server.work")));

  for (const link of [refused, undefined]) {
    expect(await serverQuestion(() => link)("stop", null)).toBe(true);
    expect(shown).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: "Stop the Nyte server?",
        detail: expect.stringContaining("Agents wait until you start it again or reopen Nyte."),
        defaultId: 1,
      }),
    );
  }
});

test("a quit asks while agents work or something would be lost, and not otherwise", async () => {
  const shown = answering(1);
  const quit = (work: () => Promise<unknown>) =>
    serverQuestion(() => connection(work))("quit", null);
  const idle = { runs: [], terminals: [], documents: [{ path: "/a" }] };
  const run = (chat: string, fate: string) => ({ chat, fate });

  expect(await quit(async () => idle)).toBe(true);
  expect(await quit(async () => ({ ...idle, runs: [run("a", "stops")] }))).toBe(true);
  expect(await quit(async () => Promise.reject(new Error("no answer")))).toBe(true);
  expect(await serverQuestion(() => undefined)("quit", null)).toBe(true);
  expect(shown).not.toHaveBeenCalled();

  expect(
    await quit(async () => ({ ...idle, runs: [run("a", "resumes"), run("b", "waits")] })),
  ).toBe(false);
  expect(shown).toHaveBeenLastCalledWith(
    expect.objectContaining({
      message: "Quit Nyte?",
      detail: "2 chats are working. Agents go on when you open Nyte again.",
      buttons: ["Quit Nyte", "Cancel"],
      defaultId: 0,
    }),
  );

  expect(
    await quit(async () => ({
      ...idle,
      runs: [run("a", "resumes")],
      terminals: [{ name: "pnpm dev" }],
    })),
  ).toBe(false);
  expect(shown).toHaveBeenLastCalledWith(
    expect.objectContaining({
      detail:
        "1 chat is working. This stops the pnpm dev terminal. Agents go on when you open Nyte again.",
      defaultId: 1,
    }),
  );
});

test("a second request while the question is up is dropped", async () => {
  const answer = Promise.withResolvers<{ response: number }>();
  const showMessageBox = vi.fn(() => answer.promise);

  Object.assign(dialog, { showMessageBox });
  const ask = serverQuestion(() => undefined);
  const first = ask("restart", null);

  expect(await ask("restart", null)).toBe(false);
  answer.resolve({ response: 0 });
  expect(await first).toBe(true);
  expect(showMessageBox).toHaveBeenCalledOnce();
});
