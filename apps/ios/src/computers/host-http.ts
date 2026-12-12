import { tailnetHttp } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { answerRefusal, TailnetHttpError } from "../../modules/nyte-tailscale/src/tailnet-http.ts";
import { tailnet } from "./tailnet.ts";
import { usesTailnet } from "./tailnet-gate.ts";

/** An empty file the app made to download into. */
export interface DownloadFile {
  /** Its `file://` URI or path. Through Nyte's own node, the answer is moved here. */
  readonly file: string;
  /** Appends bytes to it. Through the Tailscale app, the answer is written with this. */
  readonly append: (bytes: Uint8Array) => Promise<void>;
}

/** What a server says about a file before sending it. */
export interface HostFileHead {
  readonly size: number | undefined;
  /** Its `Last-Modified`, which changes when the file does. */
  readonly modified: string | undefined;
}

/** `path`, such as an `attachmentUrl`, under the server at `address`. */
export function serverUrl(address: string, path: string): string {
  return `${address.replace(/\/+$/u, "")}${path}`;
}

/**
 * GETs `url` from the server into `into`, on the route this iPhone uses, as `hostSocket` dials.
 * Throws `TailnetHttpError` when the server answers outside 2xx, such as 404 for a file it no
 * longer keeps.
 */
export async function hostDownload(
  url: string,
  into: DownloadFile,
  signal?: AbortSignal,
): Promise<void> {
  if (throughNode(url)) {
    await tailnetHttp.download(url, { destination: into.file, signal });

    return;
  }

  const response = await fetch(url, { signal });
  const body = new Uint8Array(await response.arrayBuffer());

  if (!response.ok) throw answerRefusal({ status: response.status, body });
  await into.append(body);
}

/** A server's answer: its status, and its body parsed as JSON or `undefined` when it wasn't JSON. */
export interface HostAnswer {
  readonly status: number;
  readonly body: unknown;
}

/**
 * PUTs the file at the `file://` URI `file` to `url`, on the route this iPhone uses, and answers
 * whatever the server said, a refusal included. Rejects only when the server wasn't reached or
 * `signal` aborted.
 */
export async function hostUpload(
  url: string,
  file: string,
  signal?: AbortSignal,
): Promise<HostAnswer> {
  if (throughNode(url)) {
    try {
      const response = await tailnetHttp.upload(url, file, { signal });

      return { status: response.status, body: parsed(response.text()) };
    } catch (cause) {
      if (!(cause instanceof TailnetHttpError)) throw cause;

      return { status: cause.status, body: { code: cause.code, message: cause.message } };
    }
  }

  const bytes = await (await fetch(file)).blob();
  const response = await fetch(url, { method: "PUT", body: bytes, signal });

  return { status: response.status, body: parsed(await response.text()) };
}

/** HEADs `url`. Throws `TailnetHttpError` when the server answers outside 2xx. */
export async function hostHead(url: string, signal?: AbortSignal): Promise<HostFileHead> {
  const header = throughNode(url)
    ? await tailnetHttp.fetch(url, { method: "HEAD", signal }).then(
        ({ headers }) =>
          (name: string) =>
            headers[name],
      )
    : await fetch(url, { method: "HEAD", signal }).then((response) => {
        if (!response.ok) throw answerRefusal({ status: response.status });

        return (name: string) => response.headers.get(name) ?? undefined;
      });
  const length = Number(header("content-length") ?? Number.NaN);

  return {
    size: Number.isFinite(length) ? length : undefined,
    modified: header("last-modified"),
  };
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function throughNode(url: string): boolean {
  return usesTailnet(tailnet.snapshot().route ?? "builtIn", url);
}
