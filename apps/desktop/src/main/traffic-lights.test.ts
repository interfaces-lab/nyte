import { expect, test } from "vitest";
import { macOSTrafficLightPosition } from "./traffic-lights.ts";

test("centers the close light 25px in and 25 of the page's pixels down, whatever the lights' size and the zoom", () => {
  expect(macOSTrafficLightPosition(1, "24.6.0")).toEqual({ x: 17, y: 17 });
  expect(macOSTrafficLightPosition(1, "25.0.0")).toEqual({ x: 18, y: 18 });
  expect(macOSTrafficLightPosition(1.5, "25.0.0")).toEqual({ x: 18, y: 31 });
});
