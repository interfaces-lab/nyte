import { expect, test } from "vitest";
import { waitingLabel } from "./live-turn.tsx";

test("the live row says what the run waits on, but not an agent its row already shows", () => {
  const shown = new Set(["chat_task"]);

  expect(waitingLabel({ on: "owner" }, shown)).toBe("Waiting for your answer");
  expect(waitingLabel({ on: "subagent", chat: "chat_other", title: "Count files" }, shown)).toBe(
    "Waiting on Count files",
  );
  expect(waitingLabel({ on: "subagent", chat: "chat_task", title: "Fix it" }, shown)).toBe(
    undefined,
  );
  expect(waitingLabel({ on: "subagent", chat: "chat_other" }, shown)).toBe("Waiting on subagent");
  expect(waitingLabel(undefined, shown)).toBe(undefined);
});
