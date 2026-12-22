import { expect, test } from "vitest";
import { describeEmulation, DEVICES, deviceName, placePage } from "./browser-device.ts";

const TAB = { x: 500, y: 100, width: 600, height: 500 };

test("a page fills its tab, and a screen too big for it shrinks to fit in the middle", () => {
  expect(placePage(TAB, null)).toEqual({ rect: TAB, scale: 1 });

  const small = placePage({ ...TAB, height: 900 }, DEVICES.phone);

  expect(small).toEqual({ rect: { x: 605, y: 128, width: 390, height: 844 }, scale: 1 });

  const { rect, scale } = placePage(TAB, DEVICES.laptop);

  expect(scale).toBeCloseTo(0.45);
  expect(Math.round(rect.width / scale)).toBe(1280);
  expect(Math.round(rect.height / scale)).toBe(800);
  expect(rect.x).toBe(512);
});

test("a screen keeps its name on its side, and the bar says what the page is told", () => {
  const turned = { width: 844, height: 390, mobile: true };

  expect(deviceName(turned)).toBe("phone");
  expect(describeEmulation({ device: turned, scheme: "dark" })).toBe("Phone 844 × 390, Dark");
  expect(describeEmulation({ device: null, scheme: "light" })).toBe("Light");
});
