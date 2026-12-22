import type { TailnetAnswer } from "./nyte-tailscale.ts";

export interface TailnetHttp {
  fetch(
    url: string,
    options?: TailnetRequest & { readonly method?: string; readonly body?: Uint8Array | string },
  ): Promise<TailnetResponse>;
  upload(
    url: string,
    file: string,
    options?: TailnetRequest & {
      readonly method?: string;
      readonly onProgress?: (progress: TailnetProgress) => void;
    },
  ): Promise<TailnetResponse>;
  download(
    url: string,
    options?: TailnetRequest & {
      readonly destination?: string;
      readonly onProgress?: (progress: TailnetProgress) => void;
    },
  ): Promise<TailnetFile>;
}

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
  readonly uri: string;
}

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
