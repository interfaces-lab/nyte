import type { StoreFailure } from "@nyte-ai/sdk/server";

/**
 * An error that fails a run, with the class `runs.finish` records beside it, so a client can offer
 * the recovery that fits: compacting, signing in or another model.
 */
export class RunFailure extends Error {
  readonly failure: StoreFailure;

  constructor(failure: StoreFailure, message: string) {
    super(message);
    this.name = "RunFailure";
    this.failure = failure;
  }
}
