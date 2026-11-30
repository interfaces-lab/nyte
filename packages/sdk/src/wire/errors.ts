import { SdkError } from "@nyte-ai/schema";

const answers = new WeakSet<SdkError>();

export function hostAnswer(error: SdkError): SdkError {
  if (!error.retry) answers.add(error);

  return error;
}

export function linkLost(error: unknown): error is SdkError {
  return error instanceof SdkError && error.code === "unavailable" && !answers.has(error);
}
