import { ServerError } from "@nyte-ai/sdk/server";
import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  attachTerminalOutput,
  getTerminal,
  resetTerminalStore,
  terminalActions,
  terminalLabel,
} from "./terminal-store.ts";
import type { TerminalOutput } from "./terminal-store.ts";
import type { TerminalHost } from "./terminal-host.ts";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk } from "../layout/desk.ts";

const storage = new Map<string, string>();

vi.stubGlobal("window", {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
  addEventListener: () => undefined,
});

const { followTerminalTab, forgetTerminalTab, holdTerminalHost, launchTerminal, openJobTerminal } =
  await import("./terminal-tabs.ts");
const { TerminalPanel } = await import("./terminal-panel.tsx");
const { workbench } = await import("../workbench/store.ts");

const encoder = new TextEncoder();

function fakeSocket(path: string, protocol: string) {
  const listeners = new Map<string, ((event: { code?: number; data: unknown }) => void)[]>();
  const sent: Uint8Array[] = [];
  let closed = false;

  const emit = (type: string, event: { code?: number; data: unknown }): void => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };

  const socket: LaneSocket = {
    binaryType: "blob",
    send: (data) => sent.push(Uint8Array.from(data)),
    close: () => {
      if (closed) return;
      closed = true;
      emit("close", { code: 1000, data: undefined });
    },
    addEventListener: (
      type: string,
      listener: (event: { code?: number; data: unknown }) => void,
    ) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
  };

  const frame = (bytes: Uint8Array): void =>
    emit("message", {
      data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    });

  return {
    path,
    protocol,
    socket,
    sent,
    get closed() {
      return closed;
    },
    open: () => emit("open", { data: undefined }),
    welcome: () => frame(Uint8Array.of(0x81)),
    screen(epoch: number, offset: number, size: number, screen: Uint8Array) {
      const out = new Uint8Array(25 + screen.length);
      const view = new DataView(out.buffer);
      out[0] = 0x14;
      view.setBigInt64(1, BigInt(epoch), true);
      view.setBigInt64(9, BigInt(offset), true);
      view.setBigInt64(17, BigInt(size), true);
      out.set(screen, 25);
      frame(out);
    },
    history(bytes: Uint8Array) {
      const out = new Uint8Array(1 + bytes.length);
      out[0] = 0x15;
      out.set(bytes, 1);
      frame(out);
    },
    snapshot(epoch: number, offset: number, screen = new Uint8Array()) {
      const out = new Uint8Array(17 + screen.length);
      const view = new DataView(out.buffer);
      out[0] = 0x10;
      view.setBigInt64(1, BigInt(epoch), true);
      view.setBigInt64(9, BigInt(offset), true);
      out.set(screen, 17);
      frame(out);
    },
    data(offset: number, text: string) {
      const bytes = encoder.encode(text);
      const out = new Uint8Array(9 + bytes.length);
      out[0] = 0x11;
      new DataView(out.buffer).setBigInt64(1, BigInt(offset), true);
      out.set(bytes, 9);
      frame(out);
    },
    size(columns: number, rows: number, flags: number, name: string) {
      const named = encoder.encode(name);
      const out = new Uint8Array(6 + named.length);
      const view = new DataView(out.buffer);
      out[0] = 0x12;
      view.setUint16(1, columns, true);
      view.setUint16(3, rows, true);
      out[5] = flags;
      out.set(named, 6);
      frame(out);
    },
    exit(code: number | null) {
      const out = new Uint8Array(14);
      const view = new DataView(out.buffer);
      out[0] = 0x13;
      out[1] = code === null ? 0 : 1;
      view.setInt32(2, code ?? 0, true);
      view.setBigInt64(6, 1n, true);
      frame(out);
      closed = true;
      emit("close", { code: 1000, data: undefined });
    },
    drop(code: number) {
      closed = true;
      emit("close", { code, data: undefined });
    },
    hello() {
      const hello = sent[0];

      if (hello?.[0] !== 0x01) throw new Error("no HELLO sent");
      const view = new DataView(hello.buffer);
      const clientLength = hello[33] ?? 0;
      const client = new TextDecoder().decode(hello.subarray(34, 34 + clientLength));
      const nameLength = hello[34 + clientLength] ?? 0;
      const terminal = new TextDecoder().decode(hello.subarray(35 + clientLength + nameLength));

      return {
        terminal,
        client,
        epoch: Number(view.getBigInt64(17, true)),
        after: Number(view.getBigInt64(25, true)),
      };
    },
    sizes() {
      return sent
        .filter((message) => message[0] === 0x12)
        .map((message) => {
          const view = new DataView(message.buffer);

          return {
            columns: view.getUint16(1, true),
            rows: view.getUint16(3, true),
            mode: ["request", "take", "give"][message[5] ?? 0],
          };
        });
    },
  };
}

type FakeSocket = ReturnType<typeof fakeSocket>;

function fakeHost(answers: Partial<Record<string, (params: unknown) => unknown>> = {}) {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  const sockets: FakeSocket[] = [];

  const host: TerminalHost = {
    name: "Mac",
    open: (path, protocol) => {
      const socket = fakeSocket(path, protocol);
      sockets.push(socket);

      return socket.socket;
    },
    connection: {
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the terminal calls the store makes.
      call: (async (method: string, params: unknown) => {
        calls.push({ method, params });
        const answer = answers[method];

        if (answer !== undefined) return answer(params);

        if (method === "terminals.connect") {
          return { ticket: "AAAAAAAAAAAAAAAAAAAAAA", expires: "" };
        }

        return { cursor: "c" };
      }) as TerminalHost["connection"]["call"],
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub: one event, the answer the test gives.
      watch: async function* (method: string, params: unknown) {
        calls.push({ method, params });
        yield answers[method]?.(params);
      } as unknown as TerminalHost["connection"]["watch"],
      supports: () => true,
    },
  };

  return {
    host,
    calls,
    sockets,
    called: (method: string) => calls.filter((call) => call.method === method),
    async socket(index: number): Promise<FakeSocket> {
      await vi.waitFor(() => expect(sockets[index]).toBeDefined());
      const socket = sockets[index];

      if (socket === undefined) throw new Error("no socket");

      return socket;
    },
  };
}

function sink() {
  const decoder = new TextDecoder();
  let contents = "";
  const restored: number[] = [];
  const backfilled: string[] = [];
  const sizes: string[] = [];

  return {
    get contents() {
      return contents;
    },
    restored,
    backfilled,
    sizes,
    restore(snapshot: Uint8Array, size: number) {
      restored.push(snapshot.length);
      backfilled.push(`restore ${String(snapshot.length)} of ${String(size)}`);
      contents = "";
    },
    backfill(bytes: Uint8Array) {
      backfilled.push(`backfill ${String(bytes.length)} after ${contents}`);
    },
    write(data: Uint8Array) {
      contents += decoder.decode(data, { stream: true });
    },
    size(columns: number, rows: number) {
      sizes.push(`${String(columns)}x${String(rows)}`);
    },
    update() {},
    visible: () => false,
    dispose() {},
  } satisfies TerminalOutput & {
    readonly contents: string;
    readonly restored: number[];
    readonly backfilled: string[];
    readonly sizes: string[];
  };
}

let index = 0;

function ids() {
  index += 1;

  return {
    id: `tab-${String(index)}`,
    terminal: `term_0000000${String(index)}-0000-4000-8000-000000000000`,
  };
}

async function openShell(host: TerminalHost) {
  const { id, terminal } = ids();
  await terminalActions.open({ id, host, terminal, folder: "/repo" });

  return { id, terminal };
}

beforeEach(() => {
  storage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  resetTerminalStore();
});

describe("shell terminals", () => {
  test("starts a shell in the folder, follows it over /api/data, takes typing and asks for the view's size", async () => {
    const fake = fakeHost();
    const output = sink();
    const { id, terminal } = await openShell(fake.host);
    attachTerminalOutput(id, output);

    expect(fake.called("terminals.start")).toEqual([
      {
        method: "terminals.start",
        params: { id: terminal, folder: "/repo", columns: 80, rows: 24 },
      },
    ]);
    terminalActions.resize(id, 120, 40);
    const socket = await fake.socket(0);
    expect([socket.path, socket.protocol]).toEqual(["/api/data", "nyte.data.terminal.v1"]);
    socket.open();
    expect(socket.hello()).toEqual({ terminal, client: id, epoch: 0, after: -1 });
    socket.welcome();
    socket.size(80, 24, 0, "server");
    socket.snapshot(7, 0);
    socket.size(120, 40, 3, "Mac");
    socket.data(0, "$ ");

    expect(socket.sizes()).toEqual([{ columns: 120, rows: 40, mode: "request" }]);
    expect(output.restored).toEqual([0]);
    expect(output.sizes).toEqual(["80x24", "120x40"]);
    expect(output.contents).toBe("$ ");
    expect(getTerminal(id)).toMatchObject({
      kind: "shell",
      state: { kind: "running" },
      size: { columns: 120, rows: 40, yours: true, owner: "Mac", settled: true },
    });

    await terminalActions.write(id, encoder.encode("ls\r"));
    expect(fake.called("terminals.write")).toEqual([
      { method: "terminals.write", params: { id: terminal, data: "ls\r" } },
    ]);
  });

  test("asks for the screen first and hands the scrollback behind it to the view, between the output", async () => {
    const fake = fakeHost();
    const output = sink();
    const { id } = await openShell(fake.host);
    attachTerminalOutput(id, output);
    const socket = await fake.socket(0);
    socket.open();
    socket.welcome();
    socket.screen(7, 0, 30, new Uint8Array(10));
    socket.data(0, "$ ");
    socket.history(new Uint8Array(12));
    socket.history(new Uint8Array(8));

    expect(fake.called("terminals.connect")).toEqual([
      { method: "terminals.connect", params: { stream_history: true } },
    ]);
    expect(output.backfilled).toEqual([
      "restore 10 of 30",
      "backfill 12 after $ ",
      "backfill 8 after $ ",
    ]);
  });

  test("what is typed while the shell starts reaches it once it runs", async () => {
    let started: (() => void) | undefined;
    const fake = fakeHost({
      "terminals.start": () =>
        new Promise((resolve) => {
          started = () => resolve({ cursor: "c" });
        }),
    });
    const { id, terminal } = ids();
    const opening = terminalActions.open({ id, host: fake.host, terminal, folder: "/repo" });

    await terminalActions.write(id, encoder.encode("e"));
    await terminalActions.write(id, encoder.encode("cho\r"));
    expect(fake.called("terminals.write")).toEqual([]);
    await vi.waitFor(() => expect(started).toBeDefined());
    started?.();
    await opening;
    await vi.waitFor(() => expect(fake.called("terminals.write")).toHaveLength(1));
    expect(fake.called("terminals.write")[0]?.params).toEqual({ id: terminal, data: "echo\r" });
  });

  test("keys typed while a write is out go together in the next one", async () => {
    const answers: PromiseWithResolvers<object>[] = [];
    let called = Promise.withResolvers<void>();
    const fake = fakeHost({
      "terminals.write": () => {
        const answer = Promise.withResolvers<object>();

        answers.push(answer);
        called.resolve();

        return answer.promise;
      },
    });
    const { id, terminal } = await openShell(fake.host);
    const first = terminalActions.write(id, encoder.encode("l"));

    await called.promise;
    called = Promise.withResolvers();
    const typed = ["s", " ", "-", "a", "\r"].map((key) =>
      terminalActions.write(id, encoder.encode(key)),
    );

    answers[0]?.resolve({});
    await first;
    await called.promise;
    answers[1]?.resolve({});
    await Promise.all(typed);

    expect(fake.called("terminals.write").map((call) => call.params)).toEqual([
      { id: terminal, data: "l" },
      { id: terminal, data: "s -a\r" },
    ]);
  });

  test("a dropped stream resumes right after the last byte applied and asks for the size again", async () => {
    vi.useFakeTimers();
    const fake = fakeHost();
    const output = sink();
    const { id } = await openShell(fake.host);
    attachTerminalOutput(id, output);
    terminalActions.resize(id, 100, 30);
    const first = await fake.socket(0);
    first.open();
    first.welcome();
    first.snapshot(5, 10);
    first.data(10, "hello");
    first.drop(1006);

    expect(getTerminal(id)).toMatchObject({ state: { kind: "lost" } });
    await vi.advanceTimersByTimeAsync(300);
    const second = await fake.socket(1);
    second.open();
    expect(second.hello()).toMatchObject({ epoch: 5, after: 15 });
    second.welcome();
    second.data(15, " world");

    expect(output.contents).toBe("hello world");
    expect(second.sizes()).toEqual([{ columns: 100, rows: 30, mode: "request" }]);
    expect(getTerminal(id)).toMatchObject({ state: { kind: "running" } });
  });

  test("a refresh restores a fresh screen and keeps the old lane until the new one owns the size", async () => {
    const fake = fakeHost();
    const output = sink();
    const { id, terminal } = await openShell(fake.host);
    attachTerminalOutput(id, output);
    terminalActions.resize(id, 100, 30);
    const old = await fake.socket(0);
    old.open();
    old.welcome();
    old.snapshot(5, 10);
    old.size(100, 30, 3, "Mac");
    old.data(10, "drifted");

    terminalActions.refresh(id);
    const fresh = await fake.socket(1);
    fresh.open();
    expect(fresh.hello()).toEqual({ terminal, client: id, epoch: 0, after: -1 });
    old.data(17, "stale");
    fresh.welcome();
    fresh.snapshot(5, 17, encoder.encode("screen"));
    fresh.size(100, 30, 1, "Mac");

    expect(output.restored).toEqual([0, 6]);
    expect(output.contents).toBe("");
    expect(fresh.sizes()).toEqual([{ columns: 100, rows: 30, mode: "request" }]);
    expect(old.closed).toBe(false);
    fresh.size(100, 30, 3, "Mac");
    expect(old.closed).toBe(true);
    fresh.data(17, "$ ");

    expect(output.contents).toBe("$ ");
    expect(fake.sockets).toHaveLength(2);
    expect(getTerminal(id)).toMatchObject({
      state: { kind: "running" },
      size: { columns: 100, rows: 30, yours: true, settled: true },
    });
  });

  test("a stopping server resets the lane, and the shell follows the next server's", async () => {
    vi.useFakeTimers();
    const terminals: { readonly id: string }[] = [];
    const fake = fakeHost({ "terminals.watch": () => ({ cursor: "c", terminals }) });
    const { id, terminal } = await openShell(fake.host);
    const before = await fake.socket(0);

    terminals.push({ id: terminal });
    before.open();
    before.welcome();
    before.drop(4012);
    expect(getTerminal(id)).toMatchObject({ state: { kind: "lost" } });
    await vi.advanceTimersByTimeAsync(300);

    const after = await fake.socket(1);
    after.open();
    after.welcome();
    after.snapshot(6, 0);
    expect(getTerminal(id)).toMatchObject({ state: { kind: "running" } });
  });

  test("a shell the server no longer has fails, and Try Again starts one under the same ID", async () => {
    vi.useFakeTimers();
    const fake = fakeHost({ "terminals.watch": () => ({ cursor: "c", terminals: [] }) });
    const { id, terminal } = await openShell(fake.host);
    const socket = await fake.socket(0);
    socket.open();
    socket.welcome();
    terminalActions.resize(id, 120, 40);
    socket.drop(4012);
    await vi.advanceTimersByTimeAsync(0);

    expect(getTerminal(id)).toMatchObject({
      state: { kind: "failed", message: "This terminal was closed on the server." },
    });
    await terminalActions.restart({ id, host: fake.host, folder: "/repo" });
    expect(fake.called("terminals.start").map((call) => call.params)).toEqual([
      { id: terminal, folder: "/repo", columns: 80, rows: 24 },
      { id: terminal, folder: "/repo", columns: 120, rows: 40 },
    ]);
    await fake.socket(1);
    expect(getTerminal(id)).toMatchObject({ state: { kind: "running" } });
  });

  test("an exited shell says its code and restarts in place with terminals.rerun", async () => {
    const fake = fakeHost();
    const { id, terminal } = await openShell(fake.host);
    const first = await fake.socket(0);
    first.open();
    first.welcome();
    first.snapshot(1, 0);
    first.exit(2);

    expect(getTerminal(id)).toMatchObject({ state: { kind: "exited", exitCode: 2 } });
    await terminalActions.restart({ id, host: fake.host, folder: "/repo" });
    expect(fake.called("terminals.rerun").map((call) => call.params)).toEqual([{ id: terminal }]);
    const second = await fake.socket(1);
    second.open();
    expect(second.hello()).toMatchObject({ after: -1 });
    expect(getTerminal(id)).toMatchObject({ state: { kind: "running" } });
  });

  test("a shell that ended with its server starts again by itself, and one that exited doesn't", async () => {
    const fake = fakeHost();
    const { id, terminal } = await openShell(fake.host);
    const first = await fake.socket(0);
    first.open();
    first.welcome();
    first.snapshot(1, 0);
    first.exit(null);
    const second = await fake.socket(1);
    second.open();

    expect(fake.called("terminals.rerun").map((call) => call.params)).toEqual([{ id: terminal }]);
    expect(getTerminal(id)).toMatchObject({ state: { kind: "running" } });
    second.welcome();
    second.snapshot(1, 0);
    second.exit(0);
    expect(fake.called("terminals.rerun")).toHaveLength(1);
    expect(getTerminal(id)).toMatchObject({ state: { kind: "exited", exitCode: 0 } });
  });

  test("closing a shell stops it and removes it from the server", async () => {
    const fake = fakeHost();
    const { id, terminal } = await openShell(fake.host);
    const socket = await fake.socket(0);
    socket.open();

    await terminalActions.close(id);
    expect(fake.calls.slice(-2)).toEqual([
      { method: "terminals.stop", params: { id: terminal } },
      { method: "terminals.remove", params: { id: terminal } },
    ]);
    expect(socket.closed).toBe(true);
    expect(getTerminal(id)).toBeUndefined();
  });

  test("closing a shell the server has already dropped still closes the tab", async () => {
    const fake = fakeHost({
      "terminals.stop": () => {
        throw new ServerError("not_found", "no such terminal");
      },
      "terminals.remove": () => {
        throw new ServerError("not_found", "no such terminal");
      },
    });
    const { id } = await openShell(fake.host);

    await terminalActions.close(id);
    expect(getTerminal(id)).toBeUndefined();
  });

  test("a shell is busy only while a program other than the shell has the terminal", async () => {
    let busy = true;
    const fake = fakeHost({
      "terminals.watch": () => ({ cursor: "c", terminals: [{ id: terminal, busy }] }),
    });
    const { id, terminal } = await openShell(fake.host);

    expect(await terminalActions.idle(id)).toBe(false);
    busy = false;
    expect(await terminalActions.idle(id)).toBe(true);
  });

  test("while another device owns the size, typing takes it back", async () => {
    const fake = fakeHost();
    const { id } = await openShell(fake.host);
    terminalActions.resize(id, 100, 30);
    const socket = await fake.socket(0);
    socket.open();
    socket.welcome();
    socket.snapshot(1, 0);
    socket.size(40, 20, 2, "iPhone");

    expect(getTerminal(id)).toMatchObject({
      size: { columns: 40, rows: 20, yours: false, owner: "iPhone", settled: true },
    });
    terminalActions.claim(id);
    expect(socket.sizes().at(-1)).toEqual({ columns: 100, rows: 30, mode: "take" });
  });

  test("the line about its size names the other device, or another window of this one", async () => {
    const fake = fakeHost();
    const { id, terminal } = await openShell(fake.host);
    const socket = await fake.socket(0);
    const shown = () =>
      renderToStaticMarkup(
        createElement(TerminalPanel, {
          tabId: id,
          terminal,
          owner: "user",
          folder: "/repo",
          host: fake.host,
          visible: true,
        }),
      );

    socket.open();
    socket.welcome();
    socket.size(40, 20, 2, "iPhone");
    expect(shown()).toContain("Sized for iPhone");
    socket.size(40, 20, 2, "Mac");
    expect(shown()).toContain("Sized for another window");
  });

  test("the program's title names the tab", async () => {
    const fake = fakeHost();
    const { id } = await openShell(fake.host);

    terminalActions.title(id, "vim\u0007 notes.md");
    expect(getTerminal(id)?.title).toBe("vim notes.md");
  });

  test("a rename is the server's: the tab takes the title terminals.watch reports, after a reload too", async () => {
    let title: string | undefined = "dev server";
    const { id, terminal } = ids();
    const fake = fakeHost({
      "terminals.watch": () => ({ cursor: "c", terminals: [{ id: terminal, busy: false, title }] }),
      "terminals.rename": (params) => {
        const asked =
          typeof params === "object" && params !== null && "title" in params
            ? params.title
            : undefined;
        title = asked === "" || typeof asked !== "string" ? undefined : asked;

        return { cursor: "c" };
      },
    });
    await terminalActions.open({ id, host: fake.host, terminal, folder: "/repo" });

    await vi.waitFor(() => expect(getTerminal(id)?.name).toBe("dev server"));
    terminalActions.title(id, "vim");
    expect(terminalLabel(getTerminal(id)!)).toBe("dev server");

    await terminalActions.rename(id, "");
    expect(terminalLabel(getTerminal(id)!)).toBe("vim");
  });
});

describe("job terminals", () => {
  test("a job opens read-only: it follows the job's terminal, never asks for a size and takes no typing", async () => {
    const fake = fakeHost();
    const output = sink();
    const { id, terminal } = ids();

    terminalActions.openJob({ id, host: fake.host, terminal, title: "pnpm test" });
    attachTerminalOutput(id, output);
    terminalActions.resize(id, 100, 30);
    const socket = await fake.socket(0);
    socket.open();
    expect(socket.hello()).toMatchObject({ terminal, client: id });
    socket.welcome();
    socket.snapshot(3, 0);
    socket.data(0, "ok");
    await terminalActions.write(id, encoder.encode("x"));

    expect(output.contents).toBe("ok");
    expect(socket.sizes()).toEqual([]);
    expect(fake.called("terminals.write")).toEqual([]);
    expect(fake.called("terminals.start")).toEqual([]);
    expect(getTerminal(id)).toMatchObject({
      kind: "job",
      title: "pnpm test",
      stream: { kind: "connected" },
      state: { kind: "running" },
    });

    socket.exit(-1);
    expect(getTerminal(id)).toMatchObject({ state: { kind: "exited", exitCode: -1 } });
  });

  test("a job's tab follows it again after a reload, titled with the command, and reads Stopped once it is", async () => {
    const { id, terminal } = ids();
    const fake = fakeHost({
      "terminals.watch": () => ({
        cursor: "c",
        terminals: [{ id: terminal, command: "pnpm dev" }],
      }),
    });
    const shown = () =>
      renderToStaticMarkup(
        createElement(TerminalPanel, {
          tabId: id,
          terminal,
          owner: "job",
          folder: "/repo",
          host: fake.host,
          visible: true,
        }),
      );

    followTerminalTab("/repo", fake.host, { id, terminal, owner: "job" });
    await vi.waitFor(() => expect(getTerminal(id)).toMatchObject({ title: "pnpm dev" }));
    expect(shown()).toContain("Working");
    const socket = await fake.socket(0);

    socket.open();
    socket.welcome();
    socket.exit(-1);
    expect(shown()).toContain("Stopped");
  });

  test("a job the server no longer has says so", async () => {
    vi.useFakeTimers();
    const fake = fakeHost({ "terminals.watch": () => ({ cursor: "c", terminals: [] }) });
    const { id, terminal } = ids();

    terminalActions.openJob({ id, host: fake.host, terminal, title: "sleep" });
    const socket = await fake.socket(0);
    socket.open();
    socket.drop(4012);
    await vi.advanceTimersByTimeAsync(0);
    expect(getTerminal(id)).toMatchObject({
      stream: { kind: "failed", message: "The server no longer has this job." },
    });
  });
});

describe("terminal tabs", () => {
  test("opening a job twice shows the tab it already has", () => {
    const fake = fakeHost();
    const job = { terminal: "term_00000000-0000-4000-8000-0000000000aa", title: "pnpm dev" };

    const first = openJobTerminal("/jobs", fake.host, job);
    workbench.dispatch("/jobs", { kind: "toggle" });
    const second = openJobTerminal("/jobs", fake.host, job);

    expect(second).toBe(first);
    expect(workbench.getView("/jobs")).toMatchObject({ active: first, expanded: true });
    expect(workbench.getView("/jobs").tabs).toEqual([
      { id: first, kind: "terminal", terminal: job.terminal, owner: "job" },
    ]);
  });

  test("a shell the server's workbench holds leaves no note for another window to open", async () => {
    let desk: Desk = { id: "main", label: "Main", revision: 1, tabs: [], benches: [] };
    const listeners = new Set<() => void>();
    const disconnect = workbench.connect({
      subscribe: (listener) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
      getSnapshot: () => ({ status: "ready", desk, pending: 0 }),
      change: (ops) => {
        const result = applyDeskOps(desk, ops);

        if (result.kind === "error") return false;
        desk = result.desk;
        for (const listener of listeners) listener();

        return true;
      },
      flushed: () => Promise.resolve(),
      close: () => undefined,
    });

    launchTerminal("/first");
    expect(workbench.getView("/first").tabs).toHaveLength(1);
    await vi.waitFor(() =>
      expect(JSON.parse(storage.get("nyte.terminal.shells") ?? "{}")).toEqual({}),
    );
    disconnect();
  });

  test("a new shell joins the workbench once the server has started its terminal, and one that fails to start never does", async () => {
    let started: (() => void) | undefined;
    const fake = fakeHost({
      "terminals.start": () =>
        new Promise((resolve) => {
          started = () => resolve({ cursor: "c" });
        }),
    });
    const release = holdTerminalHost("/started", fake.host);
    const id = launchTerminal("/started");

    expect(workbench.getView("/started").tabs).toEqual([]);
    await vi.waitFor(() => expect(started).toBeDefined());
    started?.();
    await vi.waitFor(() => expect(workbench.getView("/started").active).toBe(id));
    expect(fake.called("terminals.start")).toHaveLength(1);

    const failing = fakeHost({
      "terminals.start": () => Promise.reject(new Error("no shell")),
    });
    const stop = holdTerminalHost("/failed", failing.host);
    const lost = launchTerminal("/failed");

    await vi.waitFor(() => expect(getTerminal(lost)).toBeUndefined());
    expect(workbench.getView("/failed").tabs).toEqual([]);
    stop();
    release();
  });

  test("shells are kept with their folder across a reload, on the tab it showed, and a closed one is forgotten", async () => {
    const kept = launchTerminal("/shells");
    const closed = launchTerminal("/shells");
    forgetTerminalTab("/shells", closed);
    const shell = workbench.getView("/shells").tabs.find((tab) => tab.id === kept);

    vi.resetModules();
    const reloaded = await import("./terminal-tabs.ts");
    const store = await import("../workbench/store.ts");
    reloaded.restoreTerminalTabs("/shells");

    expect(store.workbench.getView("/shells")).toMatchObject({
      tabs: [shell],
      active: kept,
      expanded: true,
    });
  });
});
