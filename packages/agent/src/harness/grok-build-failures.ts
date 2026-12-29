import type { StoreFailure } from "@nyte-ai/sdk/server";
import { RpcError } from "../agents/rpc-process.ts";
import { nonEmpty, num, record, strings } from "../read.ts";
import type { Json } from "../read.ts";
import { RunFailure } from "../run-failure.ts";

/** The failure of a run that ended with `status: "error"`. */
export function runResultFailure(result: Json): Error {
  return classify(record(result["error"]) ?? {});
}

/** The failure of a call the worker answered with an error, from the SDK error it describes. */
export function workerFailure(error: unknown): Error {
  if (!(error instanceof RpcError)) {
    return error instanceof Error ? error : new Error(String(error));
  }
  const told = record(error.data);

  return told === undefined ? error : classify(told);
}

/** The inline MCP servers a team's MCP policy refused, which the SDK tells with InlineMcpServersBlockedError. */
export function blockedServers(error: unknown): readonly string[] {
  for (let told = error instanceof RpcError ? record(error.data) : undefined; told;) {
    if (told["name"] === "InlineMcpServersBlockedError") return strings(told["servers"]);
    told = record(told["cause"]);
  }

  return [];
}

const MAX_BUFFERED = 16_384;
const TRANSPORT_ERROR =
  /^Error: (?:RetriableError: (?!\[internal\]).+|ConnectError: \[(?:unavailable|aborted|deadline_exceeded)\].*)$/u;
const SERVER_ERROR = "Something went wrong communicating with the server. Please try again.";

/**
 * Watches what the agent says for a transport failure it reports as its whole answer, such as
 * `Error: ConnectError: [unavailable] …`, which ends a run that the SDK still calls finished.
 */
export function transportWatch(): { push(text: string): void; failure(): string | undefined } {
  let buffered: string | undefined = "";

  return {
    push(text) {
      if (buffered === undefined) return;
      buffered = buffered.length + text.length > MAX_BUFFERED ? undefined : buffered + text;
    },
    failure() {
      if (buffered === undefined) return undefined;
      let found: string | undefined;

      for (const raw of buffered.split("\n")) {
        const line = raw.trimEnd();

        if (TRANSPORT_ERROR.test(line) || line === SERVER_ERROR) found = line;
        else if (line.trim() !== "" && !(found !== undefined && /^\s+at\s/u.test(line))) {
          return undefined;
        }
      }

      return found;
    },
  };
}

function classify(root: Json): Error {
  let failure: StoreFailure | undefined;

  for (let told: Json | undefined = root; told !== undefined && failure === undefined;) {
    failure = readFailure(told);
    told = record(told["cause"]);
  }
  const said = `Grok Build ended the turn with an error: ${nonEmpty(root["message"]) ?? "no reason given"}`;

  return failure === undefined ? new Error(said) : new RunFailure(failure, said);
}

const USAGE_LIMIT = /^(?:resource_exhausted|\w*_usage_limit|plan_required)$/iu;
const RATE_LIMIT = /^(?:rate_limited(?:_changeable)?|\w*_rate_limit(?:_exceeded)?)$/iu;
const UNREACHABLE = /^(?:ConnectError: )?\[(?:unavailable|aborted|deadline_exceeded)\]/u;
const OVERLOADED = /^(?:overloaded|unavailable)$/iu;

function readFailure(told: Json): StoreFailure | undefined {
  const name = nonEmpty(told["name"]);
  const message = nonEmpty(told["message"]) ?? "";
  const code = nonEmpty(told["code"]) ?? "";
  const status = num(told["status"]);

  if (name === "AuthenticationError" || status === 401) return "auth";
  if (USAGE_LIMIT.test(code)) return "quota";
  if (RATE_LIMIT.test(code) || name === "RateLimitError" || status === 429) return "rate_limit";
  if (name === "NetworkError" || UNREACHABLE.test(message)) return "network";
  if (OVERLOADED.test(code) || status === 503 || status === 529) return "overloaded";
  if (status !== undefined && status >= 500) return "provider";

  return undefined;
}
