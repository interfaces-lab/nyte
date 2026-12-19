import { expect, test } from "vitest";
import { NO_HISTORY, step, visit } from "./page-history.ts";

test("opening a page puts the one it left on Back and empties Forward", () => {
  const history = visit(visit(NO_HISTORY, "server", "general"), "general", "models");

  expect(history).toEqual({ back: ["server", "general"], forward: [] });
  expect(visit({ back: ["server"], forward: ["usage"] }, "general", "models")).toEqual({
    back: ["server", "general"],
    forward: [],
  });
});

test("opening the page already shown, or the first page, keeps the history", () => {
  expect(visit(NO_HISTORY, undefined, "general")).toBe(NO_HISTORY);
  expect(visit(NO_HISTORY, "general", "general")).toBe(NO_HISTORY);
});

test("Back and Forward walk the pages in turn and pass the shown page across", () => {
  const history = visit(visit(NO_HISTORY, "server", "general"), "general", "models");
  const back = step(history, "models", "back");

  expect(back).toEqual({ to: "general", history: { back: ["server"], forward: ["models"] } });

  const forward = back === undefined ? undefined : step(back.history, back.to, "forward");

  expect(forward).toEqual({ to: "models", history: { back: ["server", "general"], forward: [] } });
});
