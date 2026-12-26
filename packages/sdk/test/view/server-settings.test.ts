import { expect, test } from "vitest";
import { parseSettingNumber } from "../../src/view/server-settings.ts";

test("a typed number has to be whole for an integer and within the bounds", () => {
  const port = { type: "integer", min: 1, max: 65_535 } as const;

  expect(parseSettingNumber(port, " 8080 ")).toEqual({ kind: "valid", value: 8080 });
  expect(parseSettingNumber(port, "1.5")).toEqual({
    kind: "invalid",
    message: "Enter a whole number from 1 to 65535.",
  });
  expect(parseSettingNumber({ type: "number", min: 0 }, "")).toEqual({
    kind: "invalid",
    message: "Enter a number of at least 0.",
  });
});
