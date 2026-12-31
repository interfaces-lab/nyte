import type { Api } from "@nyte-ai/ai/model";

interface Probe {
  readonly address: string;
  readonly api: Api;
  readonly key: string;
  readonly bearer?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
}

type Result = { kind: "answered" } | { kind: "refused" } | { kind: "down" };

/** Only an explicit authentication failure prevents saving a key. */
export async function probeModels(
  { address, api, key, bearer, headers }: Probe,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<Result> {
  const url = `${address.replace(/\/+$/u, "")}/models`;
  const anthropic = api === "anthropic-messages";
  let response: Response;
  try {
    response = await fetcher(url, {
      headers: {
        accept: "application/json",
        ...(anthropic ? { "anthropic-version": "2023-06-01" } : {}),
        ...headers,
        ...(anthropic && !bearer ? { "x-api-key": key } : { authorization: `Bearer ${key}` }),
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
  } catch {
    signal.throwIfAborted();
    return { kind: "down" };
  }
  await response.body?.cancel().catch(() => undefined);
  if (response.status === 401 || response.status === 403) return { kind: "refused" };
  return response.status >= 500 ? { kind: "down" } : { kind: "answered" };
}
