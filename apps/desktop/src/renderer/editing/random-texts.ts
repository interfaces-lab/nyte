function createRandom(seed: number) {
  let state = seed;

  const below = (limit: number): number => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;

    return Math.floor((state / 2 ** 32) * limit);
  };

  const pick = <Value>(values: readonly [Value, ...Value[]]): Value =>
    values[below(values.length)] ?? values[0];

  const edited = (lines: readonly string[], line: () => string, most = 3): readonly string[] => {
    const next = [...lines];

    for (let edit = below(most + 1); edit > 0; edit -= 1) {
      next.splice(
        below(next.length + 1),
        below(3),
        ...Array.from({ length: below(3) }, () => line()),
      );
    }

    return next;
  };

  return { below, pick, edited };
}

type Random = ReturnType<typeof createRandom>;

/**
 * Runs `check` with random texts. When a round fails, the error names the seed, the round and what
 * the round noted.
 */
export async function checkRandomly(
  { seed, rounds }: { readonly seed: number; readonly rounds: number },
  check: (random: Random, note: (texts: object) => void) => void | Promise<void>,
): Promise<void> {
  const random = createRandom(seed);

  for (let round = 0; round < rounds; round += 1) {
    let noted: object = {};

    try {
      const checking = check(random, (texts) => {
        noted = { ...noted, ...texts };
      });

      if (checking !== undefined) await checking;
    } catch (cause) {
      throw new Error(
        `Seed ${String(seed)}, round ${String(round)}: ${JSON.stringify(noted, undefined, 2)}`,
        { cause },
      );
    }
  }
}
