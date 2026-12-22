import { errorCodes } from "./api.gen.ts";
import type { Frame } from "./api.gen.ts";

function jsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
