import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

interface Toggle {
  readonly tops: readonly number[];
  readonly whole: boolean;
  readonly shown: readonly string[];
}

type Folds = Record<"alone" | "among", Record<"fold" | "unfold", Toggle>>;

test("folding a folder leaves its open chat's row whole on every frame, and only the other rows go", async () => {
  const { alone, among } = await testRenderer<Folds>(
    new URL("./folder-fold.browser-test.tsx", import.meta.url),
    "no-preference",
  );

  expect([alone.fold, alone.unfold, among.fold, among.unfold].every(({ whole }) => whole)).toBe(
    true,
  );
  expect(new Set([...alone.fold.tops, ...alone.unfold.tops]).size).toBe(1);

  expect(among.fold.shown).toEqual(["chat_open"]);
  expect(among.unfold.shown).toEqual(["chat_first", "chat_open", "chat_last"]);
  expect(among.fold.tops).toEqual(among.fold.tops.toSorted((left, right) => right - left));
  expect(among.unfold.tops).toEqual(among.unfold.tops.toSorted((left, right) => left - right));
  expect(new Set(among.fold.tops).size).toBeGreaterThan(3);
  expect(among.unfold.tops.at(-1)).toBe(among.fold.tops[0]);
  expect(among.fold.tops.at(-1)).toBe(alone.fold.tops[0]);
});
