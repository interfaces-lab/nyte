import { setTimeout as nextTask } from "node:timers/promises";

/**
 * Fails unless every object `refs` point at has been collected: nothing the code under test
 * keeps still reaches it. The tests run with `--expose-gc` (`vitest.config.ts`). Make the refs in
 * a function that returns only them, so no local of the test holds what they point at.
 */
export async function expectCollected(
  refs: Readonly<Record<string, WeakRef<object>>>,
): Promise<void> {
  const collect = globalThis.gc;

  if (collect === undefined) {
    throw new Error("Run the tests with --expose-gc, as vitest.config.ts does.");
  }

  for (let round = 0; round < 3; round += 1) {
    await nextTask(0);
    collect();
  }

  const alive = Object.entries(refs).flatMap(([name, ref]) =>
    ref.deref() === undefined ? [] : [name],
  );

  if (alive.length > 0) {
    throw new Error(`Still reachable after collecting garbage: ${alive.join(", ")}`);
  }
}
