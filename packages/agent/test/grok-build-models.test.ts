import { describe, expect, test } from "vitest";
import { modelSelection, toModel } from "../src/harness/grok-build-models.ts";
import { CATALOG_MODELS } from "./fake-cursor.ts";

const [GROK, COMPOSER] = CATALOG_MODELS;
const THINKS = {
  id: "claude-opus",
  displayName: "Opus",
  parameters: [{ id: "thinking", values: [{ value: "true" }, { value: "false" }] }],
  variants: [
    { displayName: "Opus", isDefault: true, params: [{ id: "thinking", value: "false" }] },
    { displayName: "Opus Thinking", isMaxMode: true, params: [{ id: "thinking", value: "true" }] },
  ],
};

describe("toModel", () => {
  test("an effort parameter gives thinking levels, fast a mode, and the default context its window", () => {
    expect(toModel(GROK ?? {})).toEqual({
      id: "grok-5",
      name: "Grok 5",
      images: true,
      steer: true,
      thinking: ["low", "medium", "high"],
      default_thinking: "medium",
      modes: ["fast"],
      context_window: 200_000,
    });
    expect(toModel(COMPOSER ?? {})).toEqual({
      id: "composer-2",
      name: "Composer 2",
      images: true,
      steer: true,
    });
  });

  test("a thinking switch is off or on, and a model without an ID isn't listed", () => {
    expect(toModel(THINKS)).toMatchObject({ thinking: ["off", "high"], default_thinking: "off" });
    expect(toModel({ displayName: "Nameless" })).toBeUndefined();
  });
});

describe("modelSelection", () => {
  test("falls back when unlisted, and asks for Max Mode only when every matching variant requires it", () => {
    expect(modelSelection(undefined, { id: "unknown", modes: [] })).toEqual({ id: "unknown" });
    expect(modelSelection(THINKS, { id: "claude-opus", thinking: "high", modes: [] })).toEqual({
      id: "claude-opus",
      params: [{ id: "thinking", value: "true" }],
      maxMode: true,
    });
    expect(modelSelection(THINKS, { id: "claude-opus", thinking: "off", modes: [] })).toEqual({
      id: "claude-opus",
      params: [{ id: "thinking", value: "false" }],
    });
  });
});
