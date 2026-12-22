import { tailnetHttp } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { answerRefusal, TailnetHttpError } from "../../modules/nyte-tailscale/src/tailnet-http.ts";
import { tailnet } from "./tailnet.ts";
import { usesTailnet } from "./tailnet-gate.ts";

export interface DownloadFile {
  readonly file: string;
  readonly append: (bytes: Uint8Array) => Promise<void>;
}

export interface HostFileHead {
  readonly size: number | undefined;
  readonly modified: string | undefined;
}

export function serverUrl(address: string, path: string): string {
  return `${address.replace(/\/+$/u, "")}${path}`;
}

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

export interface HostAnswer {
  readonly status: number;
  readonly body: unknown;
}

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
