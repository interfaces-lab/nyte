import type { TailnetAnswer } from "./nyte-tailscale.ts";

/**
 * HTTP to a host on the tailnet through this iPhone's own node, for the built-in route, where the
 * app's `fetch` can't reach the tailnet. The host's gate knows the caller by its node, so a
 * paired iPhone is the owner on `/api/attachments` and `/api/files` with no token.
 *
 * Every call throws `TailnetHttpError` when the host answers outside 2xx, and the signal's reason
 * when it is aborted. The app uses `tailnetHttp` from `nyte-tailscale.ts`, made on the native
 * `TailnetTransfer`.
 */
export interface TailnetHttp {
  /** A request whose body and answer fit in memory, such as an image to show. */
  fetch(
    url: string,
    options?: TailnetRequest & { readonly method?: string; readonly body?: Uint8Array | string },
  ): Promise<TailnetResponse>;
  /** Sends the file at a `file://` URI as the body, `PUT` unless `method` says otherwise. */
  upload(
    url: string,
    file: string,
    options?: TailnetRequest & {
      readonly method?: string;
      readonly onProgress?: (progress: TailnetProgress) => void;
    },
  ): Promise<TailnetResponse>;
  /**
   * GETs `url` into the file at `destination`, replacing it, or into a new file in the app's
   * caches named with the extension of the answer's media type.
   */
  download(
    url: string,
    options?: TailnetRequest & {
      readonly destination?: string;
      readonly onProgress?: (progress: TailnetProgress) => void;
    },
  ): Promise<TailnetFile>;
}

/** The surface of one native `TailnetTransfer` that `makeTailnetHttp` drives. */
export interface NativeTransfer {
  fetch(
    url: string,
    method: string,
    headers: Readonly<Record<string, string>>,
    body: Uint8Array | null,
  ): Promise<TailnetAnswer>;
  upload(
    url: string,
    method: string,
    headers: Readonly<Record<string, string>>,
    file: string,
  ): Promise<TailnetAnswer>;
  download(
    url: string,
    headers: Readonly<Record<string, string>>,
    destination: string | null,
  ): Promise<TailnetAnswer>;
  cancel(): void;
  release(): void;
  addListener(
    event: "progress",
    listener: (event: { readonly bytes: number; readonly total: number }) => void,
  ): { remove(): void };
}

export interface TailnetRequest {
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

export interface TailnetProgress {
  readonly bytes: number;
  /** Undefined when the size isn't known yet. */
  readonly total: number | undefined;
}

export interface TailnetResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  text(): string;
  json(): unknown;
}

export interface TailnetFile {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** The `file://` URI the body was written to. */
  readonly uri: string;
}

/** A host's refusal. `code` and `message` are the host's `{code, message}` body when it sent one. */
export class TailnetHttpError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, code: string | undefined, message: string) {
    super(message);
    this.name = "TailnetHttpError";
    this.status = status;
    this.code = code;
  }
}

export function makeTailnetHttp(make: () => NativeTransfer): TailnetHttp {
  return {
    fetch: (url, options = {}) => {
      const body =
        typeof options.body === "string" ? new TextEncoder().encode(options.body) : options.body;

      return transfer(make, options, undefined, (native) =>
        native.fetch(url, options.method ?? "GET", options.headers ?? {}, body ?? null),
      ).then(response);
    },
    upload: (url, file, options = {}) =>
      transfer(make, options, options.onProgress, (native) =>
        native.upload(url, options.method ?? "PUT", options.headers ?? {}, file),
      ).then(response),
    download: async (url, options = {}) => {
      const answer = await transfer(make, options, options.onProgress, (native) =>
        native.download(url, options.headers ?? {}, options.destination ?? null),
      );
      if (answer.uri === undefined) throw new Error("The download ended without a file.");

      return { status: answer.status, headers: answer.headers, uri: answer.uri };
    },
  };
}

async function transfer(
  make: () => NativeTransfer,
  { signal }: TailnetRequest,
  onProgress: ((progress: TailnetProgress) => void) | undefined,
  run: (native: NativeTransfer) => Promise<TailnetAnswer>,
): Promise<TailnetAnswer> {
  if (signal?.aborted === true) throw aborted(signal);

  const native = make();
  const progress = onProgress
    ? native.addListener("progress", ({ bytes, total }) => {
        onProgress({ bytes, total: total < 0 ? undefined : total });
      })
    : undefined;
  const cancel = (): void => {
    native.cancel();
  };
  signal?.addEventListener("abort", cancel);

  try {
    const answer = await run(native).catch((error: unknown) => {
      throw signal?.aborted === true ? aborted(signal) : error;
    });
    if (answer.status < 200 || answer.status > 299) throw answerRefusal(answer);

    return answer;
  } finally {
    signal?.removeEventListener("abort", cancel);
    progress?.remove();
    native.release();
  }
}

function response(answer: TailnetAnswer): TailnetResponse {
  const body = answer.body ?? new Uint8Array();

  return {
    status: answer.status,
    headers: answer.headers,
    body,
    text: () => new TextDecoder().decode(body),
    json: (): unknown => JSON.parse(new TextDecoder().decode(body)),
  };
}

/** The error for an answer outside 2xx, read from its `{code, message}` body when it has one. */
export function answerRefusal(answer: Pick<TailnetAnswer, "status" | "body">): TailnetHttpError {
  const fallback = `The server answered ${String(answer.status)}.`;
  let said: unknown;
  try {
    said = JSON.parse(new TextDecoder().decode(answer.body ?? new Uint8Array()));
  } catch {
    said = undefined;
  }
  if (typeof said !== "object" || said === null) {
    return new TailnetHttpError(answer.status, undefined, fallback);
  }

  const code = "code" in said && typeof said.code === "string" ? said.code : undefined;
  const message =
    "message" in said && typeof said.message === "string" && said.message !== ""
      ? said.message
      : fallback;

  return new TailnetHttpError(answer.status, code, message);
}

function aborted(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;

  const error = new Error("The request was cancelled.");
  error.name = "AbortError";
  return error;
}
