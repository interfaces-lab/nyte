import type { StoreFailure } from "@nyte-ai/sdk/server";

/**
 * An error that fails a run, with the class `runs.finish` records beside it, so a client can offer
 * the recovery that fits: compacting, signing in or another model.
 */
export class RunFailure extends Error {
  readonly failure: StoreFailure;
  /** When the provider said the quota resets, in milliseconds since the epoch. */
  readonly resetsAt: number | undefined;

  constructor(failure: StoreFailure, message: string, resetsAt?: number) {
    super(message);
    this.name = "RunFailure";
    this.failure = failure;
    this.resetsAt = resetsAt;
  }
}
