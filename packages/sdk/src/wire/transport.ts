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
}

export function createTransport(options: TransportOptions): Transport & { close(): void } {
  const { url } = options;
  let opening: Promise<ControlClient> | null = null;
  const hostId: HostId | null = null;
  let closed = false;

  const connected = (): Promise<ControlClient> => {
    if (closed) return Promise.reject(new SdkError("unavailable", "The transport is closed."));
    opening ??= openControl({ url, socket: options.socket }).then(
      (client) => {
        void client.closed.then(() => {
          opening = null;
        });

        return client;
      },
      (error: unknown) => {
        opening = null;

        throw error;
      },
    );

    return opening;
  };

  const control = {
    request: async (method: string, payload?: Json): Promise<Json> =>
      (await connected()).request(method, payload),
  };

  const ticket = async (name: OperationName, input: Json): Promise<DataTicket> => {
    const answer = await control.request(name, input);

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

  return {
    invoke: (name, input) => control.request(name, input),
    frames: (name, input) => readFrames(stream(name, input)),
    output: (input) => parseOutputFrames(stream("job.output", input)),
    async bytes(name, input) {
      const opened = await ticket(name, input);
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
    async upload(name, input, body, request) {
      const opened = await ticket(name, input);

      return writeData({
        url,
        ticket: opened,
        body,
        socket: options.socket,
        signal: request?.signal,
      });
    },
    host: () => hostId,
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
