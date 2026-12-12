import type { FailureClass } from "@nyte-ai/ai/utils/failure";

/**
 * An error that fails a run, with the class `runs.finish` records beside it, so a client can offer
 * the recovery that fits: compacting, signing in or another model.
 */
export class RunFailure extends Error {
  readonly failure: FailureClass;

  constructor(failure: FailureClass, message: string) {
    super(message);
    this.name = "RunFailure";
    this.failure = failure;
  }
}
