import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import "../theme/tokens.stylex.ts";
import type { TerminalHost } from "./terminal-host.ts";
import { mountTerminal } from "./terminal-runtime.ts";
import { terminalActions } from "./terminal-store.ts";

const ID = "hidden-terminal";

const encoder = new TextEncoder();

const decoder = new TextDecoder();

function hurryLongWaits(): void {
  const wait = window.setTimeout.bind(window);
  const now = performance.now.bind(performance);
  let skipped = 0;

  performance.now = () => now() + skipped;
  Object.assign(window, {
    setTimeout: (run: () => void, ms = 0) =>
      ms < 20_000
        ? wait(run, ms)
        : wait(() => {
            skipped += ms;
            run();
          }, 50),
  });
}

function countEmulators(): () => number {
  const instantiate = WebAssembly.instantiate.bind(WebAssembly);
  let opened = 0;

  Object.assign(WebAssembly, {
    instantiate: async (module: WebAssembly.Module, imports: WebAssembly.Imports) => {
      const instance = await instantiate(module, imports);

      if ("memory" in instance.exports) opened += 1;

      return instance;
    },
  });

  return () => opened;
}

function fakeLane(): { readonly socket: LaneSocket; readonly print: (text: string) => void } {
  const heard: ((event: { readonly data: unknown }) => void)[] = [];
  let offset = 0;

  const frame = (type: number, size: number, fill: (view: DataView<ArrayBuffer>) => void): void => {
    const view = new DataView(new ArrayBuffer(size));
    view.setUint8(0, type);
    fill(view);
    for (const listener of heard) listener({ data: view.buffer });
  };

  const addEventListener: LaneSocket["addEventListener"] = (
    type: "open" | "close" | "message",
    listener: (event: { readonly code?: number; readonly data: unknown }) => void,
  ): void => {
    if (type === "message") heard.push(listener);
    if (type === "open") queueMicrotask(() => listener({ data: undefined }));
  };

  return {
    socket: {
      binaryType: "arraybuffer",
      send(data) {
        if (data[0] !== 0x01) return;
        frame(0x81, 1, () => undefined);
        frame(0x10, 17, (view) => {
          view.setBigInt64(1, 1n, true);
          view.setBigInt64(9, 0n, true);
        });
      },
      close: () => undefined,
      addEventListener,
    },
    print(text) {
      const bytes = encoder.encode(text);

      frame(0x11, 9 + bytes.length, (view) => {
        view.setBigInt64(1, BigInt(offset), true);
        new Uint8Array(view.buffer).set(bytes, 9);
      });
      offset += bytes.length;
    },
  };
}

function writtenText(params: unknown): string {
  return typeof params === "object" &&
    params !== null &&
    "data" in params &&
    typeof params.data === "string"
    ? params.data
    : "";
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

async function until(done: () => boolean, what: string): Promise<void> {
  for (let frame = 0; frame < 600; frame += 1) {
    if (done()) return;
    await nextFrame();
  }

  throw new Error(`Timed out waiting for ${what}: ${window.fixtureFailure ?? "no error"}`);
}

export async function run(): Promise<string> {
  hurryLongWaits();
  const emulators = countEmulators();
  const lane = fakeLane();
  const replies: string[] = [];
  const connection = {
    call: (method: string, params: unknown): Promise<unknown> => {
      if (method === "terminals.write") replies.push(writtenText(params));

      return Promise.resolve(
        method === "terminals.connect" ? { ticket: "AAAAAAAAAAAAAAAAAAAAAA", expires: "" } : {},
      );
    },
    async *watch() {
      yield* [];
    },
    supports: () => false,
  };

  const host: TerminalHost = {
    name: "Mac",
    open: () => lane.socket,
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the few calls a shell makes
    connection: connection as unknown as TerminalHost["connection"],
  };

  const container = document.createElement("div");
  container.style.cssText = "position:relative;width:640px;height:400px;display:flex;";
  document.body.append(container);

  await terminalActions.open({ id: ID, host, terminal: "term_1", folder: "/tmp" });
  const picture = (): string => container.querySelector("canvas")?.toDataURL() ?? "";
  const settled = async (): Promise<string> => {
    let last = picture();

    for (let same = 0; same < 10; same += 1) {
      await nextFrame();
      const next = picture();

      if (next !== last) same = 0;
      last = next;
    }

    return last;
  };

  let hide = mountTerminal(ID, container, true);
  await until(() => container.querySelector("canvas") !== null && emulators() === 3, "the screen");
  lane.print(
    Array.from({ length: 3000 }, (_, row) => `\u001B[3${String(row % 7)}mrow ${String(row)}`).join(
      "\r\n",
    ),
  );
  const before = await settled();
  const hiddenAt = emulators();

  hide();
  await new Promise((resolve) => setTimeout(resolve, 400));
  hide = mountTerminal(ID, container, true);
  await until(() => container.querySelector("canvas") !== null, "the woken screen");
  const after = await settled();
  const wokenAt = emulators();

  hide();
  await new Promise((resolve) => setTimeout(resolve, 400));
  lane.print("\u001B[c");
  await until(() => replies.length > 0, "a hidden program's answer");
  lane.print("\r\nprinted while hidden");
  hide = mountTerminal(ID, container, true);
  await until(() => container.querySelector("canvas") !== null, "the screen after hidden output");
  const later = await settled();

  hide();
  await terminalActions.close(ID);

  return JSON.stringify({
    slept: wokenAt - hiddenAt,
    sameScreen: before === after,
    answered: replies.map((reply) => decoder.decode(encoder.encode(reply)).startsWith("\u001B[?")),
    newOutput: later !== after,
  });
}
