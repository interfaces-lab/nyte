import { describe, expect, it } from "vitest";
import { trailingAction } from "../src/composer/composer-state.ts";

describe("trailingAction", () => {
  const input = {
    phase: { kind: "idle" },
    hasContent: false,
    preparing: false,
    blocked: false,
    running: true,
    stop: "stop",
    delivery: "steer",
    editing: false,
  } as const;

  it("offers Stop beside Send when a run starts under a draft", () => {
    expect(trailingAction({ ...input, hasContent: true })).toEqual({
      stop: "stop",
      main: { kind: "send", label: "Steer response", blocked: false },
    });
  });

  it("leaves Dictate where it was when a run starts by itself", () => {
    const dictate = { kind: "dictate", disabled: false };

    expect(trailingAction({ ...input, running: false })).toEqual({ main: dictate });
    expect(trailingAction(input)).toEqual({ stop: "stop", main: dictate });
  });
});
