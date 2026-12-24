import { expect, test } from "vitest";
import { shiftLine } from "./line-shift.ts";

const change = (from: readonly [number, number], to: readonly [number, number], text: string) => ({
  range: {
    start: { line: from[0], character: from[1] },
    end: { line: to[0], character: to[1] },
  },
  text,
});

test("a line moves with the lines put in and taken out above it", () => {
  expect(shiftLine(5, [change([1, 0], [1, 0], "a\nb\n")])).toBe(7);
  expect(shiftLine(5, [change([1, 0], [3, 0], "")])).toBe(3);
  expect(shiftLine(5, [change([1, 0], [1, 0], "a\n"), change([2, 3], [2, 3], "\n")])).toBe(7);
});

test("a line stays where text changes in it or below it", () => {
  expect(shiftLine(5, [change([4, 3], [4, 6], "x")])).toBe(5);
  expect(shiftLine(5, [change([4, 3], [4, 3], "\n")])).toBe(5);
  expect(shiftLine(5, [change([6, 0], [8, 0], "")])).toBe(5);
});

test("a line pushed down by a break at its start moves, and one that was removed is gone", () => {
  expect(shiftLine(5, [change([4, 0], [4, 0], "\n")])).toBe(6);
  expect(shiftLine(5, [change([3, 0], [5, 0], "")])).toBeUndefined();
  expect(shiftLine(5, [change([3, 2], [4, 4], "")])).toBeUndefined();
});
