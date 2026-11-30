import { OPERATIONS } from "./operations/index.ts";
import type { Declaration } from "../declaration.ts";

const rows: Readonly<Record<string, Declaration<unknown, unknown>>> = OPERATIONS;

const encoder = new TextEncoder();

let cached: Promise<string> | null = null;

export function operationsDigest(): Promise<string> {
  cached ??= computeOperationsDigest();

  return cached;
}

async function computeOperationsDigest(): Promise<string> {
  const table = Object.entries(rows).map(([name, row]) => [
    name,
    row.kind,
    row.authority,
    row.scope,
    row.capability ?? null,
    row.recovery ?? null,
    row.wait ?? null,
    row.local ?? null,
    row.mcp ?? null,
    row.input["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
    row.output["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
  ]);

  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(table)));

  return Array.from(new Uint8Array(hash).subarray(0, 8), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
