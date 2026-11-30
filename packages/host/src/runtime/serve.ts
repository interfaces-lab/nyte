import { Buffer } from "node:buffer";
import type { Readable, Writable } from "node:stream";
import {
  abortable,
  answersOnce,
  asSdkError,
  encodeError,
  isJsonObject,
  namesOperation,
  operationsDigest,
  OPERATIONS,
  SdkError,
} from "@nyte-ai/schema";
import type { Json, OperationName } from "@nyte-ai/schema";
import { TOKEN, TOKEN_AUTHORITY } from "@nyte-ai/core/server";
import type { ServedHost } from "@nyte-ai/core/server";
import { bindConnection } from "../serve/binding.ts";
import type { UsageScanReader } from "../usage/scanner.ts";
import { greetClient } from "./client.ts";
import type { ClientSession, RuntimePeer } from "./client.ts";
import { serverChannel } from "./channel.ts";
import type { ServerChannel } from "./channel.ts";
import {
  classifyMessage,
  createMessageWriter,
  createRequests,
  ipcError,
  readMessages,
} from "./ipc.ts";
import type { IpcMessage, MessageWriter } from "./ipc.ts";
import { callBinding, fileResolver, openStream, runtimeOperations, UPLOADS } from "./operations.ts";
import type { FileResolution, Opened } from "./operations.ts";

export interface RuntimeIo {
  readonly input: Readable;
  readonly output: Writable;
}

type ClientParams = {
  readonly client: string;
  readonly hello?: Json;
};

type CallParams = {
  readonly client: string;
  readonly op: string;
  readonly input: Json;
  readonly body?: string;
  readonly stream?: string;
};

type StreamParams = {
  readonly stream: string;
};

function isClientParams(value: Json): value is ClientParams {
  return isJsonObject(value) && typeof value.client === "string";
}

function isCallParams(value: Json): value is CallParams {
  return (
    isJsonObject(value) &&
    typeof value.client === "string" &&
    typeof value.op === "string" &&
    Object.hasOwn(value, "input") &&
    (value.body === undefined || typeof value.body === "string") &&
    (value.stream === undefined || typeof value.stream === "string")
  );
}

function isStreamParams(value: Json): value is StreamParams {
  return isJsonObject(value) && typeof value.stream === "string";
}

const BYTE_WINDOW = 32;

interface Flow {
  readonly controller: AbortController;
  credit: number;
  wake: (() => void) | null;
}

const GREETED: ReadonlySet<string> = new Set([
  "events.subscribe",
  "events.unsubscribe",
  "client.perform",
  "client.reply",
  "text.open",
] satisfies readonly OperationName[]);

interface Answerer {
  answer(message: IpcMessage): unknown;
  receive(message: IpcMessage): void;
  close(): Promise<void>;
}

export async function serveRuntime(
  io: RuntimeIo,
  open: (server: ServerChannel) => Promise<ServedHost>,
  usage?: UsageScanReader,
): Promise<ServedHost> {
  const writer = createMessageWriter(io.output);
  const requests = createRequests(writer);
  const server = serverChannel(requests);
  const opening = open(server.channel);
  const answering = opening.then((host) => answerServer(host, writer, usage));

  void answering.catch((error: unknown) => {
    io.input.destroy(error instanceof Error ? error : new Error(String(error)));
  });

  const whenOpen = (handle: (ready: Answerer) => unknown): void => {
    void answering.then(handle, () => undefined);
  };

  const dispatch = async (ready: Answerer, id: number, message: IpcMessage): Promise<void> => {
    try {
      writer.write({ id, result: await ready.answer(message) });
    } catch (error) {
      writer.write({ id, error: ipcError(asSdkError(error)) });
    }
  };

  try {
    for await (const message of readMessages(io.input)) {
      const incoming = classifyMessage(message);

      switch (incoming.kind) {
        case "reply":
          requests.settle(incoming.id, message);
          break;
        case "request":
          whenOpen((ready) => dispatch(ready, incoming.id, message));
          break;
        case "notification":
          if (!server.receive(message)) whenOpen((ready) => ready.receive(message));
          break;
        case "invalid":
          break;
        default: {
          const _exhaustive: never = incoming;

          throw new Error(`Unhandled IPC message ${String(_exhaustive)}`);
        }
      }
    }
  } finally {
    requests.close(new SdkError("unavailable", "The server closed."));
  }

  await (await answering).close();

  return opening;
}

async function answerServer(
  host: ServedHost,
  writer: MessageWriter,
  usage: UsageScanReader | undefined,
): Promise<Answerer> {
  const { server } = host;
  const connection = server.connect({
    principal: TOKEN,
    authority: TOKEN_AUTHORITY,
    credential: { kind: "token", token: "" },
    origin: null,
  });

  const peer: RuntimePeer = {
    connection,
    binding: bindConnection(connection, { server, execution: host.execution, usage }),
    principal: TOKEN,
    authority: TOKEN_AUTHORITY,
    server,
    build: { version: server.version, operations: await operationsDigest(), supervisor: null },
  };

  const coverage =
    server.execution.kind === "dispatch"
      ? null
      : server.execution.kind === "admit-only"
        ? server.drive({ kind: "all" })
        : await host.execution.cover({ kind: "all" });

  const clients = new Map<
    string,
    { readonly session: ClientSession; readonly flights: AbortController }
  >();
  const streams = new Map<string, Flow>();
  const resolveFiles = fileResolver(connection);

  const notify = (method: string, params: unknown): boolean => writer.write({ method, params });

  const hello = (params: Json): unknown => {
    if (!isClientParams(params)) throw invalid("client.hello");
    const client = params.client;
    const clientJson = JSON.stringify(client);
    clients.get(client)?.session.close();

    const greeted = greetClient(peer, params.hello ?? null, (frame, raw) => {
      if (raw !== undefined) {
        writer.writeRaw(
          `{"method":"client.event","params":{"client":${clientJson},"frame":${raw}}}`,
        );

        return;
      }

      notify("client.event", { client, frame });
    });

    if ("refused" in greeted) return greeted.refused;
    clients.set(client, { session: greeted.session, flights: new AbortController() });

    return greeted.welcome;
  };

  const call = (params: Json): Promise<Json> => {
    if (!isCallParams(params)) throw invalid("call");
    const client = clients.get(params.client);

    if (client !== undefined) {
      return client.session.call(params.op, params.input, client.flights.signal);
    }
    const op = callable(params.op);

    if (GREETED.has(op)) throw new SdkError("invalid", `${op} needs runtime.hello first.`);

    return callBinding(peer.binding, op, params.input, {
      body: null,
      signal: new AbortController().signal,
    });
  };

  const upload = (params: Json): Promise<Json> => {
    if (!isCallParams(params) || params.body === undefined) throw invalid("upload");
    const op = callable(params.op);

    if (!UPLOADS.has(op)) throw new SdkError("invalid", `${op} takes no upload.`);
    const body = Buffer.from(params.body, "base64");

    return callBinding(peer.binding, op, params.input, {
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(body);
          controller.close();
        },
      }),
      signal: clients.get(params.client)?.flights.signal ?? new AbortController().signal,
    });
  };

  const open = async (params: Json): Promise<Json> => {
    if (!isCallParams(params) || params.stream === undefined) throw invalid("stream.open");
    const op = permitted(params.op);
    const stream = params.stream;
    const flow: Flow = { controller: new AbortController(), credit: BYTE_WINDOW, wake: null };
    streams.set(stream, flow);

    try {
      const opened = await openStream(peer.binding, op, params.input, {
        body: null,
        signal: flow.controller.signal,
      });

      void pump(stream, opened, flow);

      return { meta: opened.kind === "bytes" ? opened.meta : null };
    } catch (error) {
      streams.delete(stream);

      throw error;
    }
  };

  const resolve = (params: Json): Promise<FileResolution> => {
    if (!isCallParams(params)) throw invalid("files.resolve");

    return resolveFiles(permitted(params.op), params.input);
  };

  const pump = async (stream: string, opened: Opened, flow: Flow): Promise<void> => {
    const signal = flow.controller.signal;

    try {
      if (opened.kind === "frames") {
        for await (const frame of abortable(opened.frames, signal)) {
          if (!notify("stream.data", { stream, frame })) await writer.drain(signal);
        }
      } else {
        try {
          for await (const chunk of abortable(opened.chunks, signal)) {
            while (flow.credit === 0 && !signal.aborted) {
              await new Promise<void>((resolve) => {
                flow.wake = resolve;
              });
            }

            if (signal.aborted) break;
            flow.credit -= 1;
            const bytes = Buffer.isBuffer(chunk)
              ? chunk.toString("base64")
              : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString("base64");

            if (!notify("stream.data", { stream, bytes })) await writer.drain(signal);
          }
        } finally {
          await opened.close();
        }
      }

      if (!signal.aborted) notify("stream.end", { stream });
    } catch (error) {
      if (!signal.aborted) notify("stream.end", { stream, error: encodeError(asSdkError(error)) });
    } finally {
      streams.delete(stream);
    }
  };

  const permitted = (op: string): OperationName => {
    if (!namesOperation(op)) throw new SdkError("unknown", `No operation is named ${op}.`);
    const needed = OPERATIONS[op].authority;

    if (!peer.authority.has(needed)) {
      throw new SdkError("denied", `${op} needs ${needed} authority.`);
    }

    return op;
  };

  const callable = (op: string) => {
    const name = permitted(op);

    if (!answersOnce(name)) throw new SdkError("unknown", `${name} doesn't answer once.`);

    return name;
  };

  const answer = (message: IpcMessage): unknown => {
    const params = message.params ?? null;

    switch (message.method) {
      case "describe":
        return { operations: runtimeOperations() };
      case "client.hello":
        return hello(params);
      case "call":
        return call(params);
      case "upload":
        return upload(params);
      case "stream.open":
        return open(params);
      case "files.resolve":
        return resolve(params);
      default:
        throw new SdkError("invalid", `The runtime has no request ${message.method ?? "(none)"}.`);
    }
  };

  const receive = (message: IpcMessage): void => {
    const params = message.params ?? null;

    if (message.method === "client.close" && isClientParams(params)) {
      const client = clients.get(params.client);
      clients.delete(params.client);
      client?.flights.abort(new SdkError("unavailable", "The client left."));
      client?.session.close();

      return;
    }

    if (!isStreamParams(params)) return;
    const flow = streams.get(params.stream);

    if (flow === undefined) return;

    if (message.method === "stream.ack") {
      flow.credit += 1;
      wake(flow);
    }

    if (message.method === "stream.cancel") {
      flow.controller.abort(new SdkError("unavailable", "The client ended the stream."));
      wake(flow);
      streams.delete(params.stream);
    }
  };

  const close = async (): Promise<void> => {
    for (const client of clients.values()) {
      client.flights.abort(new SdkError("unavailable", "The server closed."));
      client.session.close();
    }

    for (const flow of streams.values()) {
      flow.controller.abort(new SdkError("unavailable", "The server closed."));
      wake(flow);
    }
    await coverage?.close();
  };

  return { answer, receive, close };
}

function wake(flow: Flow): void {
  flow.wake?.();
  flow.wake = null;
}

function invalid(method: string): SdkError {
  return new SdkError("invalid", `The server sent ${method} with params the runtime can't read.`);
}
