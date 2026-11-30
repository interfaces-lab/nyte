import { asId, isJsonObject, SdkError } from "@nyte-ai/schema";
import type { Disposer, HostId, Json, SdkErrorCode } from "@nyte-ai/schema";
import type { IpcMessage, ReplyFailure, Requests } from "./ipc.ts";

export interface ServerInfo {
  readonly version: string;
  readonly hostId: HostId | null;
}

export interface StartedProcess {
  readonly id: string;
  readonly pid: number;
}

export type ProcessSignal = "SIGHUP" | "SIGINT" | "SIGTERM" | "SIGKILL";

type Nothing = Record<string, never>;

export interface ServerRequests {
  readonly "server.info": { readonly params: Nothing; readonly result: ServerInfo };
  readonly "process.start": {
    readonly params: {
      readonly command: readonly string[];
      readonly cwd: string;
      readonly env: Readonly<Record<string, string>>;
      readonly rows: number;
      readonly cols: number;
    };
    readonly result: StartedProcess;
  };
  readonly "process.input": {
    readonly params: { readonly id: string; readonly data: string };
    readonly result: Nothing;
  };
  readonly "process.resize": {
    readonly params: { readonly id: string; readonly rows: number; readonly cols: number };
    readonly result: Nothing;
  };
  readonly "process.signal": {
    readonly params: { readonly id: string; readonly signal: ProcessSignal };
    readonly result: Nothing;
  };
  readonly "process.close": { readonly params: { readonly id: string }; readonly result: Nothing };
}

export type ProcessNotice =
  | { readonly kind: "output"; readonly bytes: Uint8Array }
  | { readonly kind: "gap" }
  | { readonly kind: "exited"; readonly code: number };

export type ServerMethod = keyof ServerRequests;

export interface RequestOptions {
  readonly signal?: AbortSignal;
}

export interface ServerChannel {
  request<M extends ServerMethod>(
    method: M,
    params: ServerRequests[M]["params"],
    options?: RequestOptions,
  ): Promise<ServerRequests[M]["result"]>;
  follow(process: string, listener: (notice: ProcessNotice) => void): Disposer;
}

type Parsers = { readonly [M in ServerMethod]: (value: Json) => ServerRequests[M]["result"] };

const PARSERS: Parsers = {
  "server.info": parseServerInfo,
  "process.start": parseStartedProcess,
  "process.input": () => ({}),
  "process.resize": () => ({}),
  "process.signal": () => ({}),
  "process.close": () => ({}),
};

export function serverChannel(requests: Requests): {
  readonly channel: ServerChannel;
  receive(message: IpcMessage): boolean;
} {
  const listeners = new Map<string, (notice: ProcessNotice) => void>();
  const early = new Map<string, ProcessNotice[]>();

  const deliver = (process: string, notice: ProcessNotice): void => {
    const listener = listeners.get(process);

    if (listener !== undefined) return listener(notice);
    early.set(process, [...(early.get(process) ?? []), notice]);
  };

  return {
    channel: {
      async request(method, params, options = {}) {
        const outcome = await requests.send(method, params, options.signal);

        if (!outcome.ok) throw serverError(method, outcome.failure);

        return PARSERS[method](outcome.result);
      },
      follow(process, listener) {
        listeners.set(process, listener);
        for (const notice of early.get(process) ?? []) listener(notice);
        early.delete(process);

        return () => listeners.delete(process);
      },
    },
    receive(message) {
      const notice = readProcessNotice(message);

      if (notice === null) return false;
      deliver(notice.process, notice.notice);

      return true;
    },
  };
}

function readProcessNotice(
  message: IpcMessage,
): { readonly process: string; readonly notice: ProcessNotice } | null {
  const params = message.params;

  if (!isJsonObject(params) || typeof params.id !== "string") return null;

  if (message.method === "process.exited" && typeof params.code === "number") {
    return { process: params.id, notice: { kind: "exited", code: params.code } };
  }

  if (message.method !== "process.output") return null;

  if (params.gap === true) return { process: params.id, notice: { kind: "gap" } };

  return typeof params.data === "string"
    ? { process: params.id, notice: { kind: "output", bytes: Uint8Array.fromBase64(params.data) } }
    : null;
}

function parseStartedProcess(value: Json): StartedProcess {
  if (!isJsonObject(value) || typeof value.id !== "string" || typeof value.pid !== "number") {
    throw unreadable("process.start");
  }

  return { id: value.id, pid: value.pid };
}

function parseServerInfo(value: Json): ServerInfo {
  if (!isJsonObject(value) || typeof value.version !== "string") throw unreadable("server.info");
  const { hostId } = value;

  if (hostId !== undefined && hostId !== null && typeof hostId !== "string") {
    throw unreadable("server.info");
  }

  return { version: value.version, hostId: typeof hostId === "string" ? asId(hostId) : null };
}

const SERVER_CODES = new Map<string, SdkErrorCode>([
  ["bad_request", "invalid"],
  ["denied", "denied"],
  ["unknown_method", "unknown"],
  ["not_found", "unknown"],
  ["not_attached", "invalid"],
  ["unsupported", "not_supported"],
  ["internal", "internal"],
]);

function serverError(method: string, failure: ReplyFailure): SdkError {
  return new SdkError(
    SERVER_CODES.get(failure.code) ?? "internal",
    `${method}: ${failure.message}`,
  );
}

function unreadable(method: string): SdkError {
  return new SdkError(
    "internal",
    `The server answered ${method} with a result the runtime can't read.`,
  );
}
