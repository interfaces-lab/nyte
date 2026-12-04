import { asId, isJsonObject, parseOutputFrames, SdkError } from "@nyte-ai/schema";
import type {
  ByteReader,
  FileVersion,
  HostId,
  Json,
  OperationName,
  OutputFrame,
  RequestOptions,
} from "@nyte-ai/schema";
import { openControl } from "./control.ts";
import type { ControlClient, OpenWireSocket } from "./control.ts";
import { readData, readFrames, writeData } from "./data.ts";
import type { DataTicket } from "./data.ts";

export type ResponseReader = ByteReader & { readonly version?: FileVersion };

export interface Transport {
  invoke(name: OperationName, input: Json, options?: RequestOptions): Promise<Json>;
  frames(name: OperationName, input: Json): AsyncIterable<Json>;
  output(input: Json): AsyncIterable<OutputFrame>;
  bytes(name: OperationName, input: Json, options?: RequestOptions): Promise<ResponseReader>;
  upload(
    name: OperationName,
    input: Json,
    body: Uint8Array | ReadableStream<Uint8Array>,
    options?: RequestOptions,
  ): Promise<Json>;
  host(): HostId | null;
}

export interface TransportOptions {
  readonly url: string;
  readonly socket?: OpenWireSocket;
  /** Settles before each request goes out. A client of a known host waits here until the host has proved it is that host. */
  readonly ready?: (signal: AbortSignal | undefined) => Promise<void>;
}

export interface OwnedTransport extends Transport {
  close(): void;
  /** Closes the socket, failing every pending request with a retryable `unavailable`, so the next request dials a new one. */
  redial(): void;
}

const ANSWER_MS = 15_000;

const PROBE_MS = 2000;

const SILENT = "The server stopped answering requests.";

const DROPPED = "The connection to the server dropped.";

export function createTransport(options: TransportOptions): OwnedTransport {
  const { url } = options;
  let opening: Promise<ControlClient> | null = null;
  const hostId: HostId | null = null;
  const probing = new WeakSet<ControlClient>();
  let closed = false;

  const open = (): Promise<ControlClient> => {
    const mine = openControl({ url, socket: options.socket }).then(
      (client) => {
        void client.closed.then(() => {
          if (opening === mine) opening = null;
        });

        return client;
      },
      (error: unknown) => {
        if (opening === mine) opening = null;

        throw error;
      },
    );

    return mine;
  };

  const connected = async (signal: AbortSignal | undefined): Promise<ControlClient> => {
    if (closed) throw new SdkError("unavailable", "The transport is closed.");
    await options.ready?.(signal);
    opening ??= open();

    return abortable(opening, signal);
  };

  const probe = async (client: ControlClient): Promise<void> => {
    if (probing.has(client)) return;
    probing.add(client);
    const alive = await answers(client, PROBE_MS);
    probing.delete(client);

    if (!alive) client.close(new SdkError("unavailable", SILENT, { retry: true }));
  };

  const request = async (method: string, payload: Json, signal?: AbortSignal): Promise<Json> => {
    const client = await connected(signal);
    const timer = setInterval(() => void probe(client), ANSWER_MS);

    try {
      return await client.request(method, payload, { signal });
    } finally {
      clearInterval(timer);
    }
  };

  const ticket = async (
    name: OperationName,
    input: Json,
    signal?: AbortSignal,
  ): Promise<DataTicket> => {
    const answer = await request(name, input, signal);

    if (
      !isJsonObject(answer) ||
      typeof answer.ticket !== "string" ||
      typeof answer.subprotocol !== "string"
    ) {
      throw new SdkError("internal", `${name} answered without a data ticket.`);
    }

    return { ticket: answer.ticket, subprotocol: answer.subprotocol, meta: answer.meta ?? null };
  };

  const stream = (name: OperationName, input: Json): AsyncIterable<Uint8Array> => ({
    async *[Symbol.asyncIterator]() {
      yield* readData({ url, ticket: await ticket(name, input), socket: options.socket });
    },
  });

  const drop = (): void => {
    const current = opening;
    opening = null;
    void current?.then(
      (client) => client.close(new SdkError("unavailable", DROPPED, { retry: true })),
      () => undefined,
    );
  };

  return {
    invoke: (name, input, invoked) => request(name, input, invoked?.signal),
    frames: (name, input) => readFrames(stream(name, input)),
    output: (input) => parseOutputFrames(stream("job.output", input)),
    async bytes(name, input, read) {
      const opened = await ticket(name, input, read?.signal);
      const meta = isJsonObject(opened.meta) ? opened.meta : {};
      const headers = isJsonObject(meta.headers) ? meta.headers : {};
      const version = headers["X-Nyte-Version"];
      let reading: AsyncGenerator<Uint8Array> | null = null;

      const close = async (): Promise<void> => {
        await reading?.return(undefined);
      };

      return {
        size: typeof meta.size === "number" ? meta.size : null,
        mime: typeof meta.mime === "string" ? meta.mime : null,
        ...(typeof version === "string" ? { version: asId<"file-version">(version) } : {}),
        chunks() {
          reading ??= readData({ url, ticket: opened, socket: options.socket });

          return reading;
        },
        close,
        [Symbol.asyncDispose]: close,
      };
    },
    async upload(name, input, body, sent) {
      const opened = await ticket(name, input, sent?.signal);

      return writeData({
        url,
        ticket: opened,
        body,
        socket: options.socket,
        signal: sent?.signal,
      });
    },
    host: () => hostId,
    redial: drop,
    close() {
      closed = true;
      void opening?.then(
        (client) => client.close(),
        () => undefined,
      );
      opening = null;
    },
  };
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise;

  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason);

    if (signal.aborted) {
      abort();

      return;
    }

    signal.addEventListener("abort", abort, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function answers(client: ControlClient, within: number): Promise<boolean> {
  const asked = performance.now();

  return new Promise((resolve) => {
    const check = (): void => {
      const quiet = performance.now() - Math.max(asked, client.heard());

      if (quiet >= within) resolve(false);
      else timer = setTimeout(check, within - quiet);
    };

    let timer = setTimeout(check, within);

    void client
      .request("server.version")
      .then(
        () => true,
        () => client.heard() > asked,
      )
      .then((heard) => {
        clearTimeout(timer);
        resolve(heard);
      });
  });
}
