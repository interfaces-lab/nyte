import { expect, test } from "vitest";
import { CLOSED_TRAY, reduceTrays, showTray } from "./tray-view.ts";
import type { Trays } from "./tray-view.ts";

const EMPTY: Trays = { views: new Map(), cleared: new Map() };

test("a chat's tray view is kept until it closes, and cleared jobs add up", () => {
  let trays = reduceTrays(EMPTY, {
    kind: "tray",
    parent: "chat_a",
    view: { kind: "terminals", openedOver: ["t1"] },
  });
  trays = reduceTrays(trays, { kind: "clear", parent: "chat_a", tasks: ["t1"] });
  trays = reduceTrays(trays, { kind: "clear", parent: "chat_a", tasks: ["t2"] });

  expect(trays.views.get("chat_a")).toEqual({ kind: "terminals", openedOver: ["t1"] });
  expect([...(trays.cleared.get("chat_a") ?? [])]).toEqual(["t1", "t2"]);

  trays = reduceTrays(trays, { kind: "tray", parent: "chat_a", view: CLOSED_TRAY });
  expect(trays.views.has("chat_a")).toBe(false);
});

test("a list opened over jobs that are all gone closes, and so does a gone job's output", () => {
  expect(showTray({ kind: "terminals", openedOver: ["t1"] }, { terminals: ["t1", "t2"] })).toEqual({
    kind: "terminals",
    openedOver: ["t1"],
  });
  expect(showTray({ kind: "terminals", openedOver: ["t1"] }, { terminals: ["t2"] })).toBe(
    CLOSED_TRAY,
  );
  expect(showTray({ kind: "job", job: "t1" }, { terminals: ["t1"] })).toEqual({
    kind: "job",
    job: "t1",
  });
  expect(showTray({ kind: "job", job: "t1" }, { terminals: [] })).toBe(CLOSED_TRAY);
});
