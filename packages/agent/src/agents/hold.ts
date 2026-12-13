import type { Turn } from "../turn.ts";

/**
 * Does external work for a run under a hold, so the server never requeues the run and Stop waits
 * for the agent. `work` gets a signal that aborts when the run must stop: the owner stopped it,
 * or the claim ended. It must then interrupt the agent and return once the agent's turn has
 * ended; the hold is released after it settles, which is what tells the server the run stopped.
 *
 * `tree` is the `NYTE_TREE` tag the agent's processes carry. A release while the run still goes
 * leaves them alone, so an agent kept for the next turn lives on; after a stop the server ends
 * whatever still carries the tag.
 */
export async function underHold<Result>(
  turn: Turn,
  claim: AbortSignal,
  tree: string,
  work: (stopping: AbortSignal) => Promise<Result>,
): Promise<Result> {
  const hold = await turn.hold(tree);
  const stopping = AbortSignal.any([claim, hold.stopping]);

  try {
    return await work(stopping);
  } finally {
    await hold.release();
  }
}
