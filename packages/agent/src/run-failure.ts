import type { StoreFailure } from "@nyte-ai/sdk/server";

export class RunFailure extends Error {
  readonly failure: StoreFailure;
  readonly resetsAt: number | undefined;

  constructor(failure: StoreFailure, message: string, resetsAt?: number) {
    super(message);
    this.name = "RunFailure";
    this.failure = failure;
    this.resetsAt = resetsAt;
  }
}
