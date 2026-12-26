import { expect, it } from "vitest";
import { dimmedWork, workChange } from "../src/activity/shown-work.ts";

it("only refreshes the activity when a drop ends with the same work, so a dismissed one stays away", () => {
  const live = { content: "First", renewal: 0 };
  const dimmed = dimmedWork(live);

  expect(workChange(undefined, live)).toBe("show");
  expect(workChange(live, live)).toBe("none");
  expect(workChange(dimmed, live)).toBe("refresh");
  expect(workChange(dimmed, { ...live, content: "Second" })).toBe("show");
  expect(dimmedWork(dimmed)).toBeUndefined();
});

it("shows the activity after a drop when nothing says it was up", () => {
  expect(workChange(dimmedWork(undefined), { content: "First", renewal: 0 })).toBe("show");
});
