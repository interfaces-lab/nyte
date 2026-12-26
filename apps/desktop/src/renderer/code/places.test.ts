import { expect, test } from "vitest";
import { createPlaces } from "./places.ts";

const at = (path: string, line: number) => ({ path, line, column: 1 });

test("back returns to each place left, and forward goes there again", () => {
  const places = createPlaces();

  places.leave(at("a.ts", 10));
  places.leave(at("b.ts", 20));
  expect(places.back(at("c.ts", 30))).toEqual(at("b.ts", 20));
  expect(places.back(at("b.ts", 20))).toEqual(at("a.ts", 10));
  expect(places.back(at("a.ts", 10))).toBeUndefined();
  expect(places.forward(at("a.ts", 10))).toEqual(at("b.ts", 20));
  expect(places.forward(at("b.ts", 21))).toEqual(at("c.ts", 30));
  expect(places.forward(at("c.ts", 30))).toBeUndefined();
});

test("going somewhere new drops what was ahead, and a renamed file is found by its new name", () => {
  const places = createPlaces();

  places.leave(at("src/a.ts", 10));
  places.back(at("b.ts", 20));
  places.leave(at("src/a.ts", 12));
  expect(places.forward(at("c.ts", 1))).toBeUndefined();
  places.moved("src", "lib");
  expect(places.back(at("c.ts", 1))).toEqual(at("lib/a.ts", 12));
});
