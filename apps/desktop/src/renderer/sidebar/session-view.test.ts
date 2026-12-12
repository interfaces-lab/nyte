import { expect, test } from "vitest";
import { sessionPage } from "./session-view.ts";

test("a page shows the open chat past the fold and Show More reveals the rows after it", () => {
  expect(sessionPage(20, 5, 0, -1)).toEqual({ visible: 5, next: 8, revealed: 8 });
  expect(sessionPage(20, 5, 0, 2)).toEqual({ visible: 5, next: 8, revealed: 8 });

  const raised = sessionPage(20, 5, 0, 11);
  expect(raised).toEqual({ visible: 12, next: 8, revealed: 15 });
  expect(sessionPage(20, 5, raised.revealed, -1)).toEqual({ visible: 20, next: 0, revealed: 23 });
  expect(sessionPage(6, 5, 0, -1), "a lone leftover row is shown").toMatchObject({
    visible: 6,
    next: 0,
  });
});
