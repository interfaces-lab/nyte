import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readRecord, readString } from "./protocol.ts";

const ERROR_STEP_TYPE = 17;
const PLANNER_RESPONSE_STEP_TYPE = 15;
const MAX_ERROR_PAYLOAD_BYTES = 16_384;

const NATIVE_SESSION_ID = /^[\w-]+$/;
const API_ERROR =
  /Error (\d{3}), Message: ((?:(?!, Status: |Error \d{3}, Message: ).)+), Status: ([A-Z_]+|\d{3}[^,\n]*)/s;
const STATUS_ERROR = /(?<![A-Z_])([A-Z_]+) \(code (\d{3})\): (\P{Cc}+)/u;
const ERROR_JSON_START = /\{\s*"error"\s*:/g;
const QUOTA_EXHAUSTED = /\breason"?\s*:\s*"?QUOTA_EXHAUSTED\b/;
const INVALID_THINKING_SIGNATURE =
  /\bmessages\.\d+\.content\.\d+(?:\.thinking\.signature: Field required|: Invalid `signature` in `thinking` block)/;
const RESET_TIMESTAMP = /\bquotaResetTimeStamp"?\s*:\s*"?([^\s\]",}]+)/;
const RESET_DELAY =
  /\bquotaResetDelay"?\s*:\s*"?((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?=[\s\]",}])/;
const RETRY_DELAY =
  /\bretryDelay"?\s*:\s*"?((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?=[\s\]",}])/;
const RESETS_IN = /\bResets in ((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?!\w|\.\d)/;
const GO_DURATION_PART = /(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|h|m|s)/g;

const GO_DURATION_UNIT_MS: Readonly<Record<string, number>> = {
  ns: 1e-6,
  us: 1e-3,
  µs: 1e-3,
  μs: 1e-3,
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
};

export interface AntigravityTurnFailure {
  readonly kind: "usage_limit" | "permission_error" | "provider_error";
  readonly message: string;
  readonly code?: string;
  readonly retryable: boolean;
  readonly resetAt?: string;
  readonly verificationUrl?: string;
  readonly sessionDisposition: "reusable" | "broken";
}

interface LastStep {
  readonly type: number;
  readonly payload: Uint8Array | null;
  readonly reachedModel: boolean;
}

export function conversationDbPath(geminiHome: string, sessionId: string): string | undefined {
  if (!NATIVE_SESSION_ID.test(sessionId)) return undefined;
  return path.join(geminiHome, "antigravity-acp", "conversations", `${sessionId}.db`);
}

function readDb<T>(file: string, read: (db: DatabaseSync) => T): T | undefined {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 100");
    const hasSteps =
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'steps'").get() !==
      undefined;
    return hasSteps ? read(db) : undefined;
  } catch {
    return undefined;
  } finally {
    try {
      db?.close();
    } catch {
      db = undefined;
    }
  }
}

export function snapshotAntigravityStepIndex(geminiHome: string, sessionId: string): number {
  const file = conversationDbPath(geminiHome, sessionId);
  if (file === undefined) return -1;
  const idx = readDb(file, (db) => {
    const row = db.prepare("SELECT max(idx) AS idx FROM steps").get();
    return typeof row?.idx === "number" ? row.idx : -1;
  });
  return idx ?? -1;
}

function readLastStepAfter(
  file: string,
  index: number,
  turnStartIndex: number,
): LastStep | undefined {
  return readDb(file, (db) => {
    const row = db
      .prepare(
        `SELECT step_type AS type, substr(step_payload, 1, ?) AS payload
         FROM steps WHERE idx > ? ORDER BY idx DESC LIMIT 1`,
      )
      .get(MAX_ERROR_PAYLOAD_BYTES, index);
    if (typeof row?.type !== "number") return undefined;
    const reachedModel =
      db
        .prepare("SELECT 1 FROM steps WHERE idx > ? AND step_type = ? LIMIT 1")
        .get(turnStartIndex, PLANNER_RESPONSE_STEP_TYPE) !== undefined;
    return {
      type: row.type,
      payload: row.payload instanceof Uint8Array ? row.payload : null,
      reachedModel,
    };
  });
}

function resetAtFrom(text: string, nowMs: number): string | undefined {
  const timestamp = RESET_TIMESTAMP.exec(text)?.[1];
  if (timestamp !== undefined && !Number.isNaN(Date.parse(timestamp))) {
    return new Date(timestamp).toISOString();
  }
  const delay =
    RESET_DELAY.exec(text)?.[1] ?? RETRY_DELAY.exec(text)?.[1] ?? RESETS_IN.exec(text)?.[1];
  if (delay === undefined) return undefined;
  let delayMs = 0;
  for (const match of delay.matchAll(GO_DURATION_PART)) {
    const amount = Number(match[1]);
    const unit = match[2];
    if (unit !== undefined) delayMs += amount * (GO_DURATION_UNIT_MS[unit] ?? 0);
  }
  return delayMs > 0 ? new Date(nowMs + delayMs).toISOString() : undefined;
}

function balancedJsonObject(text: string, start: number): string | undefined {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return undefined;
}

function findVerificationUrl(
  text: string,
): { readonly found: true; readonly url?: string } | undefined {
  for (const match of text.matchAll(ERROR_JSON_START)) {
    const raw = balancedJsonObject(text, match.index);
    if (raw === undefined) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const root = readRecord(parsed);
    const errRec = readRecord(root?.error);
    if (
      errRec === undefined ||
      errRec.code !== 403 ||
      errRec.status !== "PERMISSION_DENIED" ||
      !Array.isArray(errRec.details)
    ) {
      continue;
    }
    for (const detail of errRec.details) {
      const d = readRecord(detail);
      if (
        d !== undefined &&
        d["@type"] === "type.googleapis.com/google.rpc.ErrorInfo" &&
        d.domain === "cloudcode-pa.googleapis.com" &&
        d.reason === "VALIDATION_REQUIRED"
      ) {
        const meta = readRecord(d.metadata);
        return { found: true, url: readString(meta?.validation_url) };
      }
    }
  }
  return undefined;
}

export function classifyAntigravityStepError(
  stopReason: string,
  errorText: string | undefined,
  reachedModel: boolean,
  nowMs = Date.now(),
): AntigravityTurnFailure | undefined {
  if (errorText === undefined && stopReason !== "refusal") return undefined;
  const text = errorText ?? "";
  const apiMatch = API_ERROR.exec(text);
  const statusMatch = apiMatch === null ? STATUS_ERROR.exec(text) : null;
  const httpStatus = apiMatch?.[1] ?? statusMatch?.[2];
  const rawMessage = apiMatch?.[2] ?? statusMatch?.[3];
  const statusName = apiMatch?.[3] ?? statusMatch?.[1];

  if (stopReason === "refusal" || QUOTA_EXHAUSTED.test(text)) {
    const resetAt = resetAtFrom(text, nowMs);
    const suffix = resetAt ? ` Resets at ${resetAt}.` : "";
    return {
      kind: "usage_limit",
      message: `You have reached your Antigravity quota for this period.${suffix}`,
      code: statusName ?? "QUOTA_EXHAUSTED",
      retryable: true,
      resetAt,
      sessionDisposition: "reusable",
    };
  }

  if (INVALID_THINKING_SIGNATURE.test(text)) {
    return {
      kind: "provider_error",
      message:
        "Antigravity's saved conversation can no longer be sent to the model. The next message starts a fresh Antigravity session with this chat's context.",
      code: "INVALID_THINKING_SIGNATURE",
      retryable: true,
      sessionDisposition: "broken",
    };
  }

  const verification = findVerificationUrl(text);
  if (verification !== undefined) {
    const suffix = verification.url ? ` (${verification.url})` : "";
    return {
      kind: "permission_error",
      message: `Verify your Google account, then retry this turn.${suffix}`,
      code: "VALIDATION_REQUIRED",
      retryable: false,
      verificationUrl: verification.url,
      sessionDisposition: "reusable",
    };
  }

  if (rawMessage === undefined) {
    return {
      kind: "provider_error",
      message: "Antigravity stopped this turn because of an error.",
      retryable: false,
      sessionDisposition: "reusable",
    };
  }

  const rateLimited = httpStatus === "429" || statusName === "RESOURCE_EXHAUSTED";
  const transientNotFound = httpStatus === "404" && reachedModel;
  const resetAt = resetAtFrom(text, nowMs);
  return {
    kind: rateLimited ? "usage_limit" : "provider_error",
    message: rawMessage.trim(),
    code: statusName,
    retryable: rateLimited || transientNotFound || Number(httpStatus) >= 500,
    resetAt,
    sessionDisposition: "reusable",
  };
}

export function inspectAntigravityTurnOutcome(options: {
  readonly geminiHome: string;
  readonly sessionId: string;
  readonly baselineIndex: number;
  readonly turnStartIndex: number;
  readonly stopReason: string;
  readonly nowMs?: number;
}): AntigravityTurnFailure | undefined {
  const file = conversationDbPath(options.geminiHome, options.sessionId);
  const step =
    file !== undefined
      ? readLastStepAfter(file, options.baselineIndex, options.turnStartIndex)
      : undefined;
  const errorText =
    step?.type === ERROR_STEP_TYPE
      ? new TextDecoder().decode(step.payload ?? new Uint8Array())
      : undefined;
  return classifyAntigravityStepError(
    options.stopReason,
    errorText,
    step?.reachedModel ?? false,
    options.nowMs,
  );
}
