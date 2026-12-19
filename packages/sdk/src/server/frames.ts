import { errorCodes } from "./api.gen.ts";
import type { Frame } from "./api.gen.ts";

function jsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Checks a parsed JSON text frame field by field and returns it as the {@linkcode Frame} its
 * `type` names. It returns undefined for a frame whose type this client doesn't know, or that
 * lacks a field its type needs. In a response, an error that isn't an object counts as no error,
 * an unknown error code reads as `internal`, and a message that isn't a string reads as empty.
 */
export function readFrame(value: unknown): Frame | undefined {
  if (!jsonObject(value)) return undefined;
  const { type, id } = value;
  if (typeof id !== "string") return undefined;
  switch (type) {
    case "request": {
      const { method, params } = value;
      if (typeof method !== "string") return undefined;
      return jsonObject(params) ? { type, id, method, params } : { type, id, method };
    }
    case "cancel":
      return { type, id };
    case "event": {
      const { event } = value;
      return jsonObject(event) ? { type, id, event } : undefined;
    }
    case "response": {
      const { result, error } = value;
      if (jsonObject(error)) {
        const code = errorCodes.find((known) => known === error["code"]) ?? "internal";
        const message = typeof error["message"] === "string" ? error["message"] : "";
        return { type, id, error: { code, message } };
      }
      return jsonObject(result) ? { type, id, result } : { type, id };
    }
    default:
      return undefined;
  }
}
