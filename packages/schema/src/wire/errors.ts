import { SdkError, SdkErrorWireSchema } from "../errors.ts";
import type { SdkErrorWire } from "../errors.ts";
import type { Json } from "../json.ts";

export function encodeError(error: SdkError): SdkErrorWire {
  const wire = {
    code: error.code,
    message: error.message,
    hostId: error.hostId,
    issues: error.issues,
    correlation: error.correlation,
  };

  if (!error.retry) return wire;

  return { ...wire, retry: true };
}

export function decodeError(value: Json): SdkError {
  const result = SdkErrorWireSchema["~standard"].validate(value);

  if (result instanceof Promise || result.issues !== undefined) {
    return new SdkError(
      "internal",
      typeof value === "string" && value !== ""
        ? value
        : "The host answered with an error it did not describe.",
    );
  }
  const wire = result.value;

  return new SdkError(wire.code, wire.message, {
    hostId: wire.hostId,
    issues: wire.issues,
    correlation: wire.correlation,
    retry: wire.retry === true,
  });
}

export function asSdkError(error: unknown): SdkError {
  if (error instanceof SdkError) return error;

  return new SdkError("internal", "The host failed to answer.", {
    correlation: crypto.randomUUID(),
  });
}
