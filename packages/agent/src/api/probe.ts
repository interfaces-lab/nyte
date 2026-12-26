import { nonEmpty, record } from "../read.ts";
import type { Api } from "@nyte-ai/ai/model";

export interface Probe {
  readonly address: string;
  readonly api: Api;
  readonly key?: string;
  readonly bearer?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
}

export type Probed =
  | { readonly kind: "listed"; readonly models: readonly string[] }
  | { readonly kind: "refused" }
  | { readonly kind: "unreadable"; readonly message: string; readonly down?: true };

const PROBE_TIMEOUT_MS = 10_000;

export async function probeModels(
  probe: Probe,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<Probed> {
  const url = `${probe.address.replace(/\/+$/u, "")}/models`;
  let response: Response;
  try {
    response = await fetcher(url, {
      headers: {
        accept: "application/json",
        ...(probe.api === "anthropic-messages" ? { "anthropic-version": "2023-06-01" } : {}),
        ...probe.headers,
        ...(probe.key === undefined
          ? {}
          : probe.api === "anthropic-messages" && probe.bearer !== true
            ? { "x-api-key": probe.key }
            : { authorization: `Bearer ${probe.key}` }),
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]),
    });
  } catch {
    signal.throwIfAborted();
    return { kind: "unreadable", message: `${url} couldn't be reached`, down: true };
  }
  if (response.status === 401 || response.status === 403) {
    return { kind: "refused" };
  }
  if (!response.ok) {
    return {
      kind: "unreadable",
      message: `${url} answered ${response.status}`,
      ...(response.status >= 500 ? { down: true } : {}),
    };
  }
  const data: unknown = record(await response.json().catch(() => undefined))?.["data"];
  if (!Array.isArray(data)) {
    return { kind: "unreadable", message: `${url} didn't answer with a list of models` };
  }
  return {
    kind: "listed",
    models: data.flatMap((entry) => nonEmpty(record(entry)?.["id"]) ?? []),
  };
}
