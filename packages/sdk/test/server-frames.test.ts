import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { connect, ServerError } from "../src/server/client.ts";
import type { Frame, ServerSocket, Serving } from "../src/server/client.ts";

interface Step {
  readonly client?: Frame;
  readonly server?: Frame;
}

interface Transcript {
  readonly name: string;
  readonly serve?: readonly string[];
  readonly only?: "client" | "server";
  readonly frames: readonly Step[];
}

type End =
  | { readonly result: unknown }
  | { readonly error: { readonly code: string; readonly message: string } }
  | { readonly aborted: true };

type Outcome = End & { readonly events: readonly unknown[] };

interface AnyServer {
  call(method: string, params: object, options: { readonly signal: AbortSignal }): Promise<unknown>;
  watch(
    method: string,
    params: object,
    options: { readonly signal: AbortSignal },
  ): AsyncIterable<unknown, unknown>;
}

interface Call {
  readonly stop: AbortController;
  readonly done: Promise<Outcome>;
  readonly events: unknown[];
  end?: End;
}

const transcripts: readonly Transcript[] = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, "../../../server/connections/testdata/frames.json"),
    "utf8",
  ),
);

const echo = {
  echo: {
    async "echo.say"(
      params: { readonly text: string },
      answering: { readonly signal: AbortSignal; readonly emit: (event: object) => void },
    ) {
      if (params.text === "wait") {
        await new Promise((resolve) =>
          answering.signal.addEventListener("abort", resolve, { once: true }),
        );
        throw answering.signal.reason;
      }
      answering.emit(params);
      return { text: `said ${params.text}` };
    },
  },
};

function servesAnything(value: unknown): value is Serving {
  return typeof value === "object" && value !== null;
}

function serving(services: readonly string[] | undefined): Serving | undefined {
  if (!services?.includes("echo") || !servesAnything(echo)) return undefined;
  return echo;
}

function callsAnything(value: unknown): value is AnyServer {
  return typeof value === "object" && value !== null && "call" in value && "watch" in value;
}

function scriptedSocket(): {
  readonly socket: ServerSocket;
  readonly sent: string[];
  readonly deliver: (frame: Frame) => void;
} {
  const sent: string[] = [];
  let onMessage: (event: { readonly data: unknown }) => void = () => undefined;
  const socket: ServerSocket = {
    readyState: 1,
    send: (data) => sent.push(typeof data === "string" ? data : "a binary frame"),
    close: () => undefined,
    addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
      if (type === "message") onMessage = listener;
    },
  };
  return { socket, sent, deliver: (frame) => onMessage({ data: JSON.stringify(frame) }) };
}

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function started(
  target: unknown,
  frame: Frame & { readonly type: "request" },
  streams: boolean,
  stop: AbortController,
): Promise<Outcome> {
  const events: unknown[] = [];
  const { signal } = stop;
  return (async (): Promise<Outcome> => {
    try {
      if (!callsAnything(target)) throw new Error("the client can't call");
      const params = frame.params ?? {};
      if (!streams) return { events, result: await target.call(frame.method, params, { signal }) };
      const iterator = target.watch(frame.method, params, { signal })[Symbol.asyncIterator]();
      for (;;) {
        const next = await iterator.next();
        if (!next.done) events.push(next.value);
        else if (signal.aborted) return { events, aborted: true };
        else return { events, result: next.value };
      }
    } catch (error) {
      if (signal.aborted) return { events, aborted: true };
      if (!(error instanceof ServerError)) throw error;
      return { events, error: { code: error.code, message: error.message } };
    }
  })();
}

for (const transcript of transcripts) {
  if (transcript.only === "server") continue;

  it(`speaks the transcript: ${transcript.name}`, async () => {
    const { socket, sent, deliver } = scriptedSocket();
    const server = connect(socket, serving(transcript.serve));
    const calls = new Map<string, Call>();
    let read = 0;

    for (const step of transcript.frames) {
      const reply = step.server;
      if (reply !== undefined) {
        const call = calls.get(reply.id);
        const open = call !== undefined && call.end === undefined;
        if (open && reply.type === "event") call.events.push(reply.event);
        if (open && reply.type === "response") {
          call.end = reply.error === undefined ? { result: reply.result } : { error: reply.error };
        }
        deliver(reply);
        await settled();
        continue;
      }

      const frame = step.client;
      if (frame === undefined) throw new Error(`${transcript.name}: a step names no side`);
      if (frame.type === "request") {
        const stop = new AbortController();
        const streams = transcript.frames.some(
          ({ client, server: reply }) =>
            (reply?.type === "event" && reply.id === frame.id) ||
            (client?.type === "cancel" && client.id === frame.id),
        );
        const done = started(server, frame, streams, stop);
        calls.set(frame.id, { stop, done, events: [] });
      } else if (frame.type === "cancel") {
        const call = calls.get(frame.id);
        if (call !== undefined) {
          call.end ??= { aborted: true };
          call.stop.abort();
        }
      }
      await settled();
      expect(sent[read], `frame ${String(read + 1)} the client sent`).toBe(JSON.stringify(frame));
      read += 1;
    }

    await settled();
    expect(sent.slice(read), "frames the client sent past the transcript").toEqual([]);
    for (const [id, call] of calls) {
      if (call.end === undefined) throw new Error(`the transcript never ends the call ${id}`);
      const unsettled = settled().then(() => "unsettled");
      expect(await Promise.race([call.done, unsettled]), `how the call ${id} ended`).toEqual({
        events: call.events,
        ...call.end,
      });
    }
  });
}
